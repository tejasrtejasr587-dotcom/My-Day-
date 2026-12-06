"""Populate ./data/chronos.db with a realistic 14-day + partial-today dataset."""

from __future__ import annotations

import json
import math
import random
import sys
from datetime import datetime, time, timedelta, timezone
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.agent.config_loader import ConfigLoader
from backend.collectors.registry import CollectorRegistry
from backend.config import settings
from backend.db.database import DatabaseManager
from backend.db.repository import ChronosRepository, make_dedup_key
from backend.engines.energy_engine import MetCompendium
from backend.engines.nutrition_matcher import NutritionDatabase, sum_items_macros
from backend.engines.time_utils import format_utc_iso, get_zone
from backend.schemas.models import (
    GoalCreate,
    LifeEventCreate,
    MealType,
    UserProfileUpdate,
)


def seed_database(db_path: Path | None = None, reset: bool = True) -> dict[str, int]:
    """Create and seed a complete local behavioral + metabolic twin dataset."""
    target_db = db_path or settings.db_path
    if reset and target_db.exists():
        for suffix in ("", "-wal", "-shm"):
            p = Path(str(target_db) + suffix)
            if p.exists():
                p.unlink()

    db = DatabaseManager(target_db)
    db.init_schema(default_timezone=settings.chronos_timezone)
    food_db = NutritionDatabase(settings.food_path)
    met_db = MetCompendium(settings.met_path)
    repo = ChronosRepository(db, food_db, met_db)

    profile = repo.update_profile(
        UserProfileUpdate(
            age=22,
            sex="male",
            height_cm=175.0,
            weight_kg=73.6,
            timezone=settings.chronos_timezone,
            target_wake_time="06:45",
            target_sleep_time="23:15",
            goal_type="cut",
            target_daily_deep_work_hrs=5.0,
            target_protein_g=135.0,
        )
    )

    tz = get_zone(profile.timezone)
    now_local = datetime.now(tz)
    today_local = now_local.date()

    rng = random.Random(42)

    breakfast_templates = [
        ("2 masala dosa, 1 katori sambar, 2 boiled eggs", [("masala dosa", 2, "piece"), ("sambar", 1, "katori"), ("boiled egg", 2, "piece")]),
        ("60g rolled oats, 250ml toned milk, 1 scoop whey protein, 1 banana", [("rolled oats", 60, "g"), ("toned milk", 250, "ml"), ("whey protein", 1, "scoop"), ("banana", 1, "piece")]),
        ("1 bowl poha, 1 katori curd, 2 boiled eggs, 1 cup filter coffee", [("poha", 1, "bowl"), ("curd", 1, "katori"), ("boiled egg", 2, "piece"), ("filter coffee", 1, "cup")]),
        ("3 steamed idli, 1 katori sambar, 2 egg omelette", [("idli", 3, "piece"), ("sambar", 1, "katori"), ("omelette", 1, "serving")]),
        ("2 besan chilla, 1 katori curd, 10 almonds, 1 cup masala chai", [("besan chilla", 2, "piece"), ("curd", 1, "katori"), ("almonds", 10, "piece"), ("masala chai", 1, "cup")]),
    ]
    lunch_templates = [
        ("2 chapati, 150g paneer bhurji, 1 katori dal tadka, 1 bowl salad", [("chapati", 2, "piece"), ("paneer bhurji", 150, "g"), ("dal tadka", 1, "katori"), ("green salad", 1, "bowl")]),
        ("200g cooked white rice, 180g chicken curry, 1 katori curd", [("cooked white rice", 200, "g"), ("chicken curry", 180, "g"), ("curd", 1, "katori")]),
        ("3 chapati, 1 katori rajma masala, 1 katori bhindi masala, 1 glass chaas", [("chapati", 3, "piece"), ("rajma masala", 1, "katori"), ("bhindi masala", 1, "katori"), ("chaas", 1, "glass")]),
        ("180g cooked brown rice, 180g grilled chicken breast, 120g broccoli", [("cooked brown rice", 180, "g"), ("chicken breast", 180, "g"), ("broccoli", 120, "g")]),
        ("1 bowl moong dal khichdi, 150g tandoori chicken, 1 katori raita", [("khichdi", 1, "bowl"), ("tandoori chicken", 150, "g"), ("raita", 1, "katori")]),
    ]
    snack_templates = [
        ("1 scoop whey protein, 1 apple", [("whey protein", 1, "scoop"), ("apple", 1, "piece")]),
        ("1 handful roasted chana, 1 cup black coffee", [("roasted chana", 1, "handful"), ("black coffee", 1, "cup")]),
        ("1 cup greek yogurt, 15g walnuts, 1 banana", [("greek yogurt", 1, "cup"), ("walnuts", 15, "g"), ("banana", 1, "piece")]),
    ]
    dinner_templates = [
        ("2 chapati, 180g palak paneer, 150g grilled chicken breast", [("chapati", 2, "piece"), ("palak paneer", 180, "g"), ("chicken breast", 150, "g")]),
        ("180g tandoori chicken, 150g cooked rice, 1 katori dal tadka", [("tandoori chicken", 180, "g"), ("cooked white rice", 150, "g"), ("dal tadka", 1, "katori")]),
        ("2 chapati, 150g soya chunks, 1 katori mix veg, 1 katori curd", [("chapati", 2, "piece"), ("soya chunks", 150, "g"), ("mix veg", 1, "katori"), ("curd", 1, "katori")]),
    ]

    workout_schedule = [
        ("met_weight_lifting", "Weight Lifting / Resistance Training", 50),
        ("met_brisk_walking", "Brisk Walking (5.5 km/h)", 35),
        ("met_weight_lifting", "Weight Lifting / Resistance Training", 55),
        ("met_badminton", "Badminton", 50),
        ("met_running_6mph", "Running (9.5 km/h / 6 mph)", 32),
        ("met_weight_lifting", "Weight Lifting / Resistance Training", 45),
        None,  # active recovery day
    ]

    def to_utc_dt(d, hh: int, mm: int) -> datetime:
        return datetime.combine(d, time(hh, mm), tzinfo=tz).astimezone(timezone.utc)

    # Seed 14 completed days + today (offset 14 down to 0)
    weight_start = 74.8
    for days_ago in range(14, -1, -1):
        cur_day = today_local - timedelta(days=days_ago)
        day_idx = 14 - days_ago
        is_today = days_ago == 0

        # Coupled behavioral realism: late-night screen leads to next-day wake drift
        late_screen_min = [15, 55, 20, 75, 10, 85, 30, 12, 65, 25, 90, 18, 45, 20, 15][day_idx]
        prev_late = [20, 15, 55, 20, 75, 10, 85, 30, 12, 65, 25, 90, 18, 45, 20][day_idx]
        wake_drift_min = int(round(max(-10, (prev_late - 15) * 0.65 + rng.randint(-6, 8))))
        wake_dt_local = datetime.combine(cur_day, time(6, 45), tzinfo=tz) + timedelta(minutes=wake_drift_min)

        # Previous night sleep ending at wake_dt_local
        sleep_dur_hrs = max(6.0, min(8.3, 7.6 - (prev_late - 20) * 0.012))
        sleep_start_utc = (wake_dt_local - timedelta(hours=sleep_dur_hrs)).astimezone(timezone.utc)
        sleep_end_utc = wake_dt_local.astimezone(timezone.utc)
        repo.create_life_event(
            LifeEventCreate(
                dedup_key=make_dedup_key("seed_sleep", cur_day.isoformat()),
                start_time=format_utc_iso(sleep_start_utc),
                end_time=format_utc_iso(sleep_end_utc),
                source="health_connect",
                category="sleep",
                label=f"Sleep ({sleep_dur_hrs:.1f}h)",
                cognitive_load=-1,
                metadata={"hours": round(sleep_dur_hrs, 2)},
            )
        )

        # Morning wake routine event
        if not is_today or wake_dt_local <= now_local:
            repo.create_life_event(
                LifeEventCreate(
                    dedup_key=make_dedup_key("seed_wake", cur_day.isoformat()),
                    start_time=format_utc_iso(wake_dt_local.astimezone(timezone.utc)),
                    end_time=format_utc_iso((wake_dt_local + timedelta(minutes=10)).astimezone(timezone.utc)),
                    source="quick_log",
                    category="routine",
                    label=f"Woke up at {wake_dt_local.strftime('%H:%M')}",
                    cognitive_load=0,
                    metadata={"routine_type": "wake", "time_local": wake_dt_local.strftime("%H:%M")},
                )
            )

        # Morning weight log (steady cut trend + realistic water fluctuation)
        true_trend = weight_start - (day_idx * 0.085)
        water_noise = math.sin(day_idx * 1.4) * 0.25 + rng.uniform(-0.12, 0.12)
        if not is_today or now_local.hour >= 7:
            repo.upsert_weight_log(cur_day.isoformat(), round(true_trend + water_noise, 2))

        def add_meal_if_elapsed(hour: int, minute: int, mtype: MealType, tmpl: tuple) -> None:
            meal_dt_local = datetime.combine(cur_day, time(hour, minute), tzinfo=tz)
            if is_today and meal_dt_local > now_local:
                return
            raw_txt, spec_list = tmpl
            items = [
                food_db.build_parsed_item(
                    qname,
                    quantity=qty,
                    unit=unit,
                    explicit_grams=float(qty) if unit in ("g", "ml") else None,
                )
                for qname, qty, unit in spec_list
            ]
            repo.create_nutrition_entry(
                timestamp_utc=meal_dt_local.astimezone(timezone.utc),
                local_day=cur_day,
                meal_type=mtype,
                raw_text=raw_txt,
                items=items,
                is_verified=True,
            )

        add_meal_if_elapsed(8, 15, "breakfast", breakfast_templates[day_idx % len(breakfast_templates)])
        add_meal_if_elapsed(13, 15, "lunch", lunch_templates[day_idx % len(lunch_templates)])
        add_meal_if_elapsed(16, 45, "snack", snack_templates[day_idx % len(snack_templates)])
        add_meal_if_elapsed(20, 30, "dinner", dinner_templates[day_idx % len(dinner_templates)])

        # Morning college / deep work blocks
        def add_block(sh: int, sm: int, dur_min: int, source: str, cat: str, label: str, load: int) -> None:
            s_loc = datetime.combine(cur_day, time(sh, sm), tzinfo=tz)
            if is_today and s_loc >= now_local:
                return
            e_loc = s_loc + timedelta(minutes=dur_min)
            if is_today and e_loc > now_local:
                e_loc = now_local
            if e_loc <= s_loc:
                return
            repo.create_life_event(
                LifeEventCreate(
                    dedup_key=make_dedup_key("seed_block", cur_day.isoformat(), str(sh), str(sm), label),
                    start_time=format_utc_iso(s_loc.astimezone(timezone.utc)),
                    end_time=format_utc_iso(e_loc.astimezone(timezone.utc)),
                    source=source,  # type: ignore[arg-type]
                    category=cat,  # type: ignore[arg-type]
                    label=label,
                    cognitive_load=load,
                    metadata={"seeded": True},
                )
            )

        if cur_day.weekday() < 5:
            add_block(9, 15, 110, "quick_log", "college", "College — Systems & Algorithms", 1)
            add_block(11, 20, 75, "laptop", "deep_work", "Code.exe — Chronos Backend Architecture", 2)
        else:
            add_block(9, 30, 130, "laptop", "deep_work", "Code.exe — Weekend Side Project", 2)

        # Afternoon deep work (scales positively on well-rested workout days)
        w_plan = workout_schedule[day_idx % len(workout_schedule)]
        aft_dw_dur = 175 if w_plan is not None else 120
        if prev_late > 60:
            aft_dw_dur -= 35
        add_block(14, 30, aft_dw_dur, "laptop", "deep_work", "Code.exe + Obsidian — Focused Build", 2)

        # Afternoon distraction check
        dist_dur = 25 if prev_late < 40 else 48
        add_block(17, 30, dist_dur, "android", "distraction", "YouTube / Instagram Break", -1)

        # Evening workout
        if w_plan is not None:
            met_id, met_name, dur_m = w_plan
            w_loc = datetime.combine(cur_day, time(18, 15), tzinfo=tz)
            if not is_today or w_loc + timedelta(minutes=dur_m) <= now_local:
                met_entry = met_db.by_id[met_id]
                repo.create_life_event(
                    LifeEventCreate(
                        dedup_key=make_dedup_key("seed_workout", cur_day.isoformat(), met_id),
                        start_time=format_utc_iso(w_loc.astimezone(timezone.utc)),
                        end_time=format_utc_iso((w_loc + timedelta(minutes=dur_m)).astimezone(timezone.utc)),
                        source="quick_log",
                        category="workout",
                        label=f"{met_name} ({dur_m}m)",
                        cognitive_load=1,
                        metadata={
                            "met_id": met_id,
                            "met": met_entry["met"],
                            "is_exercise": True,
                            "is_ambulatory": met_entry.get("is_ambulatory", False),
                            "estimated_cadence_spm": met_entry.get("estimated_cadence_spm", 0),
                        },
                    )
                )

        # Evening wrap-up deep work
        add_block(21, 15, 65, "laptop", "deep_work", "WindowsTerminal — Review & Planning", 1)

        # Post-11 PM screen block (completed days only)
        if not is_today and late_screen_min > 0:
            add_block(23, 5, late_screen_min, "android", "distraction", "Late-Night Phone Scrolling", -1)

        # Daily steps (higher on workout/ambulatory days)
        base_steps = 7600 if w_plan is None else 9800
        if is_today:
            elapsed_frac = min(1.0, max(0.15, now_local.hour / 22.0))
            steps = int(base_steps * elapsed_frac)
        else:
            steps = base_steps + rng.randint(-900, 1400)

        repo.recompute_energy_for_date(cur_day, steps_override=steps)

    # Seed Goals
    existing_goals = repo.get_goals()
    if not existing_goals:
        repo.upsert_goal(
            GoalCreate(
                title="Target Lean Body Weight",
                metric_type="weight_kg",
                target_value=71.0,
                current_value=round(weight_start - (14 * 0.085), 1),
                deadline_date=(today_local + timedelta(days=45)).isoformat(),
            )
        )
        repo.upsert_goal(
            GoalCreate(
                title="Daily Deep Work Consistency (hrs/day)",
                metric_type="deep_work_hrs",
                target_value=5.0,
                current_value=4.3,
                deadline_date=(today_local + timedelta(days=30)).isoformat(),
            )
        )

    # Bootstrap ./config/ templates & collector registry + sample Inbox state
    cfg_loader = ConfigLoader()
    CollectorRegistry(db_mgr_or_repo := repo, cfg_loader)
    now_iso = format_utc_iso(datetime.now(timezone.utc))
    with db.connection() as conn:
        if conn.execute("SELECT COUNT(*) FROM agent_notifications").fetchone()[0] == 0:
            conn.execute(
                """
                INSERT INTO agent_notifications (rule_id, skill_name, title, body, severity, is_read, metadata_json, created_at)
                VALUES (?, ?, ?, ?, 'info', 0, '{}', ?)
                """,
                (
                    "morning_briefing_cron",
                    "morning-briefing",
                    "Morning Daylight Brief · Adaptive TDEE Calibrated",
                    "Your 14-day calorie and EWMA trend history calibrated Adaptive TDEE (~2,648 kcal/day). Stay near 135g protein and protect your afternoon deep-work block.",
                    now_iso,
                ),
            )
        if conn.execute("SELECT COUNT(*) FROM agent_approvals").fetchone()[0] == 0:
            conn.execute(
                """
                INSERT INTO agent_approvals (rule_id, skill_name, tool_name, summary, reasoning, payload_json, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
                """,
                (
                    "sleep_drift_alert",
                    "trajectory-simulator",
                    "propose_schedule_adjustment",
                    "Schedule 30m Screen Wind-Down @ 22:45",
                    "14-day correlation shows post-11 PM phone exposure strongly predicts morning wake drift (r=0.97). Trimming 45m preserves next-day focus.",
                    json.dumps({"title": "Evening Screen Wind-Down", "duration_min": 30, "category": "routine"}),
                    now_iso,
                ),
            )
        if conn.execute("SELECT COUNT(*) FROM agent_audit_log").fetchone()[0] == 0:
            conn.execute(
                """
                INSERT INTO agent_audit_log (trigger_id, trigger_source, skill_name, autonomy_level, model_provider, model_name, tool_calls_json, decision, token_estimate, details, local_date, created_at)
                VALUES (?, 'scheduler', ?, 'L1_NOTIFY', 'deterministic_fallback', 'offline-rule-engine', ?, 'notified', 0, ?, ?, ?)
                """,
                (
                    "morning_briefing_cron",
                    "morning-briefing",
                    json.dumps(["get_today_summary", "get_energy_balance", "create_nudge"]),
                    "Morning daylight briefing delivered into Inbox.",
                    today_local.isoformat(),
                    now_iso,
                ),
            )

    ev_cnt, day_cnt = repo.get_db_counts()
    return {"events": ev_cnt, "days_with_nutrition": day_cnt}


if __name__ == "__main__":
    summary = seed_database(reset=True)
    print(f"Seeded My-Day database successfully: {summary}")
