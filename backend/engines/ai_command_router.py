"""Deterministic router for ``POST /api/v1/ai/command``.

The whole point of this module is that **no number is ever produced by a language model**:
intent detection, food grounding, trajectory projection and rule synthesis all run through
the existing deterministic engines. An optional LLM may only rephrase the already-computed
briefing sentence, and any failure silently falls back to the template.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

import httpx
import yaml

from backend.config import settings
from backend.engines.time_utils import get_zone
from backend.engines.trajectory_engine import project_trajectory
from backend.schemas.models import (
    AiCommandResponse,
    BriefingBullet,
    BriefingCard,
    CitationTarget,
    FocusLaunchCard,
    MealActivityCard,
    MealActivityItem,
    MetricCitation,
    RuleDiffCard,
    RuleDiffLine,
    SimulatorRequest,
    TrajectoryDeltaCard,
)

HELP_MESSAGE = (
    "Try `/log 2 idli, sambar and 1 boiled egg`, `/simulate cut Instagram by 45 min`, "
    "`/brief`, `/focus 45m`, or `/rule if I use Instagram more than 45 min, ask me first`."
)

LOG_RE = re.compile(r"^\s*/(log|eat|ate)\b", re.IGNORECASE)
SIMULATE_RE = re.compile(r"^\s*/(simulate|whatif)\b", re.IGNORECASE)
BRIEF_RE = re.compile(r"^\s*/(brief|status|today)\b", re.IGNORECASE)
FOCUS_RE = re.compile(r"^\s*/focus\b", re.IGNORECASE)
RULE_RE = re.compile(r"^\s*/rule\b", re.IGNORECASE)

LOG_HINTS = re.compile(r"\b(ate|had|drank|logged|walked|ran|jogged|workout|woke up)\b", re.IGNORECASE)
SIMULATE_HINTS = re.compile(r"\b(what if|what-if|simulate|could i|if i (?:cut|reduce|drop))\b", re.IGNORECASE)
BRIEF_HINTS = re.compile(r"\b(how am i doing|brief me|status|summary)\b", re.IGNORECASE)
FOCUS_HINTS = re.compile(r"\b(deep work|focus) (?:for|session|mode|block)\b", re.IGNORECASE)
RULE_HINTS = re.compile(r"^\s*if i\b", re.IGNORECASE)


def detect_intent(raw_text: str) -> str:
    """Pure intent classification (unit-testable, zero IO)."""
    text = raw_text.strip()
    if LOG_RE.search(text):
        return "log"
    if SIMULATE_RE.search(text):
        return "simulate"
    if BRIEF_RE.search(text):
        return "brief"
    if FOCUS_RE.search(text):
        return "focus"
    if RULE_RE.search(text):
        return "rule"
    if RULE_HINTS.search(text):
        return "rule"
    if LOG_HINTS.search(text):
        return "log"
    if SIMULATE_HINTS.search(text):
        return "simulate"
    if FOCUS_HINTS.search(text):
        return "focus"
    if BRIEF_HINTS.search(text):
        return "brief"
    return "unknown"


def _strip_command(text: str, command: str) -> str:
    return re.sub(rf"^\s*/{command}\b", "", text, flags=re.IGNORECASE).strip()


def _citations_for(hud: Any, energy: Any) -> list[MetricCitation]:
    return [
        MetricCitation(
            label="Deep Work",
            value=f"{hud.deep_work_minutes / 60:.1f}h",
            target=CitationTarget(kind="timeline", category="deep_work"),
        ),
        MetricCitation(
            label="Distraction",
            value=f"{int(round(hud.distraction_minutes))}m",
            target=CitationTarget(kind="timeline", category="distraction"),
        ),
        MetricCitation(
            label="Intake",
            value=f"{int(round(hud.intake_kcal))} kcal",
            target=CitationTarget(kind="app", app="fuel"),
        ),
        MetricCitation(
            label="Burn",
            value=f"{int(round(energy.blended_tdee_kcal))} kcal",
            target=CitationTarget(kind="app", app="fuel"),
        ),
        MetricCitation(
            label="Daylight",
            value=f"{hud.waking_hours_remaining:.1f}h left",
            target=CitationTarget(kind="app", app="today"),
        ),
    ]


def _simulation_baselines(repo: Any) -> dict[str, float]:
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

    return {
        "avg_intake": avg_intake,
        "avg_burn": today_energy.blended_tdee_kcal if today_energy.is_calibrated else avg_burn,
        "avg_dw_hrs": avg_dw_hrs,
        "weekly_workouts": weekly_workouts,
        "start_weight": start_w,
        "uncertainty": today_energy.uncertainty_pct,
    }


def _build_log_card(repo: Any, raw_text: str) -> AiCommandResponse:
    from backend.engines.quick_log_parser import parse_quick_log_deterministic

    text = _strip_command(raw_text, "log")
    parsed = parse_quick_log_deterministic(text)
    profile = repo.get_profile()

    items: list[MealActivityItem] = []
    meal_type = "snack"
    for meal in parsed.meals:
        hint = meal.meal_type_hint
        if hint in ("breakfast", "lunch", "dinner", "snack"):
            meal_type = hint
        for intent_item in meal.items:
            built = repo.food_db.build_parsed_item(
                query_name=intent_item.item_name,
                quantity=intent_item.quantity,
                unit=intent_item.unit,
                explicit_grams=intent_item.explicit_grams,
            )
            items.append(
                MealActivityItem(
                    index=len(items),
                    query_name=built.query_name,
                    matched_name=built.matched_name,
                    grams=built.grams,
                    unit=built.unit,
                    quantity=max(0.01, built.quantity),
                    kcal=built.kcal,
                    protein_g=built.protein_g,
                    carbs_g=built.carbs_g,
                    fat_g=built.fat_g,
                    confidence_label=built.confidence_label,
                    source_dataset=built.source_dataset,
                )
            )

    workouts: list[dict[str, Any]] = []
    for w in parsed.workouts:
        matched = repo.met.match_activity(w.activity_name)
        duration = max(5.0, float(w.duration_min))
        net_kcal = round(max(0.0, float(matched["met"]) - 1.0) * profile.weight_kg * (duration / 60.0), 1)
        workouts.append(
            {
                "label": f"{matched['name']} ({int(round(duration))}m)",
                "duration_min": duration,
                "net_kcal": net_kcal,
            }
        )

    if not items and not workouts and parsed.weight_kg is None and not parsed.routines:
        return AiCommandResponse(
            intent="log",
            message=(
                "I could not ground any food or workout in that sentence. "
                "Name the item and quantity — e.g. `2 idli and 1 boiled egg`."
            ),
            ui_card_type="none",
            card_payload=None,
            citations=[],
        )

    totals = {
        "kcal": round(sum(i.kcal for i in items), 1),
        "protein_g": round(sum(i.protein_g for i in items), 1),
        "carbs_g": round(sum(i.carbs_g for i in items), 1),
        "fat_g": round(sum(i.fat_g for i in items), 1),
    }
    card = MealActivityCard(
        text=raw_text.strip(),
        meal_type=meal_type,
        items=items,
        totals=totals,
        workouts=workouts,
    )
    pieces = [f"{len(items)} food item{'s' if len(items) != 1 else ''}"] if items else []
    if workouts:
        pieces.append(f"{len(workouts)} workout{'s' if len(workouts) != 1 else ''}")
    if parsed.weight_kg is not None:
        pieces.append(f"weight {parsed.weight_kg:.1f} kg")
    message = (
        f"Parsed {' and '.join(pieces)} · {int(round(totals['kcal']))} kcal. Adjust grams, then save."
        if items
        else f"Parsed {' and '.join(pieces)}. Confirm to log it."
    )
    return AiCommandResponse(
        intent="log",
        message=message,
        ui_card_type="meal_activity",
        card_payload=card,
        citations=[],
    )


def _build_simulate_card(repo: Any, raw_text: str) -> AiCommandResponse:
    lower = raw_text.lower()
    baseline = _simulation_baselines(repo)
    profile = repo.get_profile()
    today_local = datetime.now(get_zone(profile.timezone)).date()

    minutes_match = re.search(r"(\d{2,3})\s?(?:min|mins|minutes)", lower)
    minutes = int(minutes_match.group(1)) if minutes_match else 30
    cutting = bool(re.search(r"\b(cut|reduce|drop|less|limit)\b", lower))

    delta_late = 0.0
    if re.search(r"instagram|insta|reels|phone|screen|youtube|shorts", lower) and cutting:
        delta_late = -float(min(minutes, 120))
    if re.search(r"\blate\b|\bbed\b|\bsleep\b|midnight", lower):
        delta_late = -float(min(minutes, 120)) if cutting else delta_late

    delta_kcal = 0.0
    if re.search(r"calorie|kcal|deficit|surplus", lower):
        delta_kcal = -float(min(minutes, 600)) if cutting else float(min(minutes, 400))

    req = SimulatorRequest(
        horizon_days=90,
        delta_kcal_day=delta_kcal,
        delta_workouts_week=1.0 if re.search(r"workout|gym|lift", lower) and cutting else 0.0,
        delta_late_screen_min=delta_late,
        delta_deep_work_min=30.0 if re.search(r"deep work|focus", lower) else 0.0,
    )

    sim = project_trajectory(
        start_date=today_local,
        profile=profile,
        starting_weight_kg=float(baseline["start_weight"]),
        baseline_intake_kcal=float(baseline["avg_intake"]),
        baseline_burn_kcal=float(baseline["avg_burn"]),
        baseline_deep_work_hrs=float(baseline["avg_dw_hrs"]),
        baseline_workouts_week=float(baseline["weekly_workouts"]),
        uncertainty_pct=float(baseline["uncertainty"]),
        req=req,
    )

    goals = repo.get_goals()
    target = goals[0].target_value if goals else 70.0
    goal_date = next((p.date for p in sim.points if p.projected_weight_kg <= target), None)
    last = sim.points[-1] if sim.points else None
    gain = round((last.cumulative_deep_work_hrs - last.baseline_deep_work_hrs), 1) if last else 0.0

    headline = (
        f"Cutting {abs(int(delta_late))} min of late screen time projects {sim.day90_weight_kg:.1f} kg by day 90."
        if delta_late < 0
        else f"Baseline holds at {sim.day90_weight_kg:.1f} kg by day 90."
    )
    card = TrajectoryDeltaCard(
        request=req,
        day30_weight_kg=sim.day30_weight_kg,
        day90_weight_kg=sim.day90_weight_kg,
        day30_delta_kg=sim.day30_delta_kg,
        day90_delta_kg=sim.day90_delta_kg,
        deep_work_gain_hrs=gain,
        projected_goal_date=goal_date,
        headline=headline,
    )
    return AiCommandResponse(
        intent="simulate",
        message=headline,
        ui_card_type="trajectory_delta",
        card_payload=card,
        citations=[
            MetricCitation(
                label="Baseline Burn",
                value=f"{int(round(float(baseline['avg_burn'])))} kcal",
                target=CitationTarget(kind="app", app="fuel"),
            )
        ],
    )


def _build_brief_card(repo: Any) -> AiCommandResponse:
    profile = repo.get_profile()
    today_local = datetime.now(get_zone(profile.timezone)).date()
    hud = repo.compute_daylight_hud(today_local)
    energy = repo.get_energy_for_date(today_local)

    deep_h = round(hud.deep_work_minutes / 60.0, 1)
    focus_target_h = round(hud.focus_target_minutes / 60.0, 1)
    bullets = [
        BriefingBullet(
            text=f"Deep work stands at {deep_h}h against a {focus_target_h}h target.",
            citations=[
                MetricCitation(
                    label="Deep Work",
                    value=f"{deep_h}h",
                    target=CitationTarget(kind="timeline", category="deep_work"),
                )
            ],
        ),
        BriefingBullet(
            text=f"Distraction drift is {int(round(hud.distraction_minutes))}m of merged wall-clock time.",
            citations=[
                MetricCitation(
                    label="Distraction",
                    value=f"{int(round(hud.distraction_minutes))}m",
                    target=CitationTarget(kind="timeline", category="distraction"),
                )
            ],
        ),
        BriefingBullet(
            text=(
                f"Intake {int(round(hud.intake_kcal))} kcal against "
                f"{int(round(energy.total_estimated_burn_kcal))} kcal burn "
                f"({'calibrated' if energy.is_calibrated else f'±{energy.uncertainty_pct:.0f}% estimate'})."
            ),
            citations=[
                MetricCitation(
                    label="Intake",
                    value=f"{int(round(hud.intake_kcal))} kcal",
                    target=CitationTarget(kind="app", app="fuel"),
                )
            ],
        ),
    ]
    headline = (
        f"{hud.waking_hours_remaining:.1f}h daylight left · {deep_h}h deep work · "
        f"{abs(int(round(hud.net_balance_kcal)))} kcal "
        f"{'deficit' if hud.net_balance_kcal < 0 else 'surplus'}"
    )
    card = BriefingCard(headline=headline, bullets=bullets)
    summary = (
        f"{headline}. Focus ratio {hud.deep_work_ratio_pct:.0f}%, protein at "
        f"{int(round((hud.protein_g / max(hud.target_protein_g, 1.0)) * 100))}% of the "
        f"{int(round(hud.target_protein_g))}g target, routine adherence {hud.routine_adherence_pct:.0f}%."
    )
    return AiCommandResponse(
        intent="brief",
        message=summary,
        ui_card_type="briefing",
        card_payload=card,
        citations=_citations_for(hud, energy),
    )


def _build_focus_card(raw_text: str) -> AiCommandResponse:
    match = re.search(r"(\d{1,3})\s?(?:m|min|mins|minutes)?", raw_text)
    duration = 45
    if match:
        duration = max(5, min(180, int(match.group(1))))
    return AiCommandResponse(
        intent="focus",
        message=f"Starting a {duration}-minute Zen Focus block. The distraction shield is armed for the session.",
        ui_card_type="focus_launch",
        card_payload=FocusLaunchCard(duration_min=duration, label="Deep work · protected block"),
        citations=[],
    )


def build_rule_from_text(raw_text: str) -> dict[str, Any]:
    """Translate a plain-English trigger into a valid RULES.yaml trigger."""
    lower = raw_text.lower()
    minutes_match = re.search(r"(\d{2,3})\s?(?:min|mins|minutes)", lower)
    threshold = int(minutes_match.group(1)) if minutes_match else 45
    wants_approval = bool(re.search(r"ask me|approve|confirm|check with me", lower))
    autonomy = "L2_APPROVE" if wants_approval else "L1_NOTIFY"

    if re.search(r"protein", lower):
        hour_match = re.search(r"after\s?(\d{1,2})", lower)
        return {
            "id": f"protein_check_{threshold}",
            "name": f"Protein check · below {threshold}%",
            "enabled": True,
            "condition": {
                "type": "protein_pct_below_after_hour",
                "after_hour_local": int(hour_match.group(1)) if hour_match else 16,
                "min_protein_pct": threshold,
            },
            "skill": "nutrition-balance-coach",
            "autonomy": autonomy,
            "cooldown_minutes": 240,
            "description": f"Nudge when daily protein falls below {threshold}% of target.",
        }

    if re.search(r"\b(late|bed|sleep|wake|midnight)\b", lower):
        return {
            "id": f"wake_drift_{threshold}m",
            "name": f"Wake drift guard · {threshold}m",
            "enabled": True,
            "condition": {"type": "wake_drift_minutes_gte", "threshold_minutes": threshold},
            "skill": "trajectory-simulator",
            "autonomy": autonomy,
            "cooldown_minutes": 720,
            "description": f"Notify when morning wake drift passes {threshold} minutes.",
        }

    if re.search(r"morning|evening|every day at|at \d{1,2}", lower) and not re.search(
        r"instagram|youtube|reels|phone", lower
    ):
        hour_match = re.search(r"at\s?(\d{1,2})(?::(\d{2}))?", lower)
        hour = int(hour_match.group(1)) if hour_match else 7
        minute = int(hour_match.group(2) or 0) if hour_match else 0
        start = f"{hour:02d}:{minute:02d}"
        end = f"{min(hour + 2, 23):02d}:{minute:02d}"
        return {
            "id": f"scheduled_check_{hour:02d}{minute:02d}",
            "name": f"Scheduled check · {start}",
            "enabled": True,
            "condition": {"type": "time_window", "start_hhmm": start, "end_hhmm": end, "once_per_day": True},
            "skill": "morning-briefing",
            "autonomy": autonomy,
            "cooldown_minutes": 720,
            "description": f"Run the briefing playbook inside the {start}–{end} window.",
        }

    app_name = (
        "Instagram"
        if re.search(r"instagram|insta|reels", lower)
        else "YouTube"
        if re.search(r"youtube|shorts", lower)
        else "short-form video"
    )
    return {
        "id": f"{app_name.lower().replace(' ', '_')}_limit_{threshold}m",
        "name": f"{app_name} limit · {threshold}m/hour",
        "enabled": True,
        "condition": {"type": "distraction_minutes_recent", "window_minutes": 60, "threshold_minutes": threshold},
        "skill": "distraction-shield",
        "autonomy": autonomy,
        "cooldown_minutes": 90,
        "description": f"Trigger when {app_name} passes {threshold} minutes inside a rolling hour.",
    }


def _build_rule_card(raw_text: str) -> AiCommandResponse:
    rule = build_rule_from_text(raw_text)
    yaml_block = yaml.safe_dump([rule], sort_keys=False, allow_unicode=True)
    yaml_body = "\n".join(f"  {line}" if line.strip() else line for line in yaml_block.splitlines()[1:])
    diff = [RuleDiffLine(type="context", text="triggers:")]
    diff.extend(RuleDiffLine(type="add", text=line) for line in yaml_body.splitlines())
    card = RuleDiffCard(rule=rule, yaml_after=yaml_body, diff=diff)
    return AiCommandResponse(
        intent="rule",
        message=(
            f"Prepared a new {'L2 Ask Me' if rule['autonomy'] == 'L2_APPROVE' else 'L1 Notify'} rule "
            f"`{rule['id']}`. Review the RULES.yaml diff, then save."
        ),
        ui_card_type="rule_diff",
        card_payload=card,
        citations=[],
    )


async def _polish_brief(message: str, facts: dict[str, Any]) -> tuple[str, bool]:
    """Optional LLM rephrase of an already-verified sentence. Never invents numbers."""
    api_key = (settings.llm_api_key or "").strip()
    if not api_key:
        return message, False
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                f"{settings.llm_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": settings.llm_model,
                    "temperature": 0.2,
                    "messages": [
                        {
                            "role": "system",
                            "content": (
                                "Rewrite the provided verified life-OS metrics into one calm sentence. "
                                "Never invent, round differently, or drop a number. Return plain text only."
                            ),
                        },
                        {"role": "user", "content": json.dumps(facts)},
                    ],
                },
            )
            resp.raise_for_status()
            text = str(resp.json()["choices"][0]["message"]["content"]).strip()
            return (text or message), bool(text)
    except Exception:
        return message, False


async def route_ai_command(repo: Any, raw_text: str) -> AiCommandResponse:
    """Main entry point used by the FastAPI route."""
    intent = detect_intent(raw_text)

    if intent == "log":
        return _build_log_card(repo, raw_text)
    if intent == "simulate":
        return _build_simulate_card(repo, raw_text)
    if intent == "focus":
        return _build_focus_card(_strip_command(raw_text, "focus") or raw_text)
    if intent == "rule":
        return _build_rule_card(raw_text)
    if intent == "brief":
        response = _build_brief_card(repo)
        polished, used_llm = await _polish_brief(
            response.message,
            {
                "verified_sentence": response.message,
                "headline": response.card_payload.headline if response.card_payload else "",
            },
        )
        return response.model_copy(update={"message": polished, "parser_mode": "llm" if used_llm else "deterministic"})

    profile = repo.get_profile()
    today_local = datetime.now(get_zone(profile.timezone)).date()
    hud = repo.compute_daylight_hud(today_local)
    energy = repo.get_energy_for_date(today_local)
    return AiCommandResponse(
        intent="unknown",
        message=HELP_MESSAGE,
        ui_card_type="none",
        card_payload=None,
        citations=_citations_for(hud, energy),
    )


__all__ = [
    "detect_intent",
    "build_rule_from_text",
    "route_ai_command",
    "HELP_MESSAGE",
]
