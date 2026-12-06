"""Read-only FastMCP server exposing My-Day behavioral twin tools over STDIO or Streamable HTTP."""

from __future__ import annotations

import argparse
from datetime import date, datetime
from pathlib import Path
from typing import Any

try:
    from mcp.server.fastmcp import FastMCP
except ImportError:
    from mcp.server.mcpserver import MCPServer as FastMCP

from backend.config import settings
from backend.db.database import DatabaseManager
from backend.db.repository import ChronosRepository
from backend.engines.energy_engine import MetCompendium
from backend.engines.nutrition_matcher import NutritionDatabase
from backend.engines.time_utils import get_zone
from backend.engines.trajectory_engine import project_trajectory
from backend.schemas.models import SimulatorRequest


def create_mcp_server(db_path: Path | None = None) -> FastMCP:
    """Create a read-only FastMCP server backed by My-Day SQLite WAL database."""
    resolved_db = db_path or settings.db_path
    db_mgr = DatabaseManager(resolved_db)
    if not resolved_db.exists():
        db_mgr.init_schema(default_timezone=settings.chronos_timezone)
    food_db = NutritionDatabase(settings.food_path)
    met_db = MetCompendium(settings.met_path)
    repo = ChronosRepository(db_mgr, food_db, met_db)

    mcp = FastMCP(
        name="My-Day Twin",
        instructions="Read-only local MCP server exposing My-Day behavioral, nutrition, and trajectory metrics.",
    )

    @mcp.tool()
    def get_daylight_status(date_str: str | None = None) -> dict[str, Any]:
        """Return Daylight HUD status (hours elapsed/remaining, focus ratio, net calories, protein, adherence)."""
        profile = repo.get_profile()
        target_day = date.fromisoformat(date_str) if date_str else datetime.now(get_zone(profile.timezone)).date()
        return repo.compute_daylight_hud(target_day).model_dump()

    @mcp.tool()
    def get_energy_summary(date_str: str | None = None) -> dict[str, Any]:
        """Return read-only daily energy burn breakdown (BMR, NEAT, Net EAT, TEF, Adaptive TDEE) without DB writes."""
        profile = repo.get_profile()
        target_day = date.fromisoformat(date_str) if date_str else datetime.now(get_zone(profile.timezone)).date()
        day_str = target_day.isoformat()
        with repo.db.connection(readonly=True) as conn:
            row = conn.execute("SELECT * FROM energy_burn_logs WHERE date = ?", (day_str,)).fetchone()
        if row is not None:
            return dict(row)
        # Fallback pure in-memory calculation without writing to SQLite
        meals = repo.get_nutrition_logs_for_date(target_day)
        intake_kcal = sum(m.total_kcal for m in meals)
        return {
            "date": day_str,
            "intake_kcal": round(intake_kcal, 1),
            "note": "No persisted energy_burn_logs row yet for this date.",
        }

    @mcp.tool()
    def query_life_events(
        date_str: str | None = None,
        category: str | None = None,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        """Query chronological unified life events for a local date (read-only)."""
        profile = repo.get_profile()
        target_day = date.fromisoformat(date_str) if date_str else datetime.now(get_zone(profile.timezone)).date()
        events = repo.get_timeline_events_for_local_date(target_day, profile.timezone)
        if category:
            events = [ev for ev in events if ev.category == category]
        return [ev.model_dump() for ev in events[: max(1, min(200, limit))]]

    @mcp.tool()
    def get_trajectory_report(
        horizon_days: int = 90,
        delta_kcal_day: float = 0.0,
        delta_workouts_week: float = 0.0,
        delta_late_screen_min: float = 0.0,
    ) -> dict[str, Any]:
        """Run deterministic 30/90-day weight and deep-work trajectory simulation (read-only)."""
        profile = repo.get_profile()
        today = datetime.now(get_zone(profile.timezone)).date()
        rows = repo.get_daily_behavior_rows(window_days=14, read_only=True)
        valid_in = [r.intake_kcal for r in rows if r.intake_kcal >= 800]
        avg_in = sum(valid_in) / len(valid_in) if valid_in else 2100.0
        avg_burn = sum(r.burn_kcal for r in rows) / len(rows) if rows else 2450.0
        avg_dw_hrs = (sum(r.total_deep_work_min for r in rows) / len(rows) / 60.0) if rows else 3.8
        weekly_workouts = (sum(1 for r in rows if r.workout_minutes >= 15.0) / max(1, len(rows))) * 7.0
        weights = repo.get_weight_history(limit=1)
        start_w = weights[-1].ewma_trend_weight_kg if weights else profile.weight_kg

        with repo.db.connection(readonly=True) as conn:
            row = conn.execute("SELECT * FROM energy_burn_logs WHERE date = ?", (today.isoformat(),)).fetchone()
        blended_tdee = float(row["blended_tdee_kcal"]) if row and row["blended_tdee_kcal"] else avg_burn
        uncertainty = float(row["uncertainty_pct"]) if row else 12.5

        sim = project_trajectory(
            start_date=today,
            profile=profile,
            starting_weight_kg=start_w,
            baseline_intake_kcal=avg_in,
            baseline_burn_kcal=blended_tdee,
            baseline_deep_work_hrs=avg_dw_hrs,
            baseline_workouts_week=weekly_workouts,
            uncertainty_pct=uncertainty,
            req=SimulatorRequest(
                horizon_days=max(7, min(180, horizon_days)),
                delta_kcal_day=delta_kcal_day,
                delta_workouts_week=delta_workouts_week,
                delta_late_screen_min=delta_late_screen_min,
                delta_deep_work_min=0.0,
            ),
        )
        return sim.model_dump()

    return mcp


mcp_server = create_mcp_server()


def main() -> None:
    parser = argparse.ArgumentParser(description="Run My-Day Read-Only FastMCP Server")
    parser.add_argument(
        "--transport",
        choices=["stdio", "streamable-http"],
        default="stdio",
        help="MCP transport mode",
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    args = parser.parse_args()

    if args.transport == "streamable-http":
        mcp_server.run(transport="streamable-http", host=args.host, port=args.port)
    else:
        mcp_server.run(transport="stdio")


if __name__ == "__main__":
    main()
