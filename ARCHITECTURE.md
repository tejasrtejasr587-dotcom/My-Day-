# My-Day (v0.1) — Architecture & Phase 0 Flaw Audit

> Local-first Personal Behavioral Twin & Life OS (built on the Chronos OS v0.1 deterministic architecture) unifying laptop telemetry, mobile sync readiness, daily routines, workouts, grounded calorie intake, anti-double-counting energy expenditure, and predictive trajectory analytics.

---

## 1. Phase 0 Engineering, Statistical & UX Flaw Audit

Before scaffolding code, the system design was audited against 8 failure modes and resolved with the following architectural invariants:

### Flaw 1 — Calorie Double-Counting Between Steps (NEAT), Workouts (EAT), and Desk Time
- **Risk:** Adding walking NEAT from total daily `steps_count` (`0.55 * weight_kg * distance_km`) plus Net METs for ambulatory workouts (`running`, `brisk walking`, `badminton`, `cricket`) double-counts the exact same footsteps (+250–500 kcal/day error). Counting passive `sitting/studying (1.3 MET)` in workout EAT alongside a sedentary baseline double-counts resting posture.
- **Resolution:**
  - Every entry in `data/met_compendium_2024.json` carries `is_exercise: bool`, `is_ambulatory: bool`, and `estimated_cadence_spm`.
  - Only `is_exercise = true` activities enter `eat_workout_kcal` using Net METs: `max(0, MET - 1.0) * weight_kg * duration_hours`.
  - Before computing walking NEAT, estimated steps from ambulatory workouts (or exact overlapping Health Connect interval steps when available) are subtracted from `steps_count`: `non_exercise_steps = max(0, steps_count - workout_steps)`.
  - Non-sleep, non-workout waking hours get a single bounded posture/fidgeting NEAT baseline (`0.10 * BMR * min(1.0, waking_non_workout_hrs / 16.0)`).

### Flaw 2 — Health Connect `ActiveCaloriesBurnedRecord` vs. `TotalCaloriesBurnedRecord` Collision
- **Risk:** `TotalCaloriesBurnedRecord` already includes BMR + active movement + TEF; `ActiveCaloriesBurnedRecord` excludes BMR. Treating both identically or merging partial-day records as full-day totals misstates burn by ~1,600 kcal.
- **Resolution:**
  - Store `wearable_total_kcal`, `wearable_active_kcal`, and `wearable_coverage_hours`.
  - Full-day `TotalCaloriesBurnedRecord` (`coverage >= 20h`) directly sets `total_estimated_burn_kcal` (`source_method = "health_connect_total"`).
  - `ActiveCaloriesBurnedRecord` replaces formula `NEAT + EAT`, yielding `bmr_kcal + wearable_active_kcal + tef_kcal` (`source_method = "health_connect_active"`).

### Flaw 3 — Adaptive TDEE Corruption (Incomplete Days, Zero-Log Days, Step-Function Jumps)
- **Risk:** Naive `avg_intake - ((end_trend_kg - start_trend_kg) * 7700 / days)` drops artificially on partial today logs or skipped logging days, shifts abruptly on Day 14, and mutates history if current profile weight overwrites past BMR/MET calculations.
- **Resolution:**
  - Evaluate Adaptive TDEE strictly over **completed past local days** (`date < today_local`) where logged intake satisfies `total_kcal >= max(800, 0.5 * BMR)`.
  - Require `>= 10` valid intake days and `>= 7` weight entries over a `>= 14`-day span.
  - Apply EWMA (`alpha = 0.15`) to chronological weights (filtering single-day scale spikes > 2.5%), reject windows with `|weekly_change| > 1.5%` body weight/week, and blend smoothly over days 14–42 (`w = min(0.85, (valid_days - 14) / 28)`), bounded within ±25% of formula TDEE.
  - Historical daily burn resolves weight from that day's EWMA/nearest prior weight log rather than retroactively rewriting history with today's weight.

