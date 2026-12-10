"""Repository and domain orchestration over SQLite WAL database."""

from __future__ import annotations

import hashlib
import json
from datetime import date, datetime, time, timedelta, timezone
from typing import Any

from backend.db.database import DatabaseManager
from backend.engines.energy_engine import (
    AdaptiveTdeeResult,
    MetCompendium,
    compute_adaptive_tdee,
    compute_bmr_kcal,
    resolve_daily_energy_burn,
    update_ewma_series,
)
from backend.engines.nutrition_matcher import NutritionDatabase, sum_items_macros
from backend.engines.quick_log_parser import QuickLogParseResult, parse_quick_log
from backend.engines.time_utils import (
    clip_interval_to_bounds,
    compute_daylight_window,
    format_utc_iso,
    get_zone,
    local_day_bounds_utc,
    local_hhmm_to_utc,
    merge_intervals,
    parse_utc_iso,
    subtract_intervals,
    total_merged_seconds,
    utc_to_local_date,
)
from backend.engines.trajectory_engine import DailyBehaviorRow
from backend.schemas.models import (
    CategoryType,
    DaylightHud,
    EnergyBurnLog,
    Goal,
    GoalCreate,
    LifeEvent,
    LifeEventCreate,
    LifeEventUpdate,
    MealType,
    MobileIngestRequest,
    MobileIngestResponse,
    NutritionLog,
    NutritionLogUpdate,
    ParsedFoodItem,
    QuickLogResponse,
    UserProfile,
    UserProfileUpdate,
    WeightLog,
)


def make_dedup_key(*parts: str) -> str:
    raw = "|".join(parts)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def _classify_mobile_app(package_name: str, app_label: str) -> tuple[CategoryType, int]:
    low = f"{package_name} {app_label}".lower()
    if any(k in low for k in ("youtube", "instagram", "reddit", "twitter", "x.", "tiktok", "reels", "netflix", "game", "whatsapp", "snapchat")):
        return "distraction", -1
    if any(k in low for k in ("kindle", "notion", "anki", "coursera", "udemy", "docs", "pdf", "obsidian", "github")):
        return "deep_work", 2
    if any(k in low for k in ("classroom", "teams", "canvas", "moodle", "zoom")):
        return "college", 1
    return "routine", 0


