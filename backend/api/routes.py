"""REST API endpoints for My-Day (v0.1)."""

from __future__ import annotations

import platform
from datetime import date, datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Query, Request

from backend.config import settings
from backend.db.repository import ChronosRepository
from backend.engines.ai_command_router import route_ai_command
from backend.engines.brief_narrator import generate_daily_brief
from backend.engines.time_utils import format_utc_iso, get_zone, parse_utc_iso, utc_to_local_date
from backend.engines.trajectory_engine import compute_rolling_correlations, project_trajectory
from backend.security import configured_sync_token, is_lan_exposed, tokens_match
from backend.schemas.models import (
    AiCommandRequest,
    AiCommandResponse,
    CorrelationsResponse,
    DashboardResponse,
    FocusSessionRequest,
    FocusSessionResponse,
    Goal,
    GoalCreate,
    HealthPing,
    HealthStatus,
    LifeEvent,
    LifeEventCreate,
    LifeEventUpdate,
    MobileIngestRequest,
    MobileIngestResponse,
    NutritionLog,
    NutritionLogUpdate,
    QuickLogRequest,
    QuickLogResponse,
    SimulatorRequest,
    SimulatorResponse,
    UserProfile,
    UserProfileUpdate,
    WeightLog,
    WeightLogCreate,
)
from backend.telemetry.activitywatch_poller import ActivityWatchPoller

router = APIRouter(prefix="/api/v1")


def _get_repo(request: Request) -> ChronosRepository:
    return request.app.state.repo


def _get_poller(request: Request) -> ActivityWatchPoller:
    return request.app.state.poller


@router.get("/health", response_model=HealthStatus)
def health_check(request: Request) -> HealthStatus:
    repo = _get_repo(request)
    poller = _get_poller(request)
    profile = repo.get_profile()
    ev_count, days_count = repo.get_db_counts()
    return HealthStatus(
        status="ok",
        python_version=platform.python_version(),
        db_path=str(settings.db_path),
        timezone=profile.timezone,
        activitywatch_mode="live" if poller.mode == "live" else "simulator",
        total_events=ev_count,
        total_days_logged=days_count,
    )


@router.get("/health/ping", response_model=HealthPing)
def health_ping(request: Request) -> HealthPing:
    """Sub-5 ms liveness probe driving the frontend Live/Sandbox mode switch and mobile token status."""
    return HealthPing(
        status="ok",
        mode="live",
        version="0.2.0",
        app_name="My-Day",
        auth_required=bool(configured_sync_token()) or is_lan_exposed(request),
        server_time_utc=format_utc_iso(datetime.now(timezone.utc)),
    )


@router.post("/ai/command", response_model=AiCommandResponse)
async def run_ai_command(request: Request, body: AiCommandRequest) -> AiCommandResponse:
    """Route a natural-language OS command into a typed Generative UI card.

    All arithmetic happens in the deterministic engines; the optional LLM only rephrases.
    """
    repo = _get_repo(request)
    return await route_ai_command(repo, body.text)


@router.post("/focus/sessions", response_model=FocusSessionResponse)
async def log_focus_session(request: Request, body: FocusSessionRequest) -> FocusSessionResponse:
    """Persist a completed Zen Focus block into ``life_events`` and refresh the day's burn."""
    repo = _get_repo(request)
    profile = repo.get_profile()
    tz = get_zone(profile.timezone)

    end_utc = parse_utc_iso(body.started_at) + timedelta(minutes=body.duration_min) if body.started_at else datetime.now(timezone.utc)
    start_utc = end_utc - timedelta(minutes=body.duration_min)
    local_day = start_utc.astimezone(tz).date()

    async with repo.db.get_async_lock():
        event, _ = repo.create_life_event(
            LifeEventCreate(
                dedup_key=None,
                start_time=format_utc_iso(start_utc),
                end_time=format_utc_iso(end_utc),
                source="quick_log",
                category="deep_work",
                label=body.label,
                cognitive_load=2,
                metadata={"logged_via": "zen_focus", "duration_min": body.duration_min},
            ),
            ignore_duplicate=False,
        )

    repo.recompute_energy_for_date(local_day)
    hud = repo.compute_daylight_hud(local_day)
    return FocusSessionResponse(
        event=event,
        deep_work_minutes=hud.deep_work_minutes,
        summary=(
            f"Logged {body.duration_min}m of protected deep work. "
            f"Today now stands at {hud.deep_work_minutes / 60:.1f}h of a "
            f"{hud.focus_target_minutes / 60:.1f}h target."
        ),
    )