### Flaw 4 — Timezone Offsets, Midnight Boundaries & Daylight HUD Overruns
- **Risk:** In `Asia/Kolkata` (UTC+05:30), grouping by UTC date misattributes late-night events (e.g., 12:30 AM IST) to the previous day, splits cross-midnight sessions, and produces negative "waking hours remaining" after midnight or when `target_sleep_time` is past 00:00.
- **Resolution:**
  - Store strict UTC ISO-8601 timestamps (`...Z`) in `life_events` and `nutrition_logs`; persist IANA `timezone` in `user_profile` (requires `tzdata` on Windows).
  - Query daily windows by converting `[local_date 00:00, local_date+1 00:00)` via `zoneinfo.ZoneInfo` to UTC and clipping cross-midnight events to day bounds.
  - Evaluate "post-11 PM screen time vs. next-day wake-up drift" on biological night windows `[D 23:00 local, D+1 05:00 local)` paired with morning wake of `D+1`.
  - Compute Daylight HUD on a cyclic wake-to-sleep interval (advancing `target_sleep_time` to `D+1` when `<= target_wake_time`) and display an explicit overrun badge (`Past bedtime +Xh Ym`) rather than negative numbers.

### Flaw 5 — ActivityWatch AFK Inflation, Duplicate Polling & Multi-Device Overlap
- **Risk:** `aw-watcher-window` stays on the last open app while the user is AFK; hardcoded bucket names fail on hostname suffixes; re-polling duplicates rows; concurrent laptop + phone screen time inflates totals past wall-clock elapsed hours.
- **Resolution:**
  - Dynamically discover `aw-watcher-window_*` and `aw-watcher-afk_*` buckets via `GET /api/0/buckets/` and intersect window events with `status == "not-afk"` spans.
  - Enforce `UNIQUE(dedup_key)` on `life_events` for idempotent ActivityWatch polling and `POST /api/v1/ingest/mobile` retries.
  - Compute combined Deep Work vs. Distraction KPIs over merged wall-clock intervals (preventing >60 min/hr inflation when phone + laptop overlap), while retaining per-device raw totals.

### Flaw 6 — SQLite Locking (`database is locked`) & Windows Python Runtime Mismatch
- **Risk:** Concurrent FastAPI async handlers and background polling contend on SQLite writes; additionally, Windows PATH may expose an older `python` (e.g. 3.8) alongside Python 3.11 (`py -3.11`).
- **Resolution:**
  - Enforce `PRAGMA journal_mode=WAL`, `PRAGMA synchronous=NORMAL`, `PRAGMA busy_timeout=5000`, `PRAGMA foreign_keys=ON`, `PRAGMA temp_store=MEMORY` on every connection, plus an in-process write lock for serialized writes.
  - Enforce `UNIQUE(date)` on `energy_burn_logs` and `weight_logs`, `ON DELETE CASCADE` on `nutrition_logs.event_id`, and automatic daily `energy_burn_logs` recomputation upon meal, workout, weight, or profile updates.
  - Pin runtime setup to Python 3.11+ (`py -3.11 -m venv .venv`).

### Flaw 7 — Quick-Log Compound Parsing, Indian/USDA Portion Ambiguity & Modal Fatigue
- **Risk:** Natural entries mixing wake-up times, Indian/Western foods, and workouts fail naive regexes or match wrong food densities (`1 masala dosa` != `100g`, `egg` != `eggplant`). Requiring modal forms breaks 5-second logging.
- **Resolution:**
  - Strict separation: parser (pluggable LLM or offline clause/regex engine) outputs typed intents only—never calorie arithmetic.
  - Seed `data/food_db.json` (~125 USDA + IFCT 2017 items) with `per_100g`, `default_serving_name`, `default_serving_g`, and `aliases`.
  - Use two-tier matching (exact/alias -> `rapidfuzz` with word-boundary scoring) returning `Database Match` vs. `Estimated` badges, and render an inline zero-modal confirmation/gram-stepper strip immediately below the Quick-Log Bar.

