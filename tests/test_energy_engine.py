"""Unit tests for BMR, Net METs, double-counting guards, wearable priority, and Adaptive TDEE."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from backend.config import settings
from backend.engines.energy_engine import (
    MetCompendium,
    compute_adaptive_tdee,
    compute_bmr_kcal,
    compute_neat_kcal,
    compute_net_eat_kcal,
    compute_tef_kcal,
    resolve_daily_energy_burn,
    update_ewma_series,
)
from backend.schemas.models import UserProfile


@pytest.fixture(scope="module")
def compendium() -> MetCompendium:
    return MetCompendium(settings.met_path)


def test_bmr_mifflin_st_jeor() -> None:
    # Male: (10*75) + (6.25*175) - (5*25) + 5 = 750 + 1093.75 - 125 + 5 = 1723.8
    assert compute_bmr_kcal(75.0, 175.0, 25, "male") == 1723.8
    # Female: (10*60) + (6.25*165) - (5*25) - 161 = 600 + 1031.25 - 125 - 161 = 1345.3 (or 1345.25 -> 1345.2/1345.3)
    assert compute_bmr_kcal(60.0, 165.0, 25, "female") == pytest.approx(1345.25, abs=0.1)


def test_net_eat_subtracts_resting_met_and_ignores_passive_sitting(compendium: MetCompendium) -> None:
    # 45 min weight lifting (MET 6.0) at 74 kg -> (6.0 - 1.0) * 74 * 0.75 = 277.5 kcal
    # Plus 120 min passive sitting/studying (MET 1.3, is_exercise=False) MUST add 0 EAT!
    summary = compute_net_eat_kcal(
        workouts=[
            {"met_id": "met_weight_lifting", "duration_min": 45},
            {"met_id": "met_sitting_studying", "duration_min": 120},
        ],
        weight_kg=74.0,
        compendium=compendium,
    )
    assert summary.eat_workout_kcal == 277.5
    # Weight lifting is non-ambulatory -> 0 overlapping steps
    assert summary.ambulatory_workout_steps == 0


def test_double_counting_guard_subtracts_running_steps_from_neat(compendium: MetCompendium) -> None:
    # 30 min run (MET 8.3, cadence 162 spm -> 4860 steps)
    summary = compute_net_eat_kcal(
        workouts=[{"met_id": "met_running_6mph", "duration_min": 30}],
        weight_kg=74.0,
        compendium=compendium,
    )
    assert summary.eat_workout_kcal == pytest.approx((8.3 - 1.0) * 74.0 * 0.5, abs=0.2)
    assert summary.ambulatory_workout_steps == 4860

    # User recorded 8,000 total steps today; walking NEAT must only credit 8000 - 4860 = 3140 non-exercise steps
    neat_walk, neat_base, non_ex_steps = compute_neat_kcal(
        steps_count=8000,
        height_cm=175.0,
        weight_kg=74.0,
        bmr_kcal=1720.0,
        workout_steps_overlap=summary.ambulatory_workout_steps,
    )
    assert non_ex_steps == 3140
    # Naive 8000-step walking burn would be much higher; verify strict reduction
    naive_walk, _, _ = compute_neat_kcal(8000, 175.0, 74.0, 1720.0, workout_steps_overlap=0)
    assert neat_walk < naive_walk * 0.5
    assert neat_base > 0


def test_wearable_priority_avoids_bmr_double_counting(compendium: MetCompendium) -> None:
    profile = UserProfile(age=22, sex="male", height_cm=175.0, weight_kg=74.0)

    # Case A: Full-day TotalCaloriesBurnedRecord (coverage >= 20h) overrides total burn cleanly
    res_total = resolve_daily_energy_burn(
        date_str="2026-12-05",
        profile=profile,
        weight_for_day_kg=74.0,
        intake_kcal=2000.0,
        protein_g=140.0,
        carbs_g=210.0,
        fat_g=60.0,
        workouts=[{"met_id": "met_weight_lifting", "duration_min": 45}],
        steps_count=9000,
        wearable_total_kcal=2480.0,
        wearable_coverage_hours=23.5,
        compendium=compendium,
    )
    assert res_total.source_method == "health_connect_total"
    assert res_total.total_estimated_burn_kcal == 2480.0

    # Case B: ActiveCaloriesBurnedRecord replaces NEAT + EAT, adding BMR + TEF once
    res_active = resolve_daily_energy_burn(
        date_str="2026-12-05",
        profile=profile,
        weight_for_day_kg=74.0,
        intake_kcal=2000.0,
        protein_g=140.0,
        carbs_g=210.0,
        fat_g=60.0,
        workouts=[],
        steps_count=9000,
        wearable_active_kcal=520.0,
        compendium=compendium,
    )
    assert res_active.source_method == "health_connect_active"
    expected_tef = compute_tef_kcal(2000.0, 140.0, 210.0, 60.0)
    assert res_active.total_estimated_burn_kcal == pytest.approx(res_active.bmr_kcal + 520.0 + expected_tef, abs=0.2)


def test_ewma_and_adaptive_tdee_calibration_and_guards() -> None:
    start = date(2026, 11, 1)
    weights_raw = [( (start + timedelta(days=i)).isoformat(), 75.0 - i * 0.07 ) for i in range(16)]
    ewma_series = update_ewma_series(weights_raw, alpha=0.15)
    assert len(ewma_series) == 16
    assert ewma_series[-1][2] < ewma_series[0][2]

    # 16 completed days at 2000 kcal/day + an incomplete 0 kcal "today" day that must be ignored
    today_str = (start + timedelta(days=16)).isoformat()
    intakes = [((start + timedelta(days=i)).isoformat(), 2000.0) for i in range(16)]
    intakes.append((today_str, 0.0))

    res = compute_adaptive_tdee(
        completed_days_intake=intakes,
        weight_series=ewma_series,
        formula_tdee_kcal=2450.0,
        bmr_kcal=1720.0,
        today_local_str=today_str,
    )
    assert res.is_calibrated is True
    assert res.adaptive_tdee_kcal is not None
    assert 2200.0 <= res.adaptive_tdee_kcal <= 2700.0
    assert res.uncertainty_pct == 5.0

    # Outlier guard: massive unrealistic >1.5%/week drop must reject calibration
    extreme_weights = [((start + timedelta(days=i)).isoformat(), 75.0 - i * 0.45) for i in range(16)]
    extreme_ewma = update_ewma_series(extreme_weights, alpha=0.15)
    rejected = compute_adaptive_tdee(
        completed_days_intake=intakes,
        weight_series=extreme_ewma,
        formula_tdee_kcal=2450.0,
        bmr_kcal=1720.0,
        today_local_str=today_str,
    )
    assert rejected.outlier_rejected is True
    assert rejected.is_calibrated is False
