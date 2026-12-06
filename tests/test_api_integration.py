"""End-to-end FastAPI API integration tests over an isolated temporary SQLite database."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import create_app


def test_full_api_lifecycle(tmp_path: Path) -> None:
    app = create_app(db_path=tmp_path / "api_test.db", enable_poller=False)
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
