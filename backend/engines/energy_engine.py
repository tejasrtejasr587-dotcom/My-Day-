"""Deterministic Calorie Burn & Adaptive TDEE Engine with anti-double-counting guards."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from rapidfuzz import fuzz

from backend.schemas.models import EnergyBurnLog, UserProfile


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", text.lower())).strip()


def compute_bmr_kcal(weight_kg: float, height_cm: float, age: int, sex: str) -> float:
    """
    Mifflin-St Jeor Basal Metabolic Rate (kcal/day).
    - Male:   (10 * weight_kg) + (6.25 * height_cm) - (5 * age) + 5
    - Female: (10 * weight_kg) + (6.25 * height_cm) - (5 * age) - 161
    - Other:  midpoint constant (-78)
    """
    base = (10.0 * weight_kg) + (6.25 * height_cm) - (5.0 * age)
    norm_sex = sex.lower().strip()
    if norm_sex == "male":
        return round(base + 5.0, 1)
    if norm_sex == "female":
        return round(base - 161.0, 1)
    return round(base - 78.0, 1)


def compute_tef_kcal(
    intake_kcal: float,
    protein_g: float = 0.0,
    carbs_g: float = 0.0,
    fat_g: float = 0.0,
) -> float:
    """
    Thermic Effect of Food (TEF).

    Uses macro-specific coefficients when macro data is present
    (0.25*protein_kcal + 0.07*carbs_kcal + 0.02*fat_kcal), and falls back to
    0.10 * intake_kcal if only calorie totals are provided.
    """
    if intake_kcal <= 0:
        return 0.0
    macro_energy = (protein_g * 4.0) + (carbs_g * 4.0) + (fat_g * 9.0)
    if macro_energy > 0:
        tef = (0.25 * protein_g * 4.0) + (0.07 * carbs_g * 4.0) + (0.02 * fat_g * 9.0)
        # Scale gently if logged total_kcal differs slightly from 4/4/9 due to fiber/alcohol
        ratio = intake_kcal / macro_energy if macro_energy > 0 else 1.0
        if 0.85 <= ratio <= 1.15:
            tef *= ratio
        return round(max(0.0, tef), 1)
    return round(0.10 * intake_kcal, 1)


class MetCompendium:
    """2024 Adult Compendium of Physical Activities loader and deterministic Net MET lookup."""

    def __init__(self, met_db_path: Path) -> None:
        self.met_db_path = Path(met_db_path)
        self.entries: list[dict[str, Any]] = json.loads(
            self.met_db_path.read_text(encoding="utf-8")
        )
        self.by_id: dict[str, dict[str, Any]] = {e["id"]: e for e in self.entries}
        self._aliases: list[tuple[str, dict[str, Any]]] = []
        for entry in self.entries:
            for alias in [entry["name"], *entry.get("aliases", [])]:
                norm = _normalize(alias)
                if norm:
                    self._aliases.append((norm, entry))

    def match_activity(self, query: str) -> dict[str, Any]:
        """Match an activity description to a 2024 Compendium entry."""
        norm_q = _normalize(query)
        if not norm_q:
            return self.by_id.get("met_weight_lifting", self.entries[0])

        for alias, entry in self._aliases:
            if norm_q == alias:
                return entry

        best_entry: dict[str, Any] | None = None
        best_score = 0.0
        for alias, entry in self._aliases:
            score = 0.6 * fuzz.WRatio(norm_q, alias) + 0.4 * fuzz.token_set_ratio(norm_q, alias)
            if score > best_score:
                best_score = score
                best_entry = entry

        if best_entry is not None and best_score >= 62.0:
            return best_entry

        # Safe moderate exercise fallback if unknown sport/activity
        return {
            "id": "met_general_workout",
            "name": query.strip().title(),
            "category": "general",
            "met": 5.0,
            "is_exercise": True,
            "is_ambulatory": False,
            "estimated_cadence_spm": 0,
        }


@dataclass
class WorkoutBurnSummary:
    eat_workout_kcal: float
    ambulatory_workout_steps: int
    total_exercise_hours: float


def compute_net_eat_kcal(
    workouts: list[dict[str, Any]],
    weight_kg: float,
    compendium: MetCompendium | None = None,
) -> WorkoutBurnSummary:
    """
    Compute Net Exercise Activity Thermogenesis (EAT) above resting 1.0 MET:
        net_kcal = max(0.0, MET - 1.0) * weight_kg * duration_hours

    Anti-double-counting guards:
    1. Only `is_exercise=True` events contribute to `eat_workout_kcal` (desk/study 1.3 MET excluded).
    2. Tracks estimated steps for `is_ambulatory=True` workouts so NEAT step calculation
       subtracts overlapping workout steps before computing walking NEAT.
    """
    total_eat = 0.0
    total_workout_steps = 0
    total_hours = 0.0

    for w in workouts:
        duration_min = float(w.get("duration_min") or (float(w.get("duration_sec", 0)) / 60.0))
        if duration_min <= 0:
            continue

        entry: dict[str, Any] | None = None
        if w.get("met_id") and compendium and w["met_id"] in compendium.by_id:
            entry = compendium.by_id[w["met_id"]]
        elif w.get("met") is not None:
            entry = {
                "met": float(w["met"]),
                "is_exercise": bool(w.get("is_exercise", True)),
                "is_ambulatory": bool(w.get("is_ambulatory", False)),
                "estimated_cadence_spm": int(w.get("estimated_cadence_spm", 0)),
            }
        elif compendium is not None:
            entry = compendium.match_activity(str(w.get("label") or w.get("activity_name") or ""))
        else:
            entry = {"met": 5.0, "is_exercise": True, "is_ambulatory": False, "estimated_cadence_spm": 0}

        if not entry.get("is_exercise", True):
            continue

        met = float(entry["met"])
        hours = duration_min / 60.0
        net_kcal = max(0.0, met - 1.0) * weight_kg * hours
        total_eat += net_kcal
        total_hours += hours

        if entry.get("is_ambulatory", False):
            explicit_steps = w.get("recorded_steps")
            if explicit_steps is not None:
                total_workout_steps += int(max(0, int(explicit_steps)))
            else:
                cadence = int(entry.get("estimated_cadence_spm", 0))
                total_workout_steps += int(round(duration_min * cadence))

    return WorkoutBurnSummary(
        eat_workout_kcal=round(total_eat, 1),
        ambulatory_workout_steps=total_workout_steps,
        total_exercise_hours=round(total_hours, 2),
    )


def compute_neat_kcal(
    steps_count: int,
    height_cm: float,
    weight_kg: float,
    bmr_kcal: float,
    workout_steps_overlap: int = 0,
    waking_hours_non_workout: float = 15.0,
) -> tuple[float, float, int]:
    """
    Compute non-overlapping NEAT in two disjoint components:
    1. Walking NEAT from `non_exercise_steps = max(0, steps_count - workout_steps_overlap)`
       using height-derived stride (`height_cm * 0.00415`) and ~0.55 kcal * weight_kg * km.
    2. Minimal posture/fidgeting baseline (`0.10 * BMR` scaled by non-sleep, non-workout hours / 16).

    Returns `(neat_steps_kcal, neat_baseline_kcal, non_exercise_steps)`.
    """
    non_ex_steps = max(0, int(steps_count) - max(0, int(workout_steps_overlap)))
    stride_m = height_cm * 0.00415
    distance_km = (non_ex_steps * stride_m) / 1000.0
    walking_kcal = 0.55 * weight_kg * distance_km

    waking_scale = min(1.0, max(0.25, waking_hours_non_workout / 16.0))
    baseline_kcal = 0.10 * bmr_kcal * waking_scale

    return round(walking_kcal, 1), round(baseline_kcal, 1), non_ex_steps


def update_ewma_series(
    sorted_daily_weights: list[tuple[str, float]],
    alpha: float = 0.15,
) -> list[tuple[str, float, float]]:
    """
    Compute chronological EWMA weight series (`alpha = 0.15`) to filter water/glycogen swings.
    Returns list of `(date, raw_weight_kg, ewma_trend_weight_kg)`.
    """
    if not sorted_daily_weights:
        return []
    ordered = sorted(sorted_daily_weights, key=lambda x: x[0])
    result: list[tuple[str, float, float]] = []
    ewma = float(ordered[0][1])
    for idx, (day_str, raw_kg) in enumerate(ordered):
        raw_val = float(raw_kg)
        if idx == 0:
            ewma = raw_val
        else:
            # Dampen single-day scale measurement artifacts (> 2.5% overnight jump)
            pct_jump = abs(raw_val - ewma) / max(ewma, 1.0)
            effective_alpha = alpha * 0.35 if pct_jump > 0.025 else alpha
            ewma = (effective_alpha * raw_val) + ((1.0 - effective_alpha) * ewma)
        result.append((day_str, round(raw_val, 2), round(ewma, 2)))
    return result


@dataclass
class AdaptiveTdeeResult:
    adaptive_tdee_kcal: float | None
    blended_tdee_kcal: float
    is_calibrated: bool
    valid_days: int
    uncertainty_pct: float
    outlier_rejected: bool = False


def compute_adaptive_tdee(
    completed_days_intake: list[tuple[str, float]],
    weight_series: list[tuple[str, float, float]],
    formula_tdee_kcal: float,
    bmr_kcal: float,
    today_local_str: str,
) -> AdaptiveTdeeResult:
    """
    Self-calibrating Adaptive TDEE estimator.

    Guards:
    - Strictly uses completed past local days (`date < today_local_str`).
    - Filters valid intake days (`kcal >= max(800, 0.5 * BMR)`) to prevent zero/skipped logs
      from artificially dragging down average intake.
    - Requires >= 14 calendar-day span, >= 10 valid intake days, and >= 7 weight entries.
    - Rejects windows where trend weight swing exceeds 1.5% body weight per week.
    - Blends smoothly from formula TDEE to adaptive TDEE over valid_days 14..42, clamped
      within ±25% of formula TDEE.
    """
    past_valid_intake = [
        (d, kcal)
        for d, kcal in sorted(completed_days_intake, key=lambda x: x[0])
        if d < today_local_str and kcal >= max(800.0, 0.5 * bmr_kcal)
    ]
    past_weights = [
        (d, raw_w, ewma_w)
        for d, raw_w, ewma_w in sorted(weight_series, key=lambda x: x[0])
        if d < today_local_str
    ]

    valid_days_count = len(past_valid_intake)
    if valid_days_count < 14 or len(past_weights) < 7:
        return AdaptiveTdeeResult(
            adaptive_tdee_kcal=None,
            blended_tdee_kcal=round(formula_tdee_kcal, 1),
            is_calibrated=False,
            valid_days=valid_days_count,
            uncertainty_pct=12.5,
        )

    # Use up to the most recent 28 valid days window
    window_intake = past_valid_intake[-28:]
    w_start_date = date.fromisoformat(window_intake[0][0])
    w_end_date = date.fromisoformat(window_intake[-1][0])
    span_days = (w_end_date - w_start_date).days + 1
    if span_days < 14:
        return AdaptiveTdeeResult(
            adaptive_tdee_kcal=None,
            blended_tdee_kcal=round(formula_tdee_kcal, 1),
            is_calibrated=False,
            valid_days=valid_days_count,
            uncertainty_pct=12.5,
        )

    # Find nearest EWMA weight at window start and end
    start_w = min(past_weights, key=lambda row: abs((date.fromisoformat(row[0]) - w_start_date).days))
    end_w = min(past_weights, key=lambda row: abs((date.fromisoformat(row[0]) - w_end_date).days))

    weight_span_days = max(1, (date.fromisoformat(end_w[0]) - date.fromisoformat(start_w[0])).days)
    if weight_span_days < 10:
        return AdaptiveTdeeResult(
            adaptive_tdee_kcal=None,
            blended_tdee_kcal=round(formula_tdee_kcal, 1),
            is_calibrated=False,
            valid_days=valid_days_count,
            uncertainty_pct=12.5,
        )

    delta_kg = end_w[2] - start_w[2]
    weekly_change_pct = abs(delta_kg) / max(start_w[2], 1.0) * (7.0 / weight_span_days) * 100.0
    if weekly_change_pct > 1.5:
        return AdaptiveTdeeResult(
            adaptive_tdee_kcal=None,
            blended_tdee_kcal=round(formula_tdee_kcal, 1),
            is_calibrated=False,
            valid_days=valid_days_count,
            uncertainty_pct=12.5,
            outlier_rejected=True,
        )

    avg_intake = sum(k for _, k in window_intake) / len(window_intake)
    raw_adaptive = avg_intake - ((delta_kg * 7700.0) / weight_span_days)

    # Sanity bound within ±25% of physiological formula estimate
    lower_bound = formula_tdee_kcal * 0.75
    upper_bound = formula_tdee_kcal * 1.25
    clamped_adaptive = min(upper_bound, max(lower_bound, raw_adaptive))

    # Smooth blend weight: starts at 0.35 on day 14 and grows to 0.85 by day 42
    blend_weight = min(0.85, 0.35 + max(0, valid_days_count - 14) / 28.0 * 0.50)
    blended = (1.0 - blend_weight) * formula_tdee_kcal + blend_weight * clamped_adaptive

    return AdaptiveTdeeResult(
        adaptive_tdee_kcal=round(clamped_adaptive, 1),
        blended_tdee_kcal=round(blended, 1),
        is_calibrated=True,
        valid_days=valid_days_count,
        uncertainty_pct=5.0,
        outlier_rejected=False,
    )


def resolve_daily_energy_burn(
    date_str: str,
    profile: UserProfile,
    weight_for_day_kg: float,
    intake_kcal: float,
    protein_g: float,
    carbs_g: float,
    fat_g: float,
    workouts: list[dict[str, Any]],
    steps_count: int = 0,
    sleep_hours: float = 7.5,
    wearable_total_kcal: float | None = None,
    wearable_active_kcal: float | None = None,
    wearable_coverage_hours: float | None = None,
    compendium: MetCompendium | None = None,
    adaptive_result: AdaptiveTdeeResult | None = None,
) -> EnergyBurnLog:
    """
    Compute complete daily energy expenditure with wearable priority & anti-double-counting.
    """
    bmr = compute_bmr_kcal(weight_for_day_kg, profile.height_cm, profile.age, profile.sex)
    tef = compute_tef_kcal(intake_kcal, protein_g, carbs_g, fat_g)
    workout_summary = compute_net_eat_kcal(workouts, weight_for_day_kg, compendium=compendium)

    waking_non_workout = max(4.0, 24.0 - sleep_hours - workout_summary.total_exercise_hours)
    neat_steps, neat_baseline, non_ex_steps = compute_neat_kcal(
        steps_count=steps_count,
        height_cm=profile.height_cm,
        weight_kg=weight_for_day_kg,
        bmr_kcal=bmr,
        workout_steps_overlap=workout_summary.ambulatory_workout_steps,
        waking_hours_non_workout=waking_non_workout,
    )

    formula_total = round(bmr + neat_steps + neat_baseline + workout_summary.eat_workout_kcal + tef, 1)
    coverage = wearable_coverage_hours if wearable_coverage_hours is not None else 24.0

    # Wearable priority rules (no double counting BMR or steps!)
    if wearable_total_kcal is not None and wearable_total_kcal > 0 and coverage >= 20.0:
        total_burn = round(wearable_total_kcal, 1)
        source_method = "health_connect_total"
        override_val = round(wearable_total_kcal, 1)
    elif wearable_active_kcal is not None and wearable_active_kcal >= 0:
        # Health Connect ActiveCaloriesBurnedRecord replaces NEAT + EAT while preserving BMR + TEF
        total_burn = round(bmr + wearable_active_kcal + tef, 1)
        source_method = "health_connect_active"
        override_val = None
    else:
        total_burn = formula_total
        source_method = "factorial_met"
        override_val = None

    adaptive_val = adaptive_result.adaptive_tdee_kcal if adaptive_result else None
    is_calibrated = bool(adaptive_result.is_calibrated) if adaptive_result else False
    valid_days = adaptive_result.valid_days if adaptive_result else 0
    uncertainty = adaptive_result.uncertainty_pct if adaptive_result else 12.5
    blended = adaptive_result.blended_tdee_kcal if (adaptive_result and is_calibrated) else total_burn

    now_utc = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return EnergyBurnLog(
        date=date_str,
        bmr_kcal=bmr,
        neat_steps_kcal=neat_steps,
        neat_baseline_kcal=neat_baseline,
        eat_workout_kcal=workout_summary.eat_workout_kcal,
        tef_kcal=tef,
        wearable_override_kcal=override_val,
        wearable_active_kcal=round(wearable_active_kcal, 1) if wearable_active_kcal is not None else None,
        wearable_coverage_hours=wearable_coverage_hours,
        total_estimated_burn_kcal=total_burn,
        adaptive_tdee_kcal=adaptive_val,
        blended_tdee_kcal=round(blended, 1),
        uncertainty_pct=uncertainty,
        is_calibrated=is_calibrated,
        valid_calibration_days=valid_days,
        steps_count=steps_count,
        non_exercise_steps=non_ex_steps,
        source_method=source_method,
        updated_at=now_utc,
    )
