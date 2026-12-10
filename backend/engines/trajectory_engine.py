"""Deterministic rolling correlation & 30/90-day trajectory simulator."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Literal

import pandas as pd

from backend.engines.energy_engine import compute_bmr_kcal, compute_tef_kcal
from backend.schemas.models import (
    CorrelationInsight,
    CorrelationsResponse,
    SimulatorRequest,
    SimulatorResponse,
    TrajectoryPoint,
    UserProfile,
)


@dataclass
class DailyBehaviorRow:
    date: str
    post_11pm_screen_min: float
    next_day_wake_drift_min: float | None
    intake_kcal: float
    burn_kcal: float
    protein_g: float
    afternoon_deep_work_min: float
    total_deep_work_min: float
    total_distraction_min: float
    workout_minutes: float
    routine_adherence_pct: float


def _safe_pearson_spearman(xs: list[float], ys: list[float]) -> tuple[float | None, float | None]:
    """Compute Pearson r and Spearman rho safely without NaN or zero-variance division errors."""
    if len(xs) < 7 or len(xs) != len(ys):
        return None, None
    sx = pd.Series(xs, dtype="float64")
    sy = pd.Series(ys, dtype="float64")
    if float(sx.std(ddof=1)) < 1e-9 or float(sy.std(ddof=1)) < 1e-9:
        return None, None
    pearson = float(sx.corr(sy, method="pearson"))
    spearman = float(sx.rank(method="average").corr(sy.rank(method="average"), method="pearson"))
    if math.isnan(pearson) or math.isnan(spearman):
        return None, None
    return round(pearson, 3), round(spearman, 3)


def _classify_strength(r: float | None, n: int) -> Literal["Insufficient Data", "Exploratory", "Moderate", "Consistent"]:
    if r is None or n < 7:
        return "Insufficient Data"
    abs_r = abs(r)
    if abs_r >= 0.50 and n >= 10:
        return "Consistent"
    if abs_r >= 0.25:
        return "Moderate"
    return "Exploratory"


def _direction(r: float | None) -> Literal["positive", "negative", "neutral"]:
    if r is None or abs(r) < 0.12:
        return "neutral"
    return "positive" if r > 0 else "negative"


def compute_rolling_correlations(
    rows: list[DailyBehaviorRow],
    window_days: int,
    computed_on_date: str,
) -> CorrelationsResponse:
    """
    Compute deterministic Pearson & Spearman correlations across behavioral + metabolic pairs.
    """
    recent = sorted(rows, key=lambda r: r.date)[-window_days:]
    insights: list[CorrelationInsight] = []

    # 1. Post-11 PM screen time vs Next-day wake drift
    pair1 = [(r.post_11pm_screen_min, r.next_day_wake_drift_min) for r in recent if r.next_day_wake_drift_min is not None]
    x1 = [p[0] for p in pair1]
    y1 = [float(p[1]) for p in pair1]
    r1, s1 = _safe_pearson_spearman(x1, y1)
    insights.append(
        CorrelationInsight(
            id="late_screen_vs_wake_drift",
            title="Post-11 PM Screen Time vs. Next-Day Wake Drift",
            x_label="Post-11 PM Screen (min)",
            y_label="Wake Drift Past Target (min)",
            pearson_r=r1,
            spearman_rho=s1,
            sample_size=len(pair1),
            strength_label=_classify_strength(r1, len(pair1)),
            direction=_direction(r1),
            interpretation=(
                f"Across {len(pair1)} nights, higher late-night screen exposure correlates "
                f"({'+' if (r1 or 0) > 0 else ''}{r1}) with later morning wake times."
                if r1 is not None
                else "Need >=7 paired nights with variance to quantify circadian wake drift."
            ),
        )
    )

    # 2. Protein intake vs Afternoon Deep Work
    pair2 = [(r.protein_g, r.afternoon_deep_work_min) for r in recent if r.intake_kcal >= 600]
    x2 = [p[0] for p in pair2]
    y2 = [p[1] for p in pair2]
    r2, s2 = _safe_pearson_spearman(x2, y2)
    insights.append(
        CorrelationInsight(
            id="protein_vs_afternoon_focus",
            title="Daily Protein Intake vs. Afternoon Deep Work",
            x_label="Daily Protein (g)",
            y_label="Afternoon Deep Work (min)",
            pearson_r=r2,
            spearman_rho=s2,
            sample_size=len(pair2),
            strength_label=_classify_strength(r2, len(pair2)),
            direction=_direction(r2),
            interpretation=(
                f"Across {len(pair2)} logged days, protein intake tracks afternoon focus (r={r2})."
                if r2 is not None
                else "Need >=7 valid nutrition days to evaluate macro-focus stability."
            ),
        )
    )

    # 3. Energy Deficit vs Afternoon Deep Work
    pair3 = [((r.burn_kcal - r.intake_kcal), r.afternoon_deep_work_min) for r in recent if r.intake_kcal >= 600]
    x3 = [p[0] for p in pair3]
    y3 = [p[1] for p in pair3]
    r3, s3 = _safe_pearson_spearman(x3, y3)
    insights.append(
        CorrelationInsight(
            id="energy_deficit_vs_focus",
            title="Calorie Deficit vs. Afternoon Deep Work",
            x_label="Calorie Deficit (kcal)",
            y_label="Afternoon Deep Work (min)",
            pearson_r=r3,
            spearman_rho=s3,
            sample_size=len(pair3),
            strength_label=_classify_strength(r3, len(pair3)),
            direction=_direction(r3),
            interpretation=(
                f"Evaluates whether aggressive calorie deficits trade off against afternoon cognitive endurance (r={r3})."
                if r3 is not None
                else "Need >=7 logged calorie days to estimate deficit fatigue effects."
            ),
        )
    )

    # 4. Workout Minutes vs Focus Ratio
    pair4 = []
    for r in recent:
        denom = r.total_deep_work_min + r.total_distraction_min
        if denom > 0:
            focus_ratio = (r.total_deep_work_min / denom) * 100.0
            pair4.append((r.workout_minutes, focus_ratio))
    x4 = [p[0] for p in pair4]
    y4 = [p[1] for p in pair4]
    r4, s4 = _safe_pearson_spearman(x4, y4)
    insights.append(
        CorrelationInsight(
            id="workout_vs_focus_ratio",
            title="Workout Volume vs. Daily Focus Ratio",
            x_label="Workout Duration (min)",
            y_label="Deep Work Ratio (%)",
            pearson_r=r4,
            spearman_rho=s4,
            sample_size=len(pair4),
            strength_label=_classify_strength(r4, len(pair4)),
            direction=_direction(r4),
            interpretation=(
                f"Across {len(pair4)} days, training days align with a {r4:+.2f} shift in Deep Work vs. Distraction ratio."
                if r4 is not None
                else "Need >=7 active days with workouts and screen telemetry to measure exercise-focus coupling."
            ),
        )
    )

    return CorrelationsResponse(
        window_days=window_days,
        computed_on_date=computed_on_date,
        insights=insights,
    )


def project_trajectory(
    start_date: date,
    profile: UserProfile,
    starting_weight_kg: float,
    baseline_intake_kcal: float,
    baseline_burn_kcal: float,
    baseline_deep_work_hrs: float,
    baseline_workouts_week: float,
    uncertainty_pct: float,
    req: SimulatorRequest,
) -> SimulatorResponse:
    """
    Day-by-day stepped 30/90-day weight & goal velocity simulator.

    Physiological safeguards:
    - Recomputes Mifflin-St Jeor BMR dynamically at each simulated `weight_t`.
    - Couples `delta_kcal_day` to TEF (`+0.10 * delta_kcal_day`).
    - Amortizes `delta_workouts_week` into daily Net MET burn `(MET - 1.0) * weight_t * hrs * (delta / 7)`.
    - Applies gentle adaptive thermogenesis damping (15% on deficits > 500 kcal/day) so 90-day
      curves do not unrealistically extrapolate linearly.
    - Couples `-delta_late_screen_min` to next-day deep work recovery (bounded prior: 0.35 min
      gained per 1 min of late-night screen trimmed) + direct `delta_deep_work_min`.
    """
    base_bmr = compute_bmr_kcal(starting_weight_kg, profile.height_cm, profile.age, profile.sex)
    # Non-BMR baseline activity + TEF at baseline
    base_non_bmr_burn = max(150.0, baseline_burn_kcal - base_bmr)

    proj_intake = max(1100.0, baseline_intake_kcal + req.delta_kcal_day)
    delta_tef = compute_tef_kcal(proj_intake) - compute_tef_kcal(baseline_intake_kcal)

    # Late-night phone cut & earlier bedtime recover morning alertness -> bounded deep work gain
    recovered_focus_hrs = ((-req.delta_late_screen_min * 0.35) + (-req.delta_bedtime_min * 0.25)) / 60.0
    proj_daily_deep_work = max(
        0.5,
        min(12.0, baseline_deep_work_hrs + recovered_focus_hrs + (req.delta_deep_work_min / 60.0)),
    )
    proj_weekly_workouts = max(0.0, min(10.0, baseline_workouts_week + req.delta_workouts_week))

    base_w = starting_weight_kg
    sim_w = starting_weight_kg
    cum_base_dw = 0.0
    cum_sim_dw = 0.0
    band_frac = uncertainty_pct / 100.0

    points: list[TrajectoryPoint] = []
    day1_proj_tdee = baseline_burn_kcal

    for day_idx in range(1, req.horizon_days + 1):
        cur_date = (start_date + timedelta(days=day_idx)).isoformat()

        # Baseline trajectory
        bmr_base_t = compute_bmr_kcal(base_w, profile.height_cm, profile.age, profile.sex)
        tdee_base_t = bmr_base_t + base_non_bmr_burn
        base_balance = baseline_intake_kcal - tdee_base_t
        if base_balance < -500.0:
            base_balance *= 0.88
        base_w = max(40.0, base_w + (base_balance / 7700.0))

        # What-If trajectory
        bmr_sim_t = compute_bmr_kcal(sim_w, profile.height_cm, profile.age, profile.sex)
        daily_extra_eat = (
            max(0.0, req.workout_met - 1.0)
            * sim_w
            * (req.workout_duration_min / 60.0)
            * (req.delta_workouts_week / 7.0)
        )
        tdee_sim_t = max(
            bmr_sim_t + 100.0,
            bmr_sim_t + base_non_bmr_burn + delta_tef + daily_extra_eat,
        )
        if day_idx == 1:
            day1_proj_tdee = tdee_sim_t

        sim_balance = proj_intake - tdee_sim_t
        if sim_balance < -500.0:
            sim_balance *= 0.85  # adaptive thermogenesis damping on sustained steep deficits
        sim_w = max(40.0, sim_w + (sim_balance / 7700.0))

        cum_change = sim_w - starting_weight_kg
        margin = abs(cum_change) * band_frac + (0.015 * math.sqrt(day_idx))

        cum_base_dw += baseline_deep_work_hrs
        cum_sim_dw += proj_daily_deep_work

        points.append(
            TrajectoryPoint(
                day_index=day_idx,
                date=cur_date,
                baseline_weight_kg=round(base_w, 2),
                projected_weight_kg=round(sim_w, 2),
                projected_weight_low_kg=round(sim_w - margin, 2),
                projected_weight_high_kg=round(sim_w + margin, 2),
                projected_tdee_kcal=round(tdee_sim_t, 1),
                cumulative_deep_work_hrs=round(cum_sim_dw, 1),
                baseline_deep_work_hrs=round(cum_base_dw, 1),
            )
        )

    p30 = points[min(29, len(points) - 1)]
    p90 = points[min(89, len(points) - 1)]
    d90_delta = round(p90.projected_weight_kg - starting_weight_kg, 2)
    cum_dw_90 = p90.cumulative_deep_work_hrs
    dw_gain = round(cum_dw_90 - p90.baseline_deep_work_hrs, 1)

    future_note = (
        f"Note from 90-Day Future You: Holding {int(round(proj_intake))} kcal/day and "
        f"{proj_weekly_workouts:.1f} workouts/week places trend weight near {p90.projected_weight_kg:.1f} kg "
        f"({d90_delta:+.2f} kg from {starting_weight_kg:.1f} kg, ±{uncertainty_pct:.0f}% band). "
        f"Protecting {proj_daily_deep_work:.1f}h/day of focus compounds to {cum_dw_90:.0f} total deep-work hours "
        f"({dw_gain:+.1f}h vs. current baseline)."
    )

    return SimulatorResponse(
        horizon_days=req.horizon_days,
        starting_weight_kg=round(starting_weight_kg, 2),
        baseline_intake_kcal=round(baseline_intake_kcal, 1),
        baseline_tdee_kcal=round(baseline_burn_kcal, 1),
        projected_intake_kcal=round(proj_intake, 1),
        projected_tdee_day1_kcal=round(day1_proj_tdee, 1),
        day30_weight_kg=p30.projected_weight_kg,
        day90_weight_kg=p90.projected_weight_kg,
        day30_delta_kg=round(p30.projected_weight_kg - starting_weight_kg, 2),
        day90_delta_kg=d90_delta,
        projected_daily_deep_work_hrs=round(proj_daily_deep_work, 2),
        projected_weekly_workouts=round(proj_weekly_workouts, 1),
        uncertainty_pct=uncertainty_pct,
        future_note=future_note,
        points=points,
    )
