"""Unit & integration tests for timezone boundaries, cross-midnight clipping, ActivityWatch AFK merge, and SQLite ingestion."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from backend.config import settings
from backend.db.database import DatabaseManager
from backend.db.repository import ChronosRepository
from backend.engines.energy_engine import MetCompendium
from backend.engines.nutrition_matcher import NutritionDatabase
from backend.engines.time_utils import compute_daylight_window, format_utc_iso, local_day_bounds_utc
from backend.schemas.models import LifeEventCreate, MobileHealthConnectPayload, MobileIngestRequest, MobileUsageEvent
from backend.telemetry.activitywatch_poller import intersect_window_with_not_afk


def test_ist_day_bounds_and_cross_midnight_clipping(tmp_path: Path) -> None:
    db = DatabaseManager(tmp_path / "test.db")
    db.init_schema(default_timezone="Asia/Kolkata")
    repo = ChronosRepository(
        db,
        NutritionDatabase(settings.food_path),
        MetCompendium(settings.met_path),
    )

    # Event from 2026-12-05 23:30 IST to 2026-12-06 01:00 IST (90 minutes crossing midnight)
    # 23:30 IST on Dec 5 == 18:00Z on Dec 5
    # 01:00 IST on Dec 6 == 19:30Z on Dec 5
    repo.create_life_event(
        LifeEventCreate(
            dedup_key="cross_midnight_1",
            start_time="2026-12-05T18:00:00Z",
            end_time="2026-12-05T19:30:00Z",
            source="laptop",
            category="deep_work",
            label="Late Coding",
            cognitive_load=2,
        )
    )

    dec5_events = repo.get_timeline_events_for_local_date(date(2026, 12, 5), "Asia/Kolkata")
    dec6_events = repo.get_timeline_events_for_local_date(date(2026, 12, 6), "Asia/Kolkata")

    assert len(dec5_events) == 1
    assert dec5_events[0].duration_sec == 1800  # 23:30..00:00 IST = 30 min

    assert len(dec6_events) == 1
    assert dec6_events[0].duration_sec == 3600  # 00:00..01:00 IST = 60 min


def test_daylight_hud_midnight_overrun_no_negative_hours() -> None:
    # Current time is 00:15 IST (18:45Z prev UTC day) when target sleep was 23:15 IST
    now_utc = datetime(2026, 12, 6, 18, 45, tzinfo=timezone.utc)  # 2026-12-07 00:15 IST
    res = compute_daylight_window(
        now_utc=now_utc,
        tz_name="Asia/Kolkata",
        target_wake_hhmm="06:45",
        target_sleep_hhmm="23:15",
    )
    assert res["waking_hours_remaining"] == 0.0
    assert res["daylight_progress_pct"] == 100.0
    assert res["is_past_bedtime"] is True
    assert res["bedtime_overrun_minutes"] == 60


def test_activitywatch_afk_intersection_excludes_idle_time() -> None:
    # Window says VS Code open 60 min, but AFK bucket says only first 20 min was not-afk
    win = [
        {"timestamp": "2026-12-06T04:00:00Z", "duration": 3600.0, "data": {"app": "Code.exe", "title": "main.py"}}
    ]
    afk = [
        {"timestamp": "2026-12-06T04:00:00Z", "duration": 1200.0, "data": {"status": "not-afk"}},
        {"timestamp": "2026-12-06T04:20:00Z", "duration": 2400.0, "data": {"status": "afk"}},
    ]
    filtered = intersect_window_with_not_afk(win, afk)
    assert len(filtered) == 1
    s, e, app, _ = filtered[0]
    assert int((e - s).total_seconds()) == 1200
    assert app == "Code.exe"


def test_mobile_ingest_idempotency_and_overlap_dedup(tmp_path: Path) -> None:
    db = DatabaseManager(tmp_path / "mobile.db")
    db.init_schema(default_timezone="Asia/Kolkata")
    repo = ChronosRepository(
        db,
        NutritionDatabase(settings.food_path),
        MetCompendium(settings.met_path),
    )

    payload = MobileIngestRequest(
        device_id="pixel-9",
        usage_events=[
            MobileUsageEvent(
                package_name="com.google.android.youtube",
                app_label="YouTube",
                start_time="2026-12-06T06:00:00Z",
                end_time="2026-12-06T06:30:00Z",
            )
        ],
        health_connect=[
            MobileHealthConnectPayload(
                date="2026-12-06",
                steps_count=9200,
                active_calories_burned_kcal=480.0,
            )
        ],
    )

    first = repo.ingest_mobile_batch(payload)
    second = repo.ingest_mobile_batch(payload)
    assert first.ingested_events == 1
    assert first.skipped_duplicates == 0
    assert second.ingested_events == 0
    assert second.skipped_duplicates == 1

    # Also verify laptop deep_work overlapping phone distraction doesn't exceed wall clock
    repo.create_life_event(
        LifeEventCreate(
            dedup_key="laptop_overlap",
            start_time="2026-12-06T06:00:00Z",
            end_time="2026-12-06T07:00:00Z",
            source="laptop",
            category="deep_work",
            label="VS Code",
        )
    )
    events = repo.get_timeline_events_for_local_date(date(2026, 12, 6), "Asia/Kolkata")
    dw_min, dist_min = repo.compute_merged_focus_metrics(events)
    assert dist_min == 30.0
    assert dw_min == 30.0  # 60m laptop minus 30m overlapping phone distraction = 30m!
