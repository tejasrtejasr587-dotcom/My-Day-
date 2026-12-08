"""Tests for the Phase 4 AI command router, health probe and Zen Focus logging."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.config import settings
from backend.engines.ai_command_router import build_rule_from_text, detect_intent
from backend.main import create_app


def _client(tmp_path: Path) -> TestClient:
    app = create_app(
        db_path=tmp_path / "ai_test.db",
        enable_poller=False,
        config_dir=tmp_path / "config",
    )
    return TestClient(app)


def test_health_ping_is_lightweight(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        resp = client.get("/api/v1/health/ping")
        assert resp.status_code == 200
        body = resp.json()
        assert body["status"] == "ok"
        assert body["mode"] == "live"


def test_intent_detection_covers_slash_and_natural_language() -> None:
    assert detect_intent("/log 2 idli") == "log"
    assert detect_intent("I ate 2 idli and sambar") == "log"
    assert detect_intent("/simulate cut Instagram by 45 min") == "simulate"
    assert detect_intent("what if I cut Instagram by 45 min") == "simulate"
    assert detect_intent("/brief") == "brief"
    assert detect_intent("how am i doing today") == "brief"
    assert detect_intent("/focus 45m") == "focus"
    assert detect_intent("/rule if I use Instagram more than 45 min, ask me") == "rule"
    assert detect_intent("paint the sky") == "unknown"


def test_ai_log_returns_generative_meal_card(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        resp = client.post(
            "/api/v1/ai/command",
            json={"text": "/log 2 masala dosa with sambar and 1 boiled egg"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["intent"] == "log"
        assert body["ui_card_type"] == "meal_activity"
        card = body["card_payload"]
        assert card["kind"] == "meal_activity"
        assert len(card["items"]) >= 2
        assert card["totals"]["kcal"] > 300
        for item in card["items"]:
            assert item["confidence_label"] in ("Database Match", "Estimated")
            assert item["grams"] > 0
            assert item["kcal"] >= 0


def test_ai_simulate_is_deterministic_and_structured(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        resp = client.post(
            "/api/v1/ai/command",
            json={"text": "/simulate what if I cut Instagram by 45 min a day"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["intent"] == "simulate"
        assert body["ui_card_type"] == "trajectory_delta"
        assert body["parser_mode"] == "deterministic"
        card = body["card_payload"]
        assert card["kind"] == "trajectory_delta"
        assert card["request"]["delta_late_screen_min"] == -45.0
        assert card["request"]["horizon_days"] == 90
        assert card["day90_weight_kg"] > 0


def test_ai_brief_returns_clickable_citations(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        resp = client.post("/api/v1/ai/command", json={"text": "/brief how am I doing today"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["intent"] == "brief"
        assert body["ui_card_type"] == "briefing"
        assert body["card_payload"]["kind"] == "briefing"
        assert len(body["card_payload"]["bullets"]) >= 2
        assert len(body["citations"]) >= 3
        timeline_citations = [c for c in body["citations"] if c["target"]["kind"] == "timeline"]
        assert timeline_citations, "briefing must cite at least one timeline block"
        assert all("value" in c and "label" in c for c in body["citations"])


def test_ai_brief_stays_deterministic_without_llm_key(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "llm_api_key", "")
    with _client(tmp_path) as client:
        body = client.post("/api/v1/ai/command", json={"text": "/brief"}).json()
        assert body["parser_mode"] == "deterministic"
        assert body["message"]


def test_ai_focus_command_parses_duration(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        body = client.post("/api/v1/ai/command", json={"text": "/focus 25m"}).json()
        assert body["intent"] == "focus"
        assert body["ui_card_type"] == "focus_launch"
        assert body["card_payload"]["duration_min"] == 25


def test_ai_rule_command_produces_valid_yaml_diff(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        body = client.post(
            "/api/v1/ai/command",
            json={"text": "/rule if I use Instagram more than 45 min, ask me first"},
        ).json()
        assert body["intent"] == "rule"
        assert body["ui_card_type"] == "rule_diff"
        card = body["card_payload"]
        assert card["rule"]["condition"]["type"] == "distraction_minutes_recent"
        assert card["rule"]["condition"]["threshold_minutes"] == 45
        assert card["rule"]["autonomy"] == "L2_APPROVE"
        assert any(line["type"] == "add" for line in card["diff"])
        assert "triggers:" in card["diff"][0]["text"]


def test_rule_builder_maps_conditions_to_scheduler_types() -> None:
    protein = build_rule_from_text("/rule if my protein is below 60% after 17:00 nudge me")
    assert protein["condition"]["type"] == "protein_pct_below_after_hour"
    sleep = build_rule_from_text("/rule if I sleep late, ask me before continuing")
    assert sleep["condition"]["type"] == "wake_drift_minutes_gte"
    assert sleep["autonomy"] == "L2_APPROVE"
    window = build_rule_from_text("/rule every morning at 7 run my briefing")
    assert window["condition"]["type"] == "time_window"
    assert window["condition"]["once_per_day"] is True


def test_ai_unknown_intent_returns_help_card(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        body = client.post("/api/v1/ai/command", json={"text": "paint the sky"}).json()
        assert body["intent"] == "unknown"
        assert body["ui_card_type"] == "none"
        assert body["card_payload"] is None
        assert "/log" in body["message"]


def test_focus_session_writes_life_event(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        resp = client.post(
            "/api/v1/focus/sessions",
            json={"duration_min": 30, "label": "Zen Focus session"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["event"]["category"] == "deep_work"
        assert body["deep_work_minutes"] >= 30
        assert "Logged 30m" in body["summary"]

        dashboard = client.get("/api/v1/dashboard").json()
        assert any(ev["label"] == "Zen Focus session" for ev in dashboard["timeline_events"])


def test_patch_event_re_tags_and_rejects_unknown(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        client.post("/api/v1/quick-log", json={"text": "ate 1 masala dosa"})
        dashboard = client.get("/api/v1/dashboard").json()
        meal_event = next(ev for ev in dashboard["timeline_events"] if ev["category"] == "meal")

        resp = client.patch(f"/api/v1/events/{meal_event['id']}", json={"category": "deep_work"})
        assert resp.status_code == 200
        assert resp.json()["category"] == "deep_work"

        missing = client.patch("/api/v1/events/999999", json={"category": "deep_work"})
        assert missing.status_code == 404