class ChronosRepository:
    """Thread-safe repository coordinating DB queries and deterministic engines."""

    def __init__(
        self,
        db: DatabaseManager,
        food_db: NutritionDatabase,
        met_compendium: MetCompendium,
    ) -> None:
        self.db = db
        self.food_db = food_db
        self.met = met_compendium

    # ---------- Profile ----------

    def get_profile(self) -> UserProfile:
        with self.db.connection(readonly=True) as conn:
            row = conn.execute("SELECT * FROM user_profile WHERE id = 1").fetchone()
            if row is None:
                raise RuntimeError("Default user profile missing; call init_schema first.")
            return UserProfile(**dict(row))

    def update_profile(self, patch: UserProfileUpdate) -> UserProfile:
        current = self.get_profile()
        updates = patch.model_dump(exclude_unset=True)
        merged = current.model_copy(update=updates)
        if merged.target_protein_g is None:
            merged.target_protein_g = round(merged.weight_kg * 1.8, 1)
        now_utc = format_utc_iso(datetime.now(timezone.utc))

        with self.db.connection() as conn:
            conn.execute(
                """
                UPDATE user_profile SET
                    age = ?, sex = ?, height_cm = ?, weight_kg = ?, timezone = ?,
                    target_wake_time = ?, target_sleep_time = ?, goal_type = ?,
                    target_daily_deep_work_hrs = ?, target_protein_g = ?, updated_at = ?
                WHERE id = 1
                """,
                (
                    merged.age,
                    merged.sex,
                    merged.height_cm,
                    merged.weight_kg,
                    merged.timezone,
                    merged.target_wake_time,
                    merged.target_sleep_time,
                    merged.goal_type,
                    merged.target_daily_deep_work_hrs,
                    merged.target_protein_g,
                    now_utc,
                ),
            )
        today_local = datetime.now(get_zone(merged.timezone)).date()
        self.recompute_energy_for_date(today_local)
        return self.get_profile()

    # ---------- Life Events ----------

    def create_life_event(self, ev: LifeEventCreate, ignore_duplicate: bool = True) -> tuple[LifeEvent | None, bool]:
        start_dt = parse_utc_iso(ev.start_time)
        end_dt = parse_utc_iso(ev.end_time)
        if end_dt < start_dt:
            end_dt = start_dt
        duration_sec = max(0, int((end_dt - start_dt).total_seconds()))
        start_iso = format_utc_iso(start_dt)
        end_iso = format_utc_iso(end_dt)
        meta_json = json.dumps(ev.metadata or {})
        idem_key = ev.idempotency_key or ev.dedup_key

        with self.db.connection() as conn:
            if idem_key and ignore_duplicate:
                cur = conn.execute(
                    """
                    INSERT OR IGNORE INTO life_events
                    (dedup_key, idempotency_key, start_time, end_time, duration_sec, source, category, label, cognitive_load, metadata_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        idem_key,
                        idem_key,
                        start_iso,
                        end_iso,
                        duration_sec,
                        ev.source,
                        ev.category,
                        ev.label,
                        ev.cognitive_load,
                        meta_json,
                    ),
                )
                if cur.rowcount == 0:
                    return None, True
                row_id = cur.lastrowid
            else:
                cur = conn.execute(
                    """
                    INSERT INTO life_events
                    (dedup_key, idempotency_key, start_time, end_time, duration_sec, source, category, label, cognitive_load, metadata_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(dedup_key) DO UPDATE SET
                        idempotency_key = excluded.idempotency_key,
                        end_time = excluded.end_time,
                        duration_sec = excluded.duration_sec,
                        category = excluded.category,
                        label = excluded.label,
                        cognitive_load = excluded.cognitive_load,
                        metadata_json = excluded.metadata_json
                    """,
                    (
                        idem_key,
                        idem_key,
                        start_iso,
                        end_iso,
                        duration_sec,
                        ev.source,
                        ev.category,
                        ev.label,
                        ev.cognitive_load,
                        meta_json,
                    ),
                )
                row_id = cur.lastrowid
                if not row_id and idem_key:
                    existing = conn.execute(
                        "SELECT id FROM life_events WHERE dedup_key = ? OR idempotency_key = ?",
                        (idem_key, idem_key),
                    ).fetchone()
                    row_id = int(existing["id"]) if existing else 0

        created = LifeEvent(
            id=int(row_id),
            dedup_key=idem_key,
            idempotency_key=idem_key,
            start_time=start_iso,
            end_time=end_iso,
            duration_sec=duration_sec,
            source=ev.source,
            category=ev.category,
            label=ev.label,
            cognitive_load=ev.cognitive_load,
            metadata=ev.metadata or {},
        )
        return created, False

    def update_life_event(
        self,
        event_id: int,
        patch: LifeEventUpdate | None = None,
        *,
        category: CategoryType | None = None,
        label: str | None = None,
        cognitive_load: int | None = None,
    ) -> LifeEvent | None:
        """Re-tag, rename, or update cognitive load of a timeline block, then refresh burn."""
        profile = self.get_profile()
        with self.db.connection(readonly=True) as conn:
            row = conn.execute("SELECT * FROM life_events WHERE id = ?", (event_id,)).fetchone()
        if row is None:
            return None

        eff_cat = patch.category if (patch and patch.category is not None) else category
        eff_label = patch.label if (patch and patch.label is not None) else label
        eff_load = patch.cognitive_load if (patch and patch.cognitive_load is not None) else cognitive_load

        new_cat = eff_cat or row["category"]
        new_label = eff_label if eff_label is not None else row["label"]
        new_load = eff_load if eff_load is not None else int(row["cognitive_load"])

        with self.db.connection() as conn:
            conn.execute(
                "UPDATE life_events SET category = ?, label = ?, cognitive_load = ? WHERE id = ?",
                (new_cat, new_label, new_load, event_id),
            )
            updated = conn.execute("SELECT * FROM life_events WHERE id = ?", (event_id,)).fetchone()

        affected_day = utc_to_local_date(row["start_time"], profile.timezone)
        self.recompute_energy_for_date(affected_day)

        return LifeEvent(
            id=int(updated["id"]),
            dedup_key=updated["dedup_key"],
            idempotency_key=updated["idempotency_key"] or updated["dedup_key"],
            start_time=updated["start_time"],
            end_time=updated["end_time"],
            duration_sec=int(updated["duration_sec"]),
            source=updated["source"],
            category=updated["category"],
            label=updated["label"],
            cognitive_load=int(updated["cognitive_load"]),
            metadata=json.loads(updated["metadata_json"] or "{}"),
        )

    def delete_life_event(self, event_id: int) -> bool:
        profile = self.get_profile()
        with self.db.connection(readonly=True) as conn:
            row = conn.execute("SELECT start_time FROM life_events WHERE id = ?", (event_id,)).fetchone()
        if row is None:
            return False
        affected_day = utc_to_local_date(row["start_time"], profile.timezone)
        with self.db.connection() as conn:
            conn.execute("DELETE FROM life_events WHERE id = ?", (event_id,))
        self.recompute_energy_for_date(affected_day)
        return True

    def get_events_in_utc_bounds(
        self,
        bound_start_utc: datetime,
        bound_end_utc: datetime,
        clip_to_bounds: bool = True,
    ) -> list[LifeEvent]:
        start_iso = format_utc_iso(bound_start_utc)
        end_iso = format_utc_iso(bound_end_utc)
        with self.db.connection(readonly=True) as conn:
            rows = conn.execute(
                """
                SELECT * FROM life_events
                WHERE end_time >= ? AND start_time < ?
                ORDER BY start_time ASC
                """,
                (start_iso, end_iso),
            ).fetchall()

        events: list[LifeEvent] = []
        for row in rows:
            s_dt = parse_utc_iso(row["start_time"])
            e_dt = parse_utc_iso(row["end_time"])
            if clip_to_bounds and e_dt > s_dt:
                clipped = clip_interval_to_bounds(s_dt, e_dt, bound_start_utc, bound_end_utc)
                if clipped is None:
                    continue
                s_dt, e_dt = clipped
                dur_sec = int((e_dt - s_dt).total_seconds())
            else:
                if s_dt < bound_start_utc or s_dt >= bound_end_utc:
                    continue
                dur_sec = int(row["duration_sec"])

            events.append(
                LifeEvent(
                    id=int(row["id"]),
                    dedup_key=row["dedup_key"],
                    idempotency_key=row["idempotency_key"] if "idempotency_key" in row.keys() else row["dedup_key"],
                    start_time=format_utc_iso(s_dt),
                    end_time=format_utc_iso(e_dt),
                    duration_sec=dur_sec,
                    source=row["source"],
                    category=row["category"],
                    label=row["label"],
                    cognitive_load=int(row["cognitive_load"]),
                    metadata=json.loads(row["metadata_json"] or "{}"),
                )
            )
        return events

    def get_timeline_events_for_local_date(self, local_day: date, tz_name: str | None = None) -> list[LifeEvent]:
        tz = tz_name or self.get_profile().timezone
        b_start, b_end = local_day_bounds_utc(local_day, tz)
        return self.get_events_in_utc_bounds(b_start, b_end, clip_to_bounds=True)

    # ---------- Nutrition ----------

    def _row_to_nutrition(self, row: Any) -> NutritionLog:
        raw_items = json.loads(row["items_json"])
        items = [ParsedFoodItem(**it) for it in raw_items]
        return NutritionLog(
            id=int(row["id"]),
            event_id=int(row["event_id"]),
            timestamp=row["timestamp"],
            local_date=row["local_date"],
            meal_type=row["meal_type"],
            raw_text=row["raw_text"],
            items=items,
            total_kcal=float(row["total_kcal"]),
            protein_g=float(row["protein_g"]),
            carbs_g=float(row["carbs_g"]),
            fat_g=float(row["fat_g"]),
            fiber_g=float(row["fiber_g"]),
            is_verified=bool(row["is_verified"]),
        )

    def get_nutrition_logs_for_date(self, local_day: date) -> list[NutritionLog]:
        with self.db.connection(readonly=True) as conn:
            rows = conn.execute(
                "SELECT * FROM nutrition_logs WHERE local_date = ? ORDER BY timestamp ASC",
                (local_day.isoformat(),),
            ).fetchall()
        return [self._row_to_nutrition(r) for r in rows]

    def create_nutrition_entry(
        self,
        timestamp_utc: datetime,
        local_day: date,
        meal_type: MealType,
        raw_text: str,
        items: list[ParsedFoodItem],
        is_verified: bool = False,
    ) -> tuple[LifeEvent, NutritionLog]:
        macros = sum_items_macros(items)
        label = f"{meal_type.title()}: " + ", ".join(i.matched_name for i in items[:3])
        if len(items) > 3:
            label += f" +{len(items) - 3} more"

        ts_iso = format_utc_iso(timestamp_utc)
        ev_created, _ = self.create_life_event(
            LifeEventCreate(
                start_time=ts_iso,
                end_time=ts_iso,
                source="quick_log",
                category="meal",
                label=label,
                cognitive_load=0,
                metadata={
                    "meal_type": meal_type,
                    "total_kcal": macros["total_kcal"],
                    "protein_g": macros["protein_g"],
                },
            ),
            ignore_duplicate=False,
        )
        assert ev_created is not None

        with self.db.connection() as conn:
            cur = conn.execute(
                """
                INSERT INTO nutrition_logs (
                    event_id, timestamp, local_date, meal_type, raw_text,
                    items_json, total_kcal, protein_g, carbs_g, fat_g, fiber_g, is_verified
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ev_created.id,
                    ts_iso,
                    local_day.isoformat(),
                    meal_type,
                    raw_text,
                    json.dumps([i.model_dump() for i in items]),
                    macros["total_kcal"],
                    macros["protein_g"],
                    macros["carbs_g"],
                    macros["fat_g"],
                    macros["fiber_g"],
                    1 if is_verified else 0,
                ),
            )
            log_id = int(cur.lastrowid)
            row = conn.execute("SELECT * FROM nutrition_logs WHERE id = ?", (log_id,)).fetchone()
        return ev_created, self._row_to_nutrition(row)

    def update_nutrition_log(self, log_id: int, patch: NutritionLogUpdate) -> NutritionLog | None:
        with self.db.connection(readonly=True) as conn:
            row = conn.execute("SELECT * FROM nutrition_logs WHERE id = ?", (log_id,)).fetchone()
        if row is None:
            return None

        existing = self._row_to_nutrition(row)
        items = list(patch.items) if patch.items is not None else list(existing.items)

        if patch.item_patches:
            for ip in patch.item_patches:
                if 0 <= ip.index < len(items):
                    items[ip.index] = self.food_db.recalculate_item(
                        items[ip.index],
                        new_grams=ip.grams,
                        new_quantity=ip.quantity,
                        new_food_id=ip.food_id,
                    )

        macros = sum_items_macros(items)
        new_meal_type = patch.meal_type or existing.meal_type
        new_verified = patch.is_verified if patch.is_verified is not None else existing.is_verified
        new_label = f"{new_meal_type.title()}: " + ", ".join(i.matched_name for i in items[:3])
        if len(items) > 3:
            new_label += f" +{len(items) - 3} more"

        with self.db.connection() as conn:
            conn.execute(
                """
                UPDATE nutrition_logs SET
                    meal_type = ?, items_json = ?, total_kcal = ?,
                    protein_g = ?, carbs_g = ?, fat_g = ?, fiber_g = ?, is_verified = ?
                WHERE id = ?
                """,
                (
                    new_meal_type,
                    json.dumps([i.model_dump() for i in items]),
                    macros["total_kcal"],
                    macros["protein_g"],
                    macros["carbs_g"],
                    macros["fat_g"],
                    macros["fiber_g"],
                    1 if new_verified else 0,
                    log_id,
                ),
            )
            conn.execute(
                "UPDATE life_events SET label = ?, metadata_json = ? WHERE id = ?",
                (
                    new_label,
                    json.dumps(
                        {
                            "meal_type": new_meal_type,
                            "total_kcal": macros["total_kcal"],
                            "protein_g": macros["protein_g"],
                        }
                    ),
                    existing.event_id,
                ),
            )
            updated_row = conn.execute("SELECT * FROM nutrition_logs WHERE id = ?", (log_id,)).fetchone()

        self.recompute_energy_for_date(date.fromisoformat(existing.local_date))
        return self._row_to_nutrition(updated_row)

    def delete_nutrition_log(self, log_id: int) -> bool:
        with self.db.connection(readonly=True) as conn:
            row = conn.execute("SELECT event_id, local_date FROM nutrition_logs WHERE id = ?", (log_id,)).fetchone()
        if row is None:
            return False
        event_id = int(row["event_id"])
        local_day = date.fromisoformat(row["local_date"])
        with self.db.connection() as conn:
            # Deleting the linked life_event cascades to nutrition_logs
            conn.execute("DELETE FROM life_events WHERE id = ?", (event_id,))
        self.recompute_energy_for_date(local_day)
        return True

    # ---------- Weight Logs & EWMA ----------

    def upsert_weight_log(self, day_str: str, raw_weight_kg: float) -> WeightLog:
        now_utc = format_utc_iso(datetime.now(timezone.utc))
        with self.db.connection() as conn:
            conn.execute(
                """
                INSERT INTO weight_logs (date, raw_weight_kg, ewma_trend_weight_kg, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(date) DO UPDATE SET
                    raw_weight_kg = excluded.raw_weight_kg
                """,
                (day_str, round(raw_weight_kg, 2), round(raw_weight_kg, 2), now_utc),
            )
            all_rows = conn.execute("SELECT date, raw_weight_kg FROM weight_logs ORDER BY date ASC").fetchall()
            series = update_ewma_series([(r["date"], float(r["raw_weight_kg"])) for r in all_rows], alpha=0.15)
            for d, _, ewma_val in series:
                conn.execute(
                    "UPDATE weight_logs SET ewma_trend_weight_kg = ? WHERE date = ?",
                    (ewma_val, d),
                )
            # Keep user_profile.weight_kg synced with most recent entry
            latest_raw = series[-1][1]
            conn.execute("UPDATE user_profile SET weight_kg = ?, updated_at = ? WHERE id = 1", (latest_raw, now_utc))
            row = conn.execute("SELECT * FROM weight_logs WHERE date = ?", (day_str,)).fetchone()

        self.recompute_energy_for_date(date.fromisoformat(day_str))
        return WeightLog(**dict(row))

    def get_weight_history(self, limit: int = 90) -> list[WeightLog]:
        with self.db.connection(readonly=True) as conn:
            rows = conn.execute(
                "SELECT * FROM weight_logs ORDER BY date DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [WeightLog(**dict(r)) for r in reversed(rows)]

    def _resolve_weight_for_date(self, day_str: str, profile: UserProfile) -> float:
        with self.db.connection(readonly=True) as conn:
            exact_or_prior = conn.execute(
                "SELECT ewma_trend_weight_kg FROM weight_logs WHERE date <= ? ORDER BY date DESC LIMIT 1",
                (day_str,),
            ).fetchone()
            if exact_or_prior is not None:
                return float(exact_or_prior["ewma_trend_weight_kg"])
            earliest = conn.execute(
                "SELECT ewma_trend_weight_kg FROM weight_logs ORDER BY date ASC LIMIT 1"
            ).fetchone()
            if earliest is not None:
                return float(earliest["ewma_trend_weight_kg"])
        return float(profile.weight_kg)

    # ---------- Energy Calculation & Adaptive TDEE ----------

    def _get_adaptive_result(self, profile: UserProfile, formula_tdee_kcal: float) -> AdaptiveTdeeResult:
        today_local = datetime.now(get_zone(profile.timezone)).date().isoformat()
        weight_for_bmr = self._resolve_weight_for_date(today_local, profile)
        bmr = compute_bmr_kcal(weight_for_bmr, profile.height_cm, profile.age, profile.sex)

        with self.db.connection(readonly=True) as conn:
            intake_rows = conn.execute(
                """
                SELECT local_date, SUM(total_kcal) AS total_kcal
                FROM nutrition_logs
                GROUP BY local_date
                ORDER BY local_date ASC
                """
            ).fetchall()
            weight_rows = conn.execute(
                "SELECT date, raw_weight_kg, ewma_trend_weight_kg FROM weight_logs ORDER BY date ASC"
            ).fetchall()

        intake_pairs = [(r["local_date"], float(r["total_kcal"] or 0.0)) for r in intake_rows]
        weight_triples = [
            (r["date"], float(r["raw_weight_kg"]), float(r["ewma_trend_weight_kg"]))
            for r in weight_rows
        ]
        return compute_adaptive_tdee(
            completed_days_intake=intake_pairs,
            weight_series=weight_triples,
            formula_tdee_kcal=formula_tdee_kcal,
            bmr_kcal=bmr,
            today_local_str=today_local,
        )

    def recompute_energy_for_date(
        self,
        local_day: date,
        steps_override: int | None = None,
        wearable_total_override: float | None = None,
        wearable_active_override: float | None = None,
        wearable_coverage_override: float | None = None,
    ) -> EnergyBurnLog:
        profile = self.get_profile()
        day_str = local_day.isoformat()
        weight_kg = self._resolve_weight_for_date(day_str, profile)

        # Gather day's intake & macros
        meals = self.get_nutrition_logs_for_date(local_day)
        intake_kcal = sum(m.total_kcal for m in meals)
        protein_g = sum(m.protein_g for m in meals)
        carbs_g = sum(m.carbs_g for m in meals)
        fat_g = sum(m.fat_g for m in meals)

        # Gather day's events (workouts & sleep)
        events = self.get_timeline_events_for_local_date(local_day, profile.timezone)
        workouts: list[dict[str, Any]] = []
        sleep_sec = 0
        for ev in events:
            if ev.category == "workout":
                workouts.append(
                    {
                        "label": ev.label,
                        "duration_sec": ev.duration_sec,
                        "met_id": ev.metadata.get("met_id"),
                        "met": ev.metadata.get("met"),
                        "is_exercise": ev.metadata.get("is_exercise", True),
                        "is_ambulatory": ev.metadata.get("is_ambulatory"),
                        "estimated_cadence_spm": ev.metadata.get("estimated_cadence_spm"),
                        "recorded_steps": ev.metadata.get("recorded_steps"),
                    }
                )
            elif ev.category == "sleep":
                sleep_sec += ev.duration_sec
        sleep_hours = round(sleep_sec / 3600.0, 2) if sleep_sec > 0 else 7.5

        # Preserve existing steps / wearable metrics if not explicitly passed
        with self.db.connection(readonly=True) as conn:
            prev = conn.execute("SELECT * FROM energy_burn_logs WHERE date = ?", (day_str,)).fetchone()

        steps = steps_override if steps_override is not None else (int(prev["steps_count"]) if prev else 0)
        w_total = (
            wearable_total_override
            if wearable_total_override is not None
            else (float(prev["wearable_override_kcal"]) if prev and prev["wearable_override_kcal"] is not None else None)
        )
        w_active = (
            wearable_active_override
            if wearable_active_override is not None
            else (float(prev["wearable_active_kcal"]) if prev and prev["wearable_active_kcal"] is not None else None)
        )
        w_cov = (
            wearable_coverage_override
            if wearable_coverage_override is not None
            else (float(prev["wearable_coverage_hours"]) if prev and prev["wearable_coverage_hours"] is not None else None)
        )

        # First compute uncalibrated formula burn to serve as prior for adaptive TDEE
        prelim = resolve_daily_energy_burn(
            date_str=day_str,
            profile=profile,
            weight_for_day_kg=weight_kg,
            intake_kcal=intake_kcal,
            protein_g=protein_g,
            carbs_g=carbs_g,
            fat_g=fat_g,
            workouts=workouts,
            steps_count=steps,
            sleep_hours=sleep_hours,
            wearable_total_kcal=w_total,
            wearable_active_kcal=w_active,
            wearable_coverage_hours=w_cov,
            compendium=self.met,
            adaptive_result=None,
        )
        adaptive = self._get_adaptive_result(profile, prelim.total_estimated_burn_kcal)
        final_burn = resolve_daily_energy_burn(
            date_str=day_str,
            profile=profile,
            weight_for_day_kg=weight_kg,
            intake_kcal=intake_kcal,
            protein_g=protein_g,
            carbs_g=carbs_g,
            fat_g=fat_g,
            workouts=workouts,
            steps_count=steps,
            sleep_hours=sleep_hours,
            wearable_total_kcal=w_total,
            wearable_active_kcal=w_active,
            wearable_coverage_hours=w_cov,
            compendium=self.met,
            adaptive_result=adaptive,
        )

        with self.db.connection() as conn:
            conn.execute(
                """
                INSERT INTO energy_burn_logs (
                    date, bmr_kcal, neat_steps_kcal, neat_baseline_kcal, eat_workout_kcal,
                    tef_kcal, wearable_override_kcal, wearable_active_kcal, wearable_coverage_hours,
                    total_estimated_burn_kcal, adaptive_tdee_kcal, blended_tdee_kcal,
                    uncertainty_pct, is_calibrated, valid_calibration_days,
                    steps_count, non_exercise_steps, source_method, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(date) DO UPDATE SET
                    bmr_kcal = excluded.bmr_kcal,
                    neat_steps_kcal = excluded.neat_steps_kcal,
                    neat_baseline_kcal = excluded.neat_baseline_kcal,
                    eat_workout_kcal = excluded.eat_workout_kcal,
                    tef_kcal = excluded.tef_kcal,
                    wearable_override_kcal = excluded.wearable_override_kcal,
                    wearable_active_kcal = excluded.wearable_active_kcal,
                    wearable_coverage_hours = excluded.wearable_coverage_hours,
                    total_estimated_burn_kcal = excluded.total_estimated_burn_kcal,
                    adaptive_tdee_kcal = excluded.adaptive_tdee_kcal,
                    blended_tdee_kcal = excluded.blended_tdee_kcal,
                    uncertainty_pct = excluded.uncertainty_pct,
                    is_calibrated = excluded.is_calibrated,
                    valid_calibration_days = excluded.valid_calibration_days,
                    steps_count = excluded.steps_count,
                    non_exercise_steps = excluded.non_exercise_steps,
                    source_method = excluded.source_method,
                    updated_at = excluded.updated_at
                """,
                (
                    final_burn.date,
                    final_burn.bmr_kcal,
                    final_burn.neat_steps_kcal,
                    final_burn.neat_baseline_kcal,
                    final_burn.eat_workout_kcal,
                    final_burn.tef_kcal,
                    final_burn.wearable_override_kcal,
                    final_burn.wearable_active_kcal,
                    final_burn.wearable_coverage_hours,
                    final_burn.total_estimated_burn_kcal,
                    final_burn.adaptive_tdee_kcal,
                    final_burn.blended_tdee_kcal,
                    final_burn.uncertainty_pct,
                    1 if final_burn.is_calibrated else 0,
                    final_burn.valid_calibration_days,
                    final_burn.steps_count,
                    final_burn.non_exercise_steps,
                    final_burn.source_method,
                    final_burn.updated_at,
                ),
            )
            row = conn.execute("SELECT * FROM energy_burn_logs WHERE date = ?", (day_str,)).fetchone()
        return EnergyBurnLog(**dict(row))

    def get_energy_for_date(self, local_day: date, read_only: bool = False) -> EnergyBurnLog:
        if read_only:
            day_str = local_day.isoformat()
            with self.db.connection(readonly=True) as conn:
                row = conn.execute("SELECT * FROM energy_burn_logs WHERE date = ?", (day_str,)).fetchone()
            if row is not None:
                return EnergyBurnLog(**dict(row))
            profile = self.get_profile()
            weight_kg = self._resolve_weight_for_date(day_str, profile)
            meals = self.get_nutrition_logs_for_date(local_day)
            intake_kcal = sum(m.total_kcal for m in meals)
            protein_g = sum(m.protein_g for m in meals)
            carbs_g = sum(m.carbs_g for m in meals)
            fat_g = sum(m.fat_g for m in meals)
            return resolve_daily_energy_burn(
                date_str=day_str,
                profile=profile,
                weight_for_day_kg=weight_kg,
                intake_kcal=intake_kcal,
                protein_g=protein_g,
                carbs_g=carbs_g,
                fat_g=fat_g,
                workouts=[],
                steps_count=0,
                compendium=self.met,
            )
        return self.recompute_energy_for_date(local_day)

    # ---------- 5-Second Quick-Log Ingestion ----------

    async def process_quick_log(
        self,
        raw_text: str,
        timestamp_override: str | None = None,
        meal_type_override: MealType | None = None,
    ) -> QuickLogResponse:
        profile = self.get_profile()
        tz = get_zone(profile.timezone)
        anchor_utc = parse_utc_iso(timestamp_override) if timestamp_override else datetime.now(timezone.utc)
        anchor_local = anchor_utc.astimezone(tz)
        local_day = anchor_local.date()

        parsed: QuickLogParseResult = await parse_quick_log(raw_text)
        created_events: list[LifeEvent] = []
        created_nutrition: list[NutritionLog] = []
        summary_parts: list[str] = []

        # 1. Routines (wake / sleep)
        for routine in parsed.routines:
            ev_utc = local_hhmm_to_utc(local_day, routine.hhmm_local, profile.timezone)
            if routine.action == "wake":
                ev, _ = self.create_life_event(
                    LifeEventCreate(
                        start_time=format_utc_iso(ev_utc),
                        end_time=format_utc_iso(ev_utc + timedelta(minutes=10)),
                        source="quick_log",
                        category="routine",
                        label=f"Woke up at {routine.hhmm_local}",
                        cognitive_load=0,
                        metadata={"routine_type": "wake", "time_local": routine.hhmm_local},
                    ),
                    ignore_duplicate=False,
                )
                if ev:
                    created_events.append(ev)
                    summary_parts.append(f"wake @ {routine.hhmm_local}")
            else:
                ev, _ = self.create_life_event(
                    LifeEventCreate(
                        start_time=format_utc_iso(ev_utc),
                        end_time=format_utc_iso(ev_utc + timedelta(hours=7, minutes=30)),
                        source="quick_log",
                        category="sleep",
                        label=f"Sleep logged @ {routine.hhmm_local}",
                        cognitive_load=-1,
                        metadata={"routine_type": "sleep", "time_local": routine.hhmm_local},
                    ),
                    ignore_duplicate=False,
                )
                if ev:
                    created_events.append(ev)
                    summary_parts.append(f"sleep @ {routine.hhmm_local}")

        # 2. Meals (grounded food_db lookup)
        for meal in parsed.meals:
            if not meal.items:
                continue
            resolved_items = [
                self.food_db.build_parsed_item(
                    query_name=it.item_name,
                    quantity=it.quantity,
                    unit=it.unit,
                    explicit_grams=it.explicit_grams,
                )
                for it in meal.items
            ]
            m_type: MealType = meal_type_override or meal.meal_type_hint or self._infer_meal_type_from_hour(anchor_local.hour)
            ev, nut = self.create_nutrition_entry(
                timestamp_utc=anchor_utc,
                local_day=local_day,
                meal_type=m_type,
                raw_text=raw_text,
                items=resolved_items,
                is_verified=False,
            )
            created_events.append(ev)
            created_nutrition.append(nut)
            summary_parts.append(f"{m_type} ({int(round(nut.total_kcal))} kcal)")

        # 3. Workouts (Net METs)
        day_weight = self._resolve_weight_for_date(local_day.isoformat(), profile)
        for w in parsed.workouts:
            matched_met = self.met.match_activity(w.activity_name)
            dur_min = max(5.0, w.duration_min)
            end_utc = anchor_utc
            start_utc = end_utc - timedelta(minutes=dur_min)
            net_kcal = round(max(0.0, float(matched_met["met"]) - 1.0) * day_weight * (dur_min / 60.0), 1)
            ev, _ = self.create_life_event(
                LifeEventCreate(
                    start_time=format_utc_iso(start_utc),
                    end_time=format_utc_iso(end_utc),
                    source="quick_log",
                    category="workout",
                    label=f"{matched_met['name']} ({int(round(dur_min))}m)",
                    cognitive_load=1,
                    metadata={
                        "met_id": matched_met["id"],
                        "met": matched_met["met"],
                        "is_exercise": matched_met.get("is_exercise", True),
                        "is_ambulatory": matched_met.get("is_ambulatory", False),
                        "estimated_cadence_spm": matched_met.get("estimated_cadence_spm", 0),
                        "net_kcal": net_kcal,
                    },
                ),
                ignore_duplicate=False,
            )
            if ev:
                created_events.append(ev)
                summary_parts.append(f"{matched_met['name']} (~{int(round(net_kcal))} net kcal)")

        # 4. Focus / College blocks
        for fb in parsed.focus_blocks:
            end_utc = anchor_utc
            start_utc = end_utc - timedelta(minutes=fb.duration_min)
            ev, _ = self.create_life_event(
                LifeEventCreate(
                    start_time=format_utc_iso(start_utc),
                    end_time=format_utc_iso(end_utc),
                    source="quick_log",
                    category=fb.category,
                    label=fb.label,
                    cognitive_load=2 if fb.category == "deep_work" else 1,
                    metadata={"logged_via": "quick_log"},
                ),
                ignore_duplicate=False,
            )
            if ev:
                created_events.append(ev)
                summary_parts.append(f"{fb.label} ({int(round(fb.duration_min))}m)")

        # 5. Weight log
        if parsed.weight_kg is not None:
            self.upsert_weight_log(local_day.isoformat(), parsed.weight_kg)
            summary_parts.append(f"weight {parsed.weight_kg:.1f} kg")

        updated_energy = self.recompute_energy_for_date(local_day)
        return QuickLogResponse(
            raw_text=raw_text,
            parser_mode=parsed.parser_mode,
            created_events=created_events,
            created_nutrition_logs=created_nutrition,
            updated_energy=updated_energy,
            summary_message="Logged: " + " · ".join(summary_parts) if summary_parts else "No structured items detected.",
        )

    @staticmethod
    def _infer_meal_type_from_hour(hour_local: int) -> MealType:
        if 5 <= hour_local < 11:
            return "breakfast"
        if 11 <= hour_local < 16:
            return "lunch"
        if 19 <= hour_local <= 23:
            return "dinner"
        return "snack"

    # ---------- Mobile Companion Ingestion ----------

    def ingest_mobile_batch(self, payload: MobileIngestRequest) -> MobileIngestResponse:
        profile = self.get_profile()
        ingested = 0
        skipped = 0
        touched_dates: set[str] = set()

        for ue in payload.usage_events:
            cat, load = (ue.category, 1 if ue.category == "deep_work" else -1 if ue.category == "distraction" else 0) if ue.category else _classify_mobile_app(ue.package_name, ue.app_label)
            dkey = ue.idempotency_key or make_dedup_key("android", payload.device_id, ue.package_name, ue.start_time)
            _, dup = self.create_life_event(
                LifeEventCreate(
                    dedup_key=dkey,
                    idempotency_key=dkey,
                    start_time=ue.start_time,
                    end_time=ue.end_time,
                    source="android",
                    category=cat,
                    label=ue.app_label,
                    cognitive_load=load,
                    metadata={"package_name": ue.package_name, "device_id": payload.device_id},
                ),
                ignore_duplicate=True,
            )
            if dup:
                skipped += 1
            else:
                ingested += 1
                touched_dates.add(utc_to_local_date(ue.start_time, profile.timezone).isoformat())

        for hc in payload.health_connect:
            touched_dates.add(hc.date)
            if hc.sleep_start and hc.sleep_end:
                dkey = make_dedup_key("health_connect_sleep", payload.device_id, hc.sleep_start)
                _, dup = self.create_life_event(
                    LifeEventCreate(
                        dedup_key=dkey,
                        start_time=hc.sleep_start,
                        end_time=hc.sleep_end,
                        source="health_connect",
                        category="sleep",
                        label="Sleep (Health Connect)",
                        cognitive_load=-1,
                        metadata={"device_id": payload.device_id},
                    ),
                    ignore_duplicate=True,
                )
                ingested += 0 if dup else 1
                skipped += 1 if dup else 0

            for w in hc.workouts:
                w_start = str(w.get("start_time") or f"{hc.date}T07:00:00Z")
                w_end = str(w.get("end_time") or f"{hc.date}T07:45:00Z")
                w_label = str(w.get("label") or "Health Connect Workout")
                matched_met = self.met.match_activity(w_label)
                dkey = make_dedup_key("health_connect_workout", payload.device_id, w_start, w_label)
                _, dup = self.create_life_event(
                    LifeEventCreate(
                        dedup_key=dkey,
                        start_time=w_start,
                        end_time=w_end,
                        source="health_connect",
                        category="workout",
                        label=w_label,
                        cognitive_load=1,
                        metadata={
                            "met_id": matched_met["id"],
                            "met": matched_met["met"],
                            "is_exercise": True,
                            "is_ambulatory": matched_met.get("is_ambulatory", False),
                            "estimated_cadence_spm": matched_met.get("estimated_cadence_spm", 0),
                            "recorded_steps": w.get("steps"),
                        },
                    ),
                    ignore_duplicate=True,
                )
                ingested += 0 if dup else 1
                skipped += 1 if dup else 0

            self.recompute_energy_for_date(
                date.fromisoformat(hc.date),
                steps_override=hc.steps_count,
                wearable_total_override=hc.total_calories_burned_kcal,
                wearable_active_override=hc.active_calories_burned_kcal,
                wearable_coverage_override=hc.coverage_hours,
            )

        for d_str in sorted(touched_dates):
            self.recompute_energy_for_date(date.fromisoformat(d_str))

        return MobileIngestResponse(
            ingested_events=ingested,
            skipped_duplicates=skipped,
            updated_dates=sorted(touched_dates),
        )

    # ---------- Merged Focus/Distraction & Daylight HUD ----------

    def compute_merged_focus_metrics(self, events: list[LifeEvent]) -> tuple[float, float]:
        """
        Compute merged non-overlapping wall-clock Deep Work and Distraction minutes.
        When laptop deep work and phone distraction overlap on the same wall-clock minute,
        distraction takes precedence so total focused/distracted time never exceeds elapsed time.
        """
        dw_intervals: list[tuple[datetime, datetime]] = []
        dist_intervals: list[tuple[datetime, datetime]] = []

        for ev in events:
            s = parse_utc_iso(ev.start_time)
            e = parse_utc_iso(ev.end_time)
            if e <= s:
                continue
            if ev.category in ("deep_work", "college"):
                dw_intervals.append((s, e))
            elif ev.category == "distraction":
                dist_intervals.append((s, e))

        merged_dist = merge_intervals(dist_intervals)
        effective_dw = subtract_intervals(dw_intervals, merged_dist)

        dw_min = round(total_merged_seconds(effective_dw) / 60.0, 1)
        dist_min = round(total_merged_seconds(merged_dist) / 60.0, 1)
        return dw_min, dist_min

    def compute_daylight_hud(self, local_day: date, now_utc: datetime | None = None) -> DaylightHud:
        profile = self.get_profile()
        tz = get_zone(profile.timezone)
        real_now_utc = now_utc or datetime.now(timezone.utc)
        today_local = real_now_utc.astimezone(tz).date()

        # If viewing a historical day, anchor the Daylight clock at target_sleep_time of that day
        if local_day < today_local:
            s_h, s_m = (int(x) for x in profile.target_sleep_time.split(":"))
            w_h, w_m = (int(x) for x in profile.target_wake_time.split(":"))
            sleep_day = local_day + timedelta(days=1) if (s_h, s_m) <= (w_h, w_m) else local_day
            eval_utc = datetime.combine(sleep_day, time(s_h, s_m), tzinfo=tz).astimezone(timezone.utc)
        else:
            eval_utc = real_now_utc

        events = self.get_timeline_events_for_local_date(local_day, profile.timezone)
        actual_wake_utc: datetime | None = None
        for ev in events:
            if ev.category == "routine" and ev.metadata.get("routine_type") == "wake":
                actual_wake_utc = parse_utc_iso(ev.start_time)
                break
            if ev.category == "sleep":
                end_dt = parse_utc_iso(ev.end_time)
                if end_dt.astimezone(tz).date() == local_day:
                    actual_wake_utc = end_dt

        daylight = compute_daylight_window(
            now_utc=eval_utc,
            tz_name=profile.timezone,
            target_wake_hhmm=profile.target_wake_time,
            target_sleep_hhmm=profile.target_sleep_time,
            actual_wake_utc=actual_wake_utc,
        )

        dw_min, dist_min = self.compute_merged_focus_metrics(events)
        denom = dw_min + dist_min
        focus_ratio = round((dw_min / denom) * 100.0, 1) if denom > 0 else 100.0 if dw_min > 0 else 0.0

        meals = self.get_nutrition_logs_for_date(local_day)
        intake_kcal = round(sum(m.total_kcal for m in meals), 1)
        protein_g = round(sum(m.protein_g for m in meals), 1)
        energy = self.get_energy_for_date(local_day)
        burn_kcal = energy.total_estimated_burn_kcal

        target_protein = profile.target_protein_g or round(profile.weight_kg * 1.8, 1)
        focus_target_min = profile.target_daily_deep_work_hrs * 60.0

        # Routine adherence composite: wake alignment (35%) + focus vs target (35%) + logged workout/meal discipline (30%)
        target_wake_utc = local_hhmm_to_utc(local_day, profile.target_wake_time, profile.timezone)
        if actual_wake_utc:
            drift_min = abs((actual_wake_utc - target_wake_utc).total_seconds()) / 60.0
            wake_score = max(0.0, 100.0 - (drift_min * 1.1))
        else:
            wake_score = 78.0

        focus_score = min(100.0, (dw_min / max(focus_target_min, 60.0)) * 100.0)
        has_workout = any(ev.category == "workout" for ev in events)
        meal_score = min(100.0, len(meals) * 33.4)
        adherence = round((0.35 * wake_score) + (0.35 * focus_score) + (0.15 * meal_score) + (15.0 if has_workout else 6.0), 1)

        return DaylightHud(
            local_date=local_day.isoformat(),
            current_local_time=str(daylight["current_local_time"]),
            timezone=profile.timezone,
            wake_time_local=str(daylight["wake_time_local"]),
            target_sleep_time_local=str(daylight["target_sleep_time_local"]),
            waking_hours_elapsed=float(daylight["waking_hours_elapsed"]),
            waking_hours_remaining=float(daylight["waking_hours_remaining"]),
            total_waking_window_hours=float(daylight["total_waking_window_hours"]),
            daylight_progress_pct=float(daylight["daylight_progress_pct"]),
            is_past_bedtime=bool(daylight["is_past_bedtime"]),
            bedtime_overrun_minutes=int(daylight["bedtime_overrun_minutes"]),
            deep_work_minutes=dw_min,
            distraction_minutes=dist_min,
            deep_work_ratio_pct=focus_ratio,
            focus_target_minutes=round(focus_target_min, 1),
            intake_kcal=intake_kcal,
            approx_burn_kcal=round(burn_kcal, 1),
            net_balance_kcal=round(intake_kcal - burn_kcal, 1),
            protein_g=protein_g,
            target_protein_g=target_protein,
            routine_adherence_pct=min(100.0, max(0.0, adherence)),
            is_calibrated=energy.is_calibrated,
            uncertainty_pct=energy.uncertainty_pct,
        )

    # ---------- Behavioral Rows for Correlation & Trajectory ----------

    def get_daily_behavior_rows(self, window_days: int = 30, read_only: bool = False) -> list[DailyBehaviorRow]:
        profile = self.get_profile()
        tz = get_zone(profile.timezone)
        today_local = datetime.now(tz).date()
        start_day = today_local - timedelta(days=window_days)

        rows: list[DailyBehaviorRow] = []
        for offset in range(window_days):
            cur_day = start_day + timedelta(days=offset)
            next_day = cur_day + timedelta(days=1)

            events = self.get_timeline_events_for_local_date(cur_day, profile.timezone)
            dw_min, dist_min = self.compute_merged_focus_metrics(events)

            # Afternoon deep work (12:00..18:00 local)
            aft_start = datetime.combine(cur_day, time(12, 0), tzinfo=tz).astimezone(timezone.utc)
            aft_end = datetime.combine(cur_day, time(18, 0), tzinfo=tz).astimezone(timezone.utc)
            aft_intervals: list[tuple[datetime, datetime]] = []
            workout_min = 0.0
            for ev in events:
                if ev.category in ("deep_work", "college"):
                    clipped = clip_interval_to_bounds(
                        parse_utc_iso(ev.start_time), parse_utc_iso(ev.end_time), aft_start, aft_end
                    )
                    if clipped:
                        aft_intervals.append(clipped)
                elif ev.category == "workout":
                    workout_min += ev.duration_sec / 60.0
            aft_dw_min = round(total_merged_seconds(aft_intervals) / 60.0, 1)

            # Post-11 PM biological night window: [cur_day 23:00, next_day 05:00)
            night_start = datetime.combine(cur_day, time(23, 0), tzinfo=tz).astimezone(timezone.utc)
            night_end = datetime.combine(next_day, time(5, 0), tzinfo=tz).astimezone(timezone.utc)
            night_events = self.get_events_in_utc_bounds(night_start, night_end, clip_to_bounds=True)
            night_screen_intervals = [
                (parse_utc_iso(ev.start_time), parse_utc_iso(ev.end_time))
                for ev in night_events
                if ev.source in ("laptop", "android") and ev.category in ("distraction", "deep_work", "routine")
            ]
            post_11pm_min = round(total_merged_seconds(night_screen_intervals) / 60.0, 1)

            # Next-day wake drift in minutes relative to target_wake_time
            next_events = self.get_timeline_events_for_local_date(next_day, profile.timezone)
            target_next_wake = local_hhmm_to_utc(next_day, profile.target_wake_time, profile.timezone)
            wake_drift: float | None = None
            for ev in next_events:
                if ev.category == "routine" and ev.metadata.get("routine_type") == "wake":
                    wake_drift = round((parse_utc_iso(ev.start_time) - target_next_wake).total_seconds() / 60.0, 1)
                    break

            meals = self.get_nutrition_logs_for_date(cur_day)
            intake_kcal = sum(m.total_kcal for m in meals)
            protein_g = sum(m.protein_g for m in meals)
            energy = self.get_energy_for_date(cur_day, read_only=read_only)

            focus_target_min = max(60.0, profile.target_daily_deep_work_hrs * 60.0)
            adherence = min(100.0, round((dw_min / focus_target_min) * 70.0 + (30.0 if workout_min > 0 else 15.0), 1))

            rows.append(
                DailyBehaviorRow(
                    date=cur_day.isoformat(),
                    post_11pm_screen_min=post_11pm_min,
                    next_day_wake_drift_min=wake_drift,
                    intake_kcal=round(intake_kcal, 1),
                    burn_kcal=energy.total_estimated_burn_kcal,
                    protein_g=round(protein_g, 1),
                    afternoon_deep_work_min=aft_dw_min,
                    total_deep_work_min=dw_min,
                    total_distraction_min=dist_min,
                    workout_minutes=round(workout_min, 1),
                    routine_adherence_pct=adherence,
                )
            )
        return rows

    # ---------- Goals ----------

    def get_goals(self) -> list[Goal]:
        with self.db.connection(readonly=True) as conn:
            rows = conn.execute("SELECT * FROM goals ORDER BY id ASC").fetchall()
        return [Goal(**dict(r)) for r in rows]

    def upsert_goal(self, goal: GoalCreate) -> Goal:
        now_utc = format_utc_iso(datetime.now(timezone.utc))
        today_local = datetime.now(get_zone(self.get_profile().timezone)).date()
        days_left = max(1, (date.fromisoformat(goal.deadline_date) - today_local).days)
        req_vel = round((goal.target_value - goal.current_value) / (days_left / 7.0), 2)

        with self.db.connection() as conn:
            cur = conn.execute(
                """
                INSERT INTO goals (title, metric_type, target_value, current_value, deadline_date, current_velocity, required_velocity, updated_at)
                VALUES (?, ?, ?, ?, ?, 0.0, ?, ?)
                """,
                (goal.title, goal.metric_type, goal.target_value, goal.current_value, goal.deadline_date, req_vel, now_utc),
            )
            row = conn.execute("SELECT * FROM goals WHERE id = ?", (cur.lastrowid,)).fetchone()
        return Goal(**dict(row))

    def get_db_counts(self) -> tuple[int, int]:
        with self.db.connection(readonly=True) as conn:
            ev_count = int(conn.execute("SELECT COUNT(*) FROM life_events").fetchone()[0])
            days_count = int(conn.execute("SELECT COUNT(DISTINCT local_date) FROM nutrition_logs").fetchone()[0])
        return ev_count, days_count
