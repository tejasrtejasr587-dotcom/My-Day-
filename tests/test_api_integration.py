"""End-to-end FastAPI API integration tests over an isolated temporary SQLite database."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import create_app


def test_full_api_lifecycle(tmp_path: Path) -> None:
    app = create_app(db_path=tmp_path / "api_test.db", enable_poller=False, config_dir=tmp_path / "config")
    with TestClient(app) as client:
        h = client.get("/api/v1/health")
        assert h.status_code == 200
        assert h.json()["app_name"] == "My-Day"

        # 5-second quick log mixing wake, Indian + USDA foods, and workout
        ql = client.post(
            "/api/v1/quick-log",
            json={"text": "Woke up at 6:40, ate 2 masala dosa with sambar and 1 boiled egg, did 45 min weight lifting"},
        )
        assert ql.status_code == 200
        q_data = ql.json()
        assert len(q_data["created_nutrition_logs"]) == 1
        nut_log = q_data["created_nutrition_logs"][0]
        orig_kcal = nut_log["total_kcal"]
        orig_tef = q_data["updated_energy"]["tef_kcal"]
        assert orig_kcal > 600
        assert orig_tef > 0

        # Inline gram edit -> deterministic macro & TEF recalculation
        patch_resp = client.patch(
            f"/api/v1/nutrition/{nut_log['id']}",
            json={"is_verified": True, "item_patches": [{"index": 0, "grams": 180.0}]},
        )
        assert patch_resp.status_code == 200
        patched = patch_resp.json()
        assert patched["is_verified"] is True
        assert patched["total_kcal"] < orig_kcal

        # Dashboard reflects updated telemetry + brief
        dash = client.get("/api/v1/dashboard")
        assert dash.status_code == 200
        d_json = dash.json()
        assert d_json["hud"]["intake_kcal"] == patched["total_kcal"]
        assert d_json["energy"]["eat_workout_kcal"] > 200
        assert len(d_json["timeline_events"]) >= 3

        # Simulator projection endpoint
        sim = client.post(
            "/api/v1/simulator/project",
            json={"horizon_days": 90, "delta_kcal_day": -300, "delta_workouts_week": 1, "delta_late_screen_min": -30},
        )
        assert sim.status_code == 200
        assert len(sim.json()["points"]) == 90

        # Food search endpoint
        fs = client.get("/api/v1/foods/search?q=dosa")
        assert fs.status_code == 200
        assert len(fs.json()) >= 1

        # Phase 3: Collectors, Brain Studio, Manual Skill Run & L2 Approval Queue
        cols = client.get("/api/v1/collectors")
        assert cols.status_code == 200
        assert len(cols.json()["collectors"]) == 4

        brain = client.get("/api/v1/studio/brain")
        assert brain.status_code == 200
        assert len(brain.json()["skills"]) >= 4

        skill_run = client.post("/api/v1/agent/run-skill/distraction-shield", json={"autonomy_override": "L2_APPROVE"})
        assert skill_run.status_code == 200
        assert skill_run.json()["decision"] == "pending_approval"

        inbox = client.get("/api/v1/agent/inbox").json()
        assert len(inbox["approvals"]) >= 1
        pending_id = inbox["approvals"][0]["id"]
        res_app = client.post(f"/api/v1/agent/approvals/{pending_id}/resolve", json={"decision": "approve"})
        assert res_app.status_code == 200
        assert res_app.json()["status"] == "executed"

        # Stage 2 additions: health/ping, event create+patch, AI command router, X-MyDay-Token auth
        ping = client.get("/api/v1/health/ping")
        assert ping.status_code == 200
        assert ping.json()["status"] == "ok"

        ev_create = client.post(
            "/api/v1/events",
            json={
                "idempotency_key": "zen_focus_1",
                "start_time": "2026-12-06T09:00:00Z",
                "end_time": "2026-12-06T09:45:00Z",
                "source": "quick_log",
                "category": "deep_work",
                "label": "Zen Focus Sprint",
                "cognitive_load": 2,
            },
        )
        assert ev_create.status_code == 200
        ev_id = ev_create.json()["id"]
        ev_patch = client.patch(f"/api/v1/events/{ev_id}", json={"category": "college", "label": "Algorithms Lecture"})
        assert ev_patch.status_code == 200
        assert ev_patch.json()["category"] == "college"

        for cmd, expected_type in [
            ("/log 1 banana", "meal_activity"),
            ("/simulate -300 kcal +1 workout", "trajectory_delta"),
            ("/brief", "briefing"),
            ("/focus 50 Deep Coding", "focus_launch"),
            ("/rule if I use Instagram more than 25 min, ask me", "rule_diff"),
        ]:
            cmd_res = client.post("/api/v1/ai/command", json={"text": cmd})
            assert cmd_res.status_code == 200
            assert cmd_res.json()["ui_card_type"] == expected_type

        # Verify X-MyDay-Token guard when configured
        from backend.config import settings as app_settings

        orig_tok = app_settings.myday_sync_token
        app_settings.myday_sync_token = "secret-lan-token-123"
        try:
            unauth = client.post("/api/v1/ingest/mobile", json={"device_id": "android-1", "usage_events": []})
            assert unauth.status_code == 401
            authed = client.post(
                "/api/v1/ingest/mobile",
                headers={"X-MyDay-Token": "secret-lan-token-123"},
                json={
                    "device_id": "android-1",
                    "usage_events": [
                        {
                            "package_name": "md.obsidian",
                            "app_label": "Obsidian",
                            "start_time": "2026-12-06T10:00:00Z",
                            "end_time": "2026-12-06T10:30:00Z",
                            "idempotency_key": "mob_idem_1",
                        }
                    ],
                },
            )
            assert authed.status_code == 200
            assert authed.json()["ingested_events"] == 1
        finally:
            app_settings.myday_sync_token = orig_tok


def test_lan_token_auth_enforced_for_api_routes(tmp_path: Path) -> None:
    from backend.config import settings as app_settings

    app = create_app(db_path=tmp_path / "auth.db", enable_poller=False, config_dir=tmp_path / "config")
    orig_token = app_settings.myday_sync_token
    orig_bind = app_settings.myday_bind_host
    token = "lan-token-unit-test-98765"
    app_settings.myday_sync_token = token
    app_settings.myday_bind_host = "127.0.0.1"
    try:
        with TestClient(app) as client:
            ping = client.get("/api/v1/health/ping")
            assert ping.status_code == 200
            assert ping.json()["auth_required"] is True

            missing = client.get("/api/v1/dashboard")
            assert missing.status_code == 401
            wrong = client.get("/api/v1/dashboard", headers={"X-MyDay-Token": "wrong-token"})
            assert wrong.status_code == 401
            valid = client.get("/api/v1/dashboard", headers={"X-MyDay-Token": token})
            assert valid.status_code == 200

            missing_post = client.post("/api/v1/quick-log", json={"text": "ate 1 banana"})
            assert missing_post.status_code == 401
            wrong_post = client.post(
                "/api/v1/quick-log",
                headers={"X-MyDay-Token": "wrong-token"},
                json={"text": "ate 1 banana"},
            )
            assert wrong_post.status_code == 401
            valid_post = client.post(
                "/api/v1/quick-log",
                headers={"X-MyDay-Token": token},
                json={"text": "ate 1 banana"},
            )
            assert valid_post.status_code == 200
            assert token not in wrong.text
            assert token not in missing.text
    finally:
        app_settings.myday_sync_token = orig_token
        app_settings.myday_bind_host = orig_bind


def test_lan_binding_fails_closed_without_token(tmp_path: Path) -> None:
    from backend.config import settings as app_settings

    app = create_app(db_path=tmp_path / "lan.db", enable_poller=False, config_dir=tmp_path / "config")
    orig_token = app_settings.myday_sync_token
    orig_bind = app_settings.myday_bind_host
    app_settings.myday_sync_token = ""
    app_settings.myday_bind_host = "0.0.0.0"
    try:
        with TestClient(app) as client:
            ping = client.get("/api/v1/health/ping")
            assert ping.status_code == 200
            assert ping.json()["auth_required"] is True
            assert client.get("/api/v1/dashboard").status_code == 401
            assert client.post("/api/v1/quick-log", json={"text": "ate 1 banana"}).status_code == 401
    finally:
        app_settings.myday_sync_token = orig_token
        app_settings.myday_bind_host = orig_bind


def test_api_key_masking_and_preservation(tmp_path: Path) -> None:
    import json

    app = create_app(db_path=tmp_path / "mask.db", enable_poller=False, config_dir=tmp_path / "config")
    raw = "".join(["sk", "-", "test", "-", "SECRET", "-", "KEY", "-", "9876"])
    new_raw = "".join(["AI", "za", "NEWKEY", "1234567890", "abcd"])
    with TestClient(app) as client:
        put = client.put(
            "/api/v1/studio/model",
            json={
                "provider": "openai",
                "model_name": "gpt-4o-mini",
                "base_url": "https://api.openai.com/v1",
                "api_key": raw,
            },
        )
        assert put.status_code == 200
        assert raw not in put.text
        data = put.json()
        assert data["has_api_key"] is True
        assert data["api_key_masked"] == "••••9876"
        assert data["api_key"] == ""

        brain = client.get("/api/v1/studio/brain")
        assert brain.status_code == 200
        assert raw not in brain.text
        mc = brain.json()["model_config"]
        assert mc["has_api_key"] is True
        assert mc["api_key_masked"] == "••••9876"
        assert mc["api_key"] == ""

        settings_path = app.state.config_loader.agent_settings_path
        assert json.loads(settings_path.read_text(encoding="utf-8"))["api_key"] == raw

        blank = client.put(
            "/api/v1/studio/model",
            json={
                "provider": "openai",
                "model_name": "gpt-4o-mini",
                "base_url": "https://api.openai.com/v1",
                "api_key": "",
            },
        )
        assert blank.status_code == 200
        assert raw not in blank.text
        assert blank.json()["has_api_key"] is True
        assert json.loads(settings_path.read_text(encoding="utf-8"))["api_key"] == raw

        masked = client.put("/api/v1/studio/model", json={"api_key": "••••9876"})
        assert masked.status_code == 200
        assert masked.json()["has_api_key"] is True
        assert json.loads(settings_path.read_text(encoding="utf-8"))["api_key"] == raw

        omitted = client.put("/api/v1/studio/model", json={"model_name": "gpt-4o"})
        assert omitted.status_code == 200
        assert omitted.json()["has_api_key"] is True
        assert json.loads(settings_path.read_text(encoding="utf-8"))["api_key"] == raw

        replaced = client.put("/api/v1/studio/model", json={"api_key": new_raw})
        assert replaced.status_code == 200
        assert new_raw not in replaced.text
        assert replaced.json()["api_key_masked"] == "••••abcd"
        assert json.loads(settings_path.read_text(encoding="utf-8"))["api_key"] == new_raw

        cleared = client.put("/api/v1/studio/model", json={"clear_api_key": True})
        assert cleared.status_code == 200
        assert cleared.json()["has_api_key"] is False
        assert cleared.json()["api_key_masked"] == ""
        assert json.loads(settings_path.read_text(encoding="utf-8"))["api_key"] == ""


def test_raw_api_keys_redacted_from_audit_log_and_errors(tmp_path: Path) -> None:
    from backend.config import settings as app_settings

    app = create_app(db_path=tmp_path / "audit.db", enable_poller=False, config_dir=tmp_path / "config")
    raw = "".join(["sk", "-", "audit", "-", "LEAK", "-", "4321"])
    with TestClient(app, raise_server_exceptions=False) as client:
        put = client.put("/api/v1/studio/model", json={"api_key": raw})
        assert put.status_code == 200

        audit_id = app.state.gatekeeper.record_audit(
            trigger_id="test-trigger",
            trigger_source="manual",
            skill_name="test-skill",
            autonomy_level="L1_NOTIFY",
            model_provider="openai",
            model_name="gpt-4o-mini",
            tool_calls=[f"call provider with {raw}"],
            decision="executed",
            token_estimate=10,
            details=f"provider error with key {raw}",
        )
        with app.state.db.connection(readonly=True) as conn:
            row = conn.execute(
                "SELECT details, tool_calls_json FROM agent_audit_log WHERE id = ?", (audit_id,)
            ).fetchone()
        assert raw not in row["details"]
        assert raw not in row["tool_calls_json"]
        assert "••••4321" in row["details"]

        inbox = client.get("/api/v1/agent/inbox")
        assert inbox.status_code == 200
        assert raw not in inbox.text

        async def boom(_message: str):
            raise RuntimeError(f"upstream failed for key {raw}")

        app.state.agent_runtime.chat_with_twin = boom
        resp = client.post("/api/v1/agent/chat", json={"message": "hello"})
        assert resp.status_code == 500
        assert raw not in resp.text
        assert "••••4321" in resp.text

        orig_token = app_settings.myday_sync_token
        app_settings.myday_sync_token = "myday-lan-token-7777"
        try:
            denied = client.get("/api/v1/dashboard", headers={"X-MyDay-Token": "myday-lan-token-0000"})
            assert denied.status_code == 401
            assert "myday-lan-token-7777" not in denied.text
        finally:
            app_settings.myday_sync_token = orig_token
