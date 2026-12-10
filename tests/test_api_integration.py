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
