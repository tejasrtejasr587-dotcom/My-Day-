"""Tests for CollectorRegistry, Screenpipe/ActivityWatch privacy filtering, and external MCP config."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from backend.agent.config_loader import ConfigLoader
from backend.collectors.base import PrivacyFilterConfig, apply_privacy_filter
from backend.collectors.registry import CollectorRegistry
from backend.config import settings
from backend.db.database import DatabaseManager
from backend.db.repository import ChronosRepository
from backend.engines.energy_engine import MetCompendium
from backend.engines.nutrition_matcher import NutritionDatabase
from backend.engines.time_utils import format_utc_iso


def test_privacy_filter_blocks_apps_redacts_titles_and_pauses() -> None:
    now = datetime(2026, 12, 6, 12, 0, tzinfo=timezone.utc)
    privacy = PrivacyFilterConfig(
        blocked_apps=["1password.exe", "incognito"],
        redacted_title_keywords=["bank", "password", "otp"],
        privacy_pause_until=None,
    )

    # Blocked app dropped before persistence
    ok1, _, _ = apply_privacy_filter("1Password.exe", "Vault", privacy, now)
    assert ok1 is False

    # Keyword in title redacted while preserving app
    ok2, app2, title2 = apply_privacy_filter("msedge.exe", "HDFC Bank NetBanking", privacy, now)
    assert ok2 is True
    assert app2 == "msedge.exe"
    assert title2 == "[REDACTED]"

    # Safe event passes untouched
    ok3, app3, title3 = apply_privacy_filter("Code.exe", "main.py", privacy, now)
    assert ok3 is True
    assert title3 == "main.py"

    # Active privacy pause blocks everything
    paused = privacy.model_copy(update={"privacy_pause_until": format_utc_iso(now + timedelta(minutes=15))})
    ok4, _, _ = apply_privacy_filter("Code.exe", "main.py", paused, now)
    assert ok4 is False


@pytest.mark.anyio
async def test_collector_registry_toggles_and_privacy_blocks_before_db(tmp_path: Path) -> None:
    db = DatabaseManager(tmp_path / "col.db")
    db.init_schema(default_timezone="Asia/Kolkata")
    repo = ChronosRepository(db, NutritionDatabase(settings.food_path), MetCompendium(settings.met_path))
    cfg = ConfigLoader(config_dir=tmp_path / "config")
    reg = CollectorRegistry(repo, cfg)

    statuses = {s.id: s for s in reg.list_statuses()}
    assert set(statuses.keys()) == {"activitywatch", "screenpipe", "mobile", "mcp_external"}
    assert statuses["activitywatch"].enabled is True
    assert statuses["screenpipe"].enabled is False

    # Enable screenpipe and pause privacy globally -> sync must pause without writing rows
    reg.update_collector("screenpipe", enabled=True)
    rules = cfg.load_rules()
    rules["privacy"]["privacy_pause_until"] = format_utc_iso(datetime.now(timezone.utc) + timedelta(minutes=20))
    cfg.save_rules(rules)

    res = await reg.sync_collector("activitywatch")
    assert res.status == "paused"
    ev_cnt, _ = repo.get_db_counts()
    assert ev_cnt == 0
