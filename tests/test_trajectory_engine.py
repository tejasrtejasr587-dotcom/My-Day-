"""Unit tests for rolling correlations and dynamic 30/90-day trajectory simulation."""

from __future__ import annotations

from datetime import date, timedelta

from backend.engines.trajectory_engine import (
    DailyBehaviorRow,
    compute_rolling_correlations,
    project_trajectory,
)
from backend.schemas.models import SimulatorRequest, UserProfile


def test_correlations_handle_zero_variance_without_nan() -> None:
    rows = [
        DailyBehaviorRow(
            date=(date(2026, 11, 1) + timedelta(days=i)).isoformat(),
            post_11pm_screen_min=20.0,  # constant -> std == 0
            next_day_wake_drift_min=5.0,
            intake_kcal=2000.0,
            burn_kcal=2400.0,
            protein_g=130.0,
            afternoon_deep_work_min=150.0,
            total_deep_work_min=280.0,
            total_distraction_min=30.0,
            workout_minutes=45.0,
            routine_adherence_pct=85.0,
        )
        for i in range(14)
    ]
    res = compute_rolling_correlations(rows, window_days=14, computed_on_date="2026-11-15")
    assert len(res.insights) == 4
    for ins in res.insights:
        assert ins.pearson_r is None
        assert ins.strength_label == "Insufficient Data"


def test_correlations_detect_positive_wake_drift_signal() -> None:
    rows = []
    for i in range(14):
        late = 10.0 + (i * 6.0)
        drift = -5.0 + (i * 4.0)
        rows.append(
            DailyBehaviorRow(
                date=(date(2026, 11, 1) + timedelta(days=i)).isoformat(),
                post_11pm_screen_min=late,
                next_day_wake_drift_min=drift,
                intake_kcal=1950.0 + (i * 15),
                burn_kcal=2450.0,
                protein_g=110.0 + (i * 3),
                afternoon_deep_work_min=110.0 + (i * 6),
                total_deep_work_min=240.0 + (i * 5),
                total_distraction_min=50.0 - i,
                workout_minutes=45.0 if i % 2 == 0 else 0.0,
                routine_adherence_pct=70.0 + i,
            )
        )
    res = compute_rolling_correlations(rows, window_days=14, computed_on_date="2026-11-15")
    wake_insight = next(x for x in res.insights if x.id == "late_screen_vs_wake_drift")
    assert wake_insight.pearson_r is not None and wake_insight.pearson_r > 0.95
    assert wake_insight.strength_label == "Consistent"


def test_trajectory_simulator_what_if_coupling() -> None:
    profile = UserProfile(age=22, sex="male", height_cm=175.0, weight_kg=74.0)
    base_res = project_trajectory(
        start_date=date(2026, 12, 6),
        profile=profile,
        starting_weight_kg=74.0,
        baseline_intake_kcal=2350.0,
        baseline_burn_kcal=2400.0,
        baseline_deep_work_hrs=4.0,
        baseline_workouts_week=3.0,
        uncertainty_pct=10.0,
        req=SimulatorRequest(horizon_days=90),
    )
    what_if_res = project_trajectory(
        start_date=date(2026, 12, 6),
        profile=profile,
        starting_weight_kg=74.0,
        baseline_intake_kcal=2350.0,
        baseline_burn_kcal=2400.0,
        baseline_deep_work_hrs=4.0,
        baseline_workouts_week=3.0,
        uncertainty_pct=10.0,
        req=SimulatorRequest(
            horizon_days=90,
            delta_kcal_day=-350.0,
            delta_workouts_week=2.0,
            delta_late_screen_min=-45.0,
        ),
    )
    assert len(what_if_res.points) == 90
    assert what_if_res.day90_weight_kg < base_res.day90_weight_kg
    assert what_if_res.projected_daily_deep_work_hrs > base_res.projected_daily_deep_work_hrs
    assert what_if_res.projected_tdee_day1_kcal != base_res.projected_tdee_day1_kcal