@router.get("/profile", response_model=UserProfile)
def get_profile(request: Request) -> UserProfile:
    return _get_repo(request).get_profile()


@router.put("/profile", response_model=UserProfile)
async def update_profile(request: Request, patch: UserProfileUpdate) -> UserProfile:
    repo = _get_repo(request)
    async with repo.db.get_async_lock():
        return repo.update_profile(patch)


@router.get("/dashboard", response_model=DashboardResponse)
async def get_dashboard(
    request: Request,
    date_str: str | None = Query(default=None, alias="date"),
) -> DashboardResponse:
    repo = _get_repo(request)
    poller = _get_poller(request)
    profile = repo.get_profile()
    tz = get_zone(profile.timezone)
    target_day = date.fromisoformat(date_str) if date_str else datetime.now(tz).date()

    hud = repo.compute_daylight_hud(target_day)
    energy = repo.get_energy_for_date(target_day)
    meals = repo.get_nutrition_logs_for_date(target_day)
    timeline = repo.get_timeline_events_for_local_date(target_day, profile.timezone)
    weights = repo.get_weight_history(limit=90)
    goals = repo.get_goals()
    brief = await generate_daily_brief(hud, energy)

    return DashboardResponse(
        date=target_day.isoformat(),
        profile=profile,
        hud=hud,
        energy=energy,
        nutrition_logs=meals,
        timeline_events=timeline,
        weight_history=weights,
        goals=goals,
        brief=brief,
        telemetry_status=poller.status_dict(),
    )


@router.post("/quick-log", response_model=QuickLogResponse)
async def create_quick_log(request: Request, body: QuickLogRequest) -> QuickLogResponse:
    repo = _get_repo(request)
    async with repo.db.get_async_lock():
        return await repo.process_quick_log(
            raw_text=body.text,
            timestamp_override=body.timestamp,
            meal_type_override=body.meal_type,
        )


@router.patch("/nutrition/{log_id}", response_model=NutritionLog)
async def patch_nutrition_log(
    request: Request, log_id: int, patch: NutritionLogUpdate
) -> NutritionLog:
    repo = _get_repo(request)
    async with repo.db.get_async_lock():
        updated = repo.update_nutrition_log(log_id, patch)
    if updated is None:
        raise HTTPException(status_code=404, detail="Nutrition log not found")
    return updated