### Flaw 8 — Small-N Correlation Noise & Linear 90-Day Projection Fallacy
- **Risk:** Small sample Pearson $r$ yields `NaN` or noisy overfits; linear `deficit * 90 / 7700` overpredicts weight loss as BMR drops with mass; static seed dates leave today's HUD empty.
- **Resolution:**
  - Guard against zero variance and require `n >= 7` paired days; return Pearson $r$, Spearman $\rho$, `n`, and reliability tier.
  - Step the 30/90-day simulator day-by-day, recalculating Mifflin-St Jeor BMR dynamically with simulated `weight_t`, applying ~15% adaptive thermogenesis damping on large deficits, coupling What-If intake changes to TEF (`+0.10 * delta_kcal`), and drawing uncertainty bands (`±10%` uncalibrated -> `±5%` calibrated).
  - Anchor `scripts/seed_demo_data.py` dynamically to `today_local` (`[today - 14 ... today]`).

---

## 2. Folder Structure

```text
My-Day/
├── ARCHITECTURE.md
├── .env.example
├── .gitignore
├── README.md
├── requirements.txt
├── data/
│   ├── food_db.json
│   ├── met_compendium_2024.json
│   └── chronos.db                   # Git-ignored runtime database
├── backend/
│   ├── __init__.py
│   ├── main.py
│   ├── config.py
│   ├── db/
│   │   ├── __init__.py
│   │   ├── database.py
│   │   └── repository.py
│   ├── schemas/
│   │   ├── __init__.py
│   │   └── models.py
│   ├── engines/
│   │   ├── __init__.py
│   │   ├── energy_engine.py
│   │   ├── nutrition_matcher.py
│   │   ├── quick_log_parser.py
│   │   ├── trajectory_engine.py
│   │   └── brief_narrator.py
│   ├── telemetry/
│   │   ├── __init__.py
│   │   └── activitywatch_poller.py
│   └── api/
│       ├── __init__.py
│       └── routes.py
├── scripts/
│   └── seed_demo_data.py
├── tests/
│   ├── test_energy_engine.py
│   ├── test_nutrition_and_parser.py
│   ├── test_timeline_and_tz.py
│   └── test_trajectory_engine.py
└── frontend/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    └── src/
        ├── api/client.ts
        ├── types/chronos.ts
        ├── components/
        │   ├── DaylightHud.tsx
        │   ├── QuickLogBar.tsx
        │   ├── EnergyBalancePanel.tsx
        │   ├── UnifiedTimeline.tsx
        │   ├── SimulatorView.tsx
        │   └── ProfileSettingsModal.tsx
        └── App.tsx
```

---

## 3. REST API Contract (`/api/v1`)

| Method & Endpoint | Responsibility |
| :--- | :--- |
| `GET /api/v1/health` | Runtime diagnostics, DB status, ActivityWatch state (`live` vs `simulator`), logged days |
| `GET /api/v1/profile` / `PUT /api/v1/profile` | Get/update profile & targets; triggers daily energy recalculation |
| `GET /api/v1/dashboard?date=YYYY-MM-DD` | Daylight HUD, timeline events, nutrition logs, energy breakdown, weights, goals, brief |
| `POST /api/v1/quick-log` | Two-stage NL parse + Food/MET lookup + persistence + daily energy refresh |
| `PATCH /api/v1/nutrition/{log_id}` | Inline gram/portion edits & verification toggle; recalculates macros, TEF & total burn |
| `DELETE /api/v1/nutrition/{log_id}` / `DELETE /api/v1/events/{event_id}` | Undo/remove meal or timeline block with energy refresh |
| `POST /api/v1/weights` | Upsert weight entry, recalculate EWMA (`alpha=0.15`), refresh Adaptive TDEE |
| `POST /api/v1/ingest/mobile` | Idempotent Android batch ingest (`UsageStatsManager` + `Health Connect` steps, sleep, active/total kcal) |
| `POST /api/v1/telemetry/sync` | Poll ActivityWatch or generate simulated Windows foreground telemetry |
| `GET /api/v1/analytics/correlations?window_days=14` | Rolling Pearson/Spearman behavioral & metabolic correlations |
| `POST /api/v1/simulator/project` | 30/90-day weight, energy, and goal velocity projections with What-If sliders |
| `GET /api/v1/foods/search?q=...` | Autocomplete/swap lookup against `data/food_db.json` |