@router.delete("/nutrition/{log_id}")
async def delete_nutrition_log(request: Request, log_id: int) -> dict[str, Any]:
    repo = _get_repo(request)
    async with repo.db.get_async_lock():
        ok = repo.delete_nutrition_log(log_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Nutrition log not found")
    return {"deleted": True, "id": log_id}


@router.post("/events", response_model=LifeEvent)
async def create_event(request: Request, body: LifeEventCreate) -> LifeEvent:
    repo = _get_repo(request)
    profile = repo.get_profile()
    async with repo.db.get_async_lock():
        ev, _ = repo.create_life_event(body, ignore_duplicate=bool(body.idempotency_key or body.dedup_key))
        if ev is None:
            raise HTTPException(status_code=409, detail="Duplicate event idempotency key")
        affected_day = utc_to_local_date(ev.start_time, profile.timezone)
        repo.recompute_energy_for_date(affected_day)
        return ev


@router.patch("/events/{event_id}", response_model=LifeEvent)
async def update_event(request: Request, event_id: int, body: LifeEventUpdate) -> LifeEvent:
    repo = _get_repo(request)
    async with repo.db.get_async_lock():
        updated = repo.update_life_event(event_id, body)
    if updated is None:
        raise HTTPException(status_code=404, detail="Life event not found")
    return updated


@router.delete("/events/{event_id}")
async def delete_event(request: Request, event_id: int) -> dict[str, Any]:
    repo = _get_repo(request)
    async with repo.db.get_async_lock():
        ok = repo.delete_life_event(event_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Life event not found")
    return {"deleted": True, "id": event_id}


@router.post("/weights", response_model=WeightLog)
async def log_weight(request: Request, body: WeightLogCreate) -> WeightLog:
    repo = _get_repo(request)
    profile = repo.get_profile()
    day_str = body.date or datetime.now(get_zone(profile.timezone)).date().isoformat()
    async with repo.db.get_async_lock():
        return repo.upsert_weight_log(day_str, body.raw_weight_kg)


@router.post("/goals", response_model=Goal)
async def create_goal(request: Request, body: GoalCreate) -> Goal:
    repo = _get_repo(request)
    async with repo.db.get_async_lock():
        return repo.upsert_goal(body)


@router.post("/ingest/mobile", response_model=MobileIngestResponse)
async def ingest_mobile(
    request: Request,
    payload: MobileIngestRequest,
    x_myday_token: str | None = Header(default=None, alias="X-MyDay-Token"),
) -> MobileIngestResponse:
    expected_token = configured_sync_token()
    if expected_token and not tokens_match(x_myday_token, expected_token):
        raise HTTPException(status_code=401, detail="Invalid or missing X-MyDay-Token")
    repo = _get_repo(request)
    async with repo.db.get_async_lock():
        return repo.ingest_mobile_batch(payload)


@router.post("/telemetry/sync")
async def sync_telemetry(
    request: Request, generate_sim_if_offline: bool = True
) -> dict[str, Any]:
    registry = getattr(request.app.state, "collector_registry", None)
    if registry is not None:
        if not generate_sim_if_offline:
            registry.update_collector("activitywatch", config={"enable_simulator_fallback": False})
        res = await registry.sync_collector("activitywatch")
        return {"mode": res.status, "ingested": res.ingested_count, "note": res.note}
    repo = _get_repo(request)
    poller = _get_poller(request)
    async with repo.db.get_async_lock():
        return await poller.sync_once(generate_sim_if_offline=generate_sim_if_offline)


@router.get("/analytics/correlations", response_model=CorrelationsResponse)
def get_correlations(
    request: Request, window_days: int = Query(default=14, ge=7, le=60)
) -> CorrelationsResponse:
    repo = _get_repo(request)
    profile = repo.get_profile()
    today_local = datetime.now(get_zone(profile.timezone)).date().isoformat()
    rows = repo.get_daily_behavior_rows(window_days=max(window_days, 14))
    return compute_rolling_correlations(rows, window_days=window_days, computed_on_date=today_local)


@router.post("/simulator/project", response_model=SimulatorResponse)
def run_simulator(request: Request, body: SimulatorRequest) -> SimulatorResponse:
    repo = _get_repo(request)
    profile = repo.get_profile()
    today_local = datetime.now(get_zone(profile.timezone)).date()
    rows = repo.get_daily_behavior_rows(window_days=14)

    valid_intake = [r.intake_kcal for r in rows if r.intake_kcal >= 800]
    avg_intake = (sum(valid_intake) / len(valid_intake)) if valid_intake else 2100.0
    avg_burn = (sum(r.burn_kcal for r in rows) / len(rows)) if rows else 2450.0
    avg_dw_hrs = (sum(r.total_deep_work_min for r in rows) / len(rows) / 60.0) if rows else 3.8
    workout_days = sum(1 for r in rows if r.workout_minutes >= 15.0)
    weekly_workouts = (workout_days / max(1, len(rows))) * 7.0

    weights = repo.get_weight_history(limit=1)
    start_w = weights[-1].ewma_trend_weight_kg if weights else profile.weight_kg
    today_energy = repo.get_energy_for_date(today_local)

    return project_trajectory(
        start_date=today_local,
        profile=profile,
        starting_weight_kg=start_w,
        baseline_intake_kcal=avg_intake,
        baseline_burn_kcal=today_energy.blended_tdee_kcal if today_energy.is_calibrated else avg_burn,
        baseline_deep_work_hrs=avg_dw_hrs,
        baseline_workouts_week=weekly_workouts,
        uncertainty_pct=today_energy.uncertainty_pct,
        req=body,
    )


@router.get("/foods/search")
def search_foods(
    request: Request, q: str = Query(default="", max_length=80), limit: int = Query(default=10, ge=1, le=30)
) -> list[dict[str, Any]]:
    repo = _get_repo(request)
    return repo.food_db.search(q, limit=limit)
