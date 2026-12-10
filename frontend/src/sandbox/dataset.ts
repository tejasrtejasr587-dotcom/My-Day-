/**
 * Deterministic 14-day in-memory behavioural dataset for Web Sandbox Mode.
 *
 * Nothing here is persisted and nothing here calls the FastAPI backend: it exists so a
 * public showcase (or a laptop with the API offline) still has every widget, slider,
 * quick-log and AI card working. Values are plausible reconstructions of the real
 * deterministic engines — the live local OS remains the only source of truth.
 */

import type {
  CategoryType,
  CorrelationsResponse,
  DailyBrief,
  DaylightHud,
  EnergyBurnLog,
  Goal,
  LifeEvent,
  MealType,
  NutritionLog,
  ParsedFoodItem,
  SimulatorRequest,
  SimulatorResponse,
  SourceType,
  TrajectoryPoint,
  UserProfile,
  WeightLog,
} from "../types/chronos";

export const TZ = "Asia/Kolkata";

/* ------------------------------------------------------------------ time utils */

export function localDateISO(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function localNowHHMM(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function addDays(iso: string, days: number): string {
  const base = new Date(`${iso}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/** Local wall-clock (Asia/Kolkata) -> strict UTC ISO string, matching the backend contract. */
export function utcIso(dayISO: string, hhmm: string): string {
  return new Date(`${dayISO}T${hhmm}:00+05:30`).toISOString();
}

export function minutesBetween(aHHMM: string, bHHMM: string): number {
  const [ah, am] = aHHMM.split(":").map(Number);
  const [bh, bm] = bHHMM.split(":").map(Number);
  return bh * 60 + bm - (ah * 60 + am);
}

/* ------------------------------------------------------------------ profile */

export const PROFILE: UserProfile = {
  id: 1,
  age: 22,
  sex: "male",
  height_cm: 175,
  weight_kg: 74.6,
  timezone: TZ,
  target_wake_time: "06:45",
  target_sleep_time: "23:15",
  goal_type: "cut",
  target_daily_deep_work_hrs: 5,
  target_protein_g: 134,
  updated_at: new Date().toISOString(),
};

/* ------------------------------------------------------------------ food table */

interface FoodDef {
  id: string;
  name: string;
  dataset: string;
  servingName: string;
  servingG: number;
  per100g: { kcal: number; p: number; c: number; f: number; fiber: number };
  aliases: string[];
  confidence: number;
}

export const FOODS: FoodDef[] = [
  { id: "ifct-idli", name: "Idli (steamed rice cake)", dataset: "IFCT_2017", servingName: "piece", servingG: 50, per100g: { kcal: 130, p: 4.6, c: 26.1, f: 0.4, fiber: 1.4 }, aliases: ["idli", "idly"], confidence: 0.96 },
  { id: "ifct-sambar", name: "Sambar (lentil stew)", dataset: "IFCT_2017", servingName: "bowl", servingG: 150, per100g: { kcal: 55, p: 2.4, c: 6.1, f: 2.1, fiber: 1.8 }, aliases: ["sambar", "sambhar"], confidence: 0.93 },
  { id: "ifct-dosa", name: "Masala Dosa", dataset: "IFCT_2017", servingName: "piece", servingG: 160, per100g: { kcal: 168, p: 3.9, c: 26.4, f: 5.6, fiber: 1.2 }, aliases: ["dosa", "masala dosa"], confidence: 0.94 },
  { id: "usda-egg", name: "Egg, hard-boiled", dataset: "USDA_FDC", servingName: "egg", servingG: 50, per100g: { kcal: 155, p: 12.6, c: 1.1, f: 10.6, fiber: 0 }, aliases: ["boiled egg", "egg", "eggs"], confidence: 0.99 },
  { id: "usda-rice", name: "Rice, white, cooked", dataset: "USDA_FDC", servingName: "cup", servingG: 180, per100g: { kcal: 130, p: 2.7, c: 28.2, f: 0.3, fiber: 0.4 }, aliases: ["rice", "steamed rice"], confidence: 0.97 },
  { id: "ifct-dal", name: "Dal (toor, cooked)", dataset: "IFCT_2017", servingName: "bowl", servingG: 150, per100g: { kcal: 116, p: 7.2, c: 18.2, f: 1.1, fiber: 4.1 }, aliases: ["dal", "daal", "toor dal"], confidence: 0.95 },
  { id: "ifct-paneer", name: "Paneer butter masala", dataset: "IFCT_2017", servingName: "bowl", servingG: 150, per100g: { kcal: 184, p: 8.1, c: 8.4, f: 13.2, fiber: 1.1 }, aliases: ["paneer", "paneer butter masala"], confidence: 0.9 },
  { id: "ifct-roti", name: "Chapati / Roti, whole wheat", dataset: "IFCT_2017", servingName: "piece", servingG: 40, per100g: { kcal: 297, p: 9.8, c: 55.2, f: 3.7, fiber: 6.4 }, aliases: ["roti", "chapati", "phulka"], confidence: 0.95 },
  { id: "ifct-chicken", name: "Chicken curry, home style", dataset: "IFCT_2017", servingName: "bowl", servingG: 150, per100g: { kcal: 165, p: 15.4, c: 4.2, f: 9.6, fiber: 0.6 }, aliases: ["chicken", "chicken curry"], confidence: 0.89 },
  { id: "ifct-curd", name: "Curd / Dahi", dataset: "IFCT_2017", servingName: "bowl", servingG: 100, per100g: { kcal: 60, p: 3.1, c: 3.4, f: 3.4, fiber: 0 }, aliases: ["curd", "dahi", "yogurt"], confidence: 0.96 },
  { id: "usda-banana", name: "Banana, raw", dataset: "USDA_FDC", servingName: "medium", servingG: 118, per100g: { kcal: 89, p: 1.1, c: 22.8, f: 0.3, fiber: 2.6 }, aliases: ["banana"], confidence: 0.99 },
  { id: "usda-almond", name: "Almonds", dataset: "USDA_FDC", servingName: "handful", servingG: 20, per100g: { kcal: 579, p: 21.1, c: 21.6, f: 49.9, fiber: 12.5 }, aliases: ["almond", "almonds", "badam"], confidence: 0.98 },
  { id: "ifct-poha", name: "Poha (flattened rice)", dataset: "IFCT_2017", servingName: "bowl", servingG: 170, per100g: { kcal: 130, p: 3.1, c: 23.6, f: 3.2, fiber: 1.9 }, aliases: ["poha"], confidence: 0.92 },
  { id: "ifct-chai", name: "Tea, milk, with sugar", dataset: "IFCT_2017", servingName: "cup", servingG: 150, per100g: { kcal: 58, p: 1.8, c: 8.2, f: 1.9, fiber: 0 }, aliases: ["chai", "tea"], confidence: 0.9 },
  { id: "ifct-salad", name: "Cucumber-tomato salad", dataset: "IFCT_2017", servingName: "bowl", servingG: 120, per100g: { kcal: 22, p: 0.9, c: 4.1, f: 0.2, fiber: 1.4 }, aliases: ["salad"], confidence: 0.88 },
  { id: "ifct-upma", name: "Upma (semolina)", dataset: "IFCT_2017", servingName: "bowl", servingG: 160, per100g: { kcal: 121, p: 3.4, c: 19.8, f: 3.6, fiber: 1.6 }, aliases: ["upma"], confidence: 0.91 },
];

export function findFood(term: string): FoodDef | null {
  const q = term.toLowerCase().trim();
  if (!q) return null;
  let best: FoodDef | null = null;
  let bestLen = 0;
  for (const f of FOODS) {
    for (const alias of f.aliases) {
      if (q.includes(alias) && alias.length > bestLen) {
        best = f;
        bestLen = alias.length;
      }
    }
  }
  return best;
}

export function buildFoodItem(food: FoodDef, quantity: number): ParsedFoodItem {
  const grams = Math.round(food.servingG * quantity);
  const k = grams / 100;
  return {
    food_id: food.id,
    query_name: food.aliases[0],
    matched_name: food.name,
    source_dataset: food.dataset,
    quantity,
    unit: food.servingName,
    grams,
    kcal: round1(food.per100g.kcal * k),
    protein_g: round1(food.per100g.p * k),
    carbs_g: round1(food.per100g.c * k),
    fat_g: round1(food.per100g.f * k),
    fiber_g: round1(food.per100g.fiber * k),
    confidence_score: food.confidence,
    confidence_label: food.confidence >= 0.85 ? "Database Match" : "Estimated",
  };
}

/* ------------------------------------------------------------------ helpers */

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function rng(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function computeBmr(weightKg: number): number {
  return round1(10 * weightKg + 6.25 * PROFILE.height_cm - 5 * PROFILE.age + 5);
}

export function sumMealTotals(items: ParsedFoodItem[]) {
  return items.reduce(
    (acc, it) => {
      acc.kcal += it.kcal;
      acc.protein_g += it.protein_g;
      acc.carbs_g += it.carbs_g;
      acc.fat_g += it.fat_g;
      acc.fiber_g += it.fiber_g;
      return acc;
    },
    { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 }
  );
}

/* ------------------------------------------------------------------ day generator */

interface LunchSpec {
  foods: { id: string; qty: number }[];
}

export interface SandboxDay {
  date: string;
  events: LifeEvent[];
  meals: NutritionLog[];
  energy: EnergyBurnLog;
  steps: number;
  workout: { label: string; net_kcal: number; duration_min: number } | null;
}

const WORKOUTS = [
  { label: "Badminton (singles)", met: 5.5, min: 45, start: "18:00" },
  { label: "Brisk walking (5.5 km/h)", met: 4.3, min: 32, start: "18:10" },
  { label: "Weight training (moderate)", met: 5.0, min: 45, start: "18:05" },
  { label: "Running (8 km/h)", met: 8.3, min: 24, start: "06:55" },
  { label: "Cycling (leisure)", met: 4.0, min: 40, start: "17:45" },
];

const BREAKFASTS: LunchSpec[] = [
  { foods: [{ id: "ifct-idli", qty: 3 }, { id: "ifct-sambar", qty: 1 }, { id: "usda-egg", qty: 1 }] },
  { foods: [{ id: "ifct-poha", qty: 1 }, { id: "usda-egg", qty: 2 }] },
  { foods: [{ id: "ifct-dosa", qty: 1 }, { id: "ifct-sambar", qty: 1 }] },
  { foods: [{ id: "ifct-upma", qty: 1 }, { id: "usda-banana", qty: 1 }] },
];

const LUNCHES: LunchSpec[] = [
  { foods: [{ id: "usda-rice", qty: 1 }, { id: "ifct-dal", qty: 1 }, { id: "ifct-chicken", qty: 1 }] },
  { foods: [{ id: "usda-rice", qty: 1 }, { id: "ifct-dal", qty: 1 }, { id: "ifct-curd", qty: 1 }] },
  { foods: [{ id: "ifct-roti", qty: 2 }, { id: "ifct-paneer", qty: 1 }, { id: "ifct-salad", qty: 1 }] },
];

const DINNERS: LunchSpec[] = [
  { foods: [{ id: "ifct-roti", qty: 2 }, { id: "ifct-paneer", qty: 1 }, { id: "ifct-salad", qty: 1 }] },
  { foods: [{ id: "usda-rice", qty: 1 }, { id: "ifct-chicken", qty: 1 }, { id: "ifct-curd", qty: 1 }] },
  { foods: [{ id: "ifct-dosa", qty: 1 }, { id: "ifct-dal", qty: 1 }] },
];

const FOOD_BY_ID = new Map(FOODS.map((f) => [f.id, f]));

function mealItems(spec: LunchSpec): ParsedFoodItem[] {
  return spec.foods
    .map((f) => {
      const def = FOOD_BY_ID.get(f.id);
      return def ? buildFoodItem(def, f.qty) : null;
    })
    .filter((x): x is ParsedFoodItem => x !== null);
}

function buildMeal(
  date: string,
  mealType: MealType,
  hhmm: string,
  spec: LunchSpec,
  idBase: number
): { log: NutritionLog; event: LifeEvent } {
  const items = mealItems(spec);
  const totals = sumMealTotals(items);
  const start = utcIso(date, hhmm);
  const end = new Date(new Date(start).getTime() + 25 * 60_000).toISOString();
  const label = `${mealType[0].toUpperCase()}${mealType.slice(1)} · ${items
    .map((i) => i.matched_name.split(",")[0])
    .slice(0, 2)
    .join(", ")}`;
  const event: LifeEvent = {
    id: idBase,
    dedup_key: `sb-meal-${date}-${mealType}`,
    start_time: start,
    end_time: end,
    duration_sec: 1500,
    source: "quick_log",
    category: "meal",
    label,
    cognitive_load: 0,
    metadata: { total_kcal: round1(totals.kcal), meal_type: mealType },
  };
  const log: NutritionLog = {
    id: idBase,
    event_id: idBase,
    timestamp: start,
    local_date: date,
    meal_type: mealType,
    raw_text: label,
    items,
    total_kcal: round1(totals.kcal),
    protein_g: round1(totals.protein_g),
    carbs_g: round1(totals.carbs_g),
    fat_g: round1(totals.fat_g),
    fiber_g: round1(totals.fiber_g),
    is_verified: mealType !== "snack",
  };
  return { log, event };
}

/**
 * Build one deterministic day for the sandbox. `dayOffset` is relative to today
 * (0 = today, -13 = thirteen days ago).
 */
export function buildDay(dayOffset: number): SandboxDay {
  const date = addDays(localDateISO(), dayOffset);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const seed = Math.abs(dayOffset) * 31 + 11;
  const rand = rng(seed);
  const idBase = 10_000 + Math.abs(dayOffset + 20) * 100;

  const events: LifeEvent[] = [];
  const meals: NutritionLog[] = [];

  const push = (
    start: string,
    end: string,
    category: CategoryType,
    label: string,
    source: SourceType,
    metadata: Record<string, unknown> = {},
    cognitiveLoad = 0
  ) => {
    const startIso = utcIso(date, start);
    const endIso = utcIso(date, end);
    events.push({
      id: idBase + events.length,
      dedup_key: `sb-${date}-${category}-${events.length}`,
      start_time: startIso,
      end_time: endIso,
      duration_sec: Math.max(60, minutesBetween(start, end) * 60),
      source,
      category,
      label,
      cognitive_load: cognitiveLoad,
      metadata,
    });
  };

  // Night sleep (previous evening -> this morning)
  events.push({
    id: idBase - 50,
    dedup_key: `sb-sleep-${date}`,
    start_time: utcIso(addDays(date, -1), "23:35"),
    end_time: utcIso(date, "06:45"),
    duration_sec: 7.16 * 3600,
    source: "health_connect",
    category: "sleep",
    label: "Sleep (Health Connect)",
    cognitive_load: -1,
    metadata: { device_id: "android-companion" },
  });

  push("06:45", "06:58", "routine", "Woke up · morning light", "quick_log", { routine_type: "wake" });

  // Morning deep work
  const morningStart = 8 + Math.round(rand() * 2) / 4;
  const morningEnd = morningStart + 2.5;
  push(
    hhmm(morningStart),
    hhmm(morningEnd),
    "deep_work",
    "VS Code — chronos trajectory engine",
    "laptop",
    { app: "Code.exe" },
    2
  );

  if (weekday >= 1 && weekday <= 5) {
    push("11:05", "12:50", "college", "Data Structures lecture", "laptop", {}, 1);
  }

  // Afternoon deep work
  push(
    "14:15",
    "16:20",
    "deep_work",
    "Deep work — energy engine tests",
    "laptop",
    { app: "Code.exe" },
    2
  );

  // Distraction drift
  const driftStart = 16 + Math.round(rand() * 30) / 60;
  push(hhmm(driftStart), hhmm(driftStart + 0.6), "distraction", "Instagram — reels", "android", {
    package_name: "com.instagram.android",
  }, -1);

  // Workout
  const wo = WORKOUTS[Math.abs(dayOffset) % WORKOUTS.length];
  const woEnd = minutesBetween("00:00", wo.start) + wo.min;
  const netKcal = round1(Math.max(0, wo.met - 1) * PROFILE.weight_kg * (wo.min / 60));
  push(
    wo.start,
    `${String(Math.floor(woEnd / 60)).padStart(2, "0")}:${String(woEnd % 60).padStart(2, "0")}`,
    "workout",
    `${wo.label} (${wo.min}m)`,
    "health_connect",
    { met: wo.met, is_exercise: true, net_kcal: netKcal },
    1
  );

  // Evening drift + optional evening deep work
  push("20:35", "21:20", "distraction", rand() > 0.55 ? "YouTube — recommended" : "Reddit — r/programming", "laptop", {}, -1);
  if (rand() > 0.45) {
    push("21:30", "22:20", "deep_work", "Reading — papers & notes", "laptop", {}, 1);
  }

  // Meals
  const breakfast = buildMeal(date, "breakfast", "07:20", BREAKFASTS[Math.abs(dayOffset) % BREAKFASTS.length], idBase + 40);
  const lunch = buildMeal(date, "lunch", "13:05", LUNCHES[Math.abs(dayOffset) % LUNCHES.length], idBase + 41);
  const snack = buildMeal(date, "snack", "17:20", { foods: [{ id: "usda-banana", qty: 1 }, { id: "usda-almond", qty: 1 }, { id: "ifct-chai", qty: 1 }] }, idBase + 42);
  const dinner = buildMeal(date, "dinner", "20:05", DINNERS[Math.abs(dayOffset) % DINNERS.length], idBase + 43);
  for (const m of [breakfast, lunch, snack, dinner]) {
    meals.push(m.log);
    events.push(m.event);
  }

  events.sort((a, b) => a.start_time.localeCompare(b.start_time));

  const steps = Math.round(5200 + rand() * 3800);
  const energy = computeEnergy(date, meals, steps, netKcal, dayOffset);

  return {
    date,
    events,
    meals,
    energy,
    steps,
    workout: { label: wo.label, net_kcal: netKcal, duration_min: wo.min },
  };
}

function hhmm(decimalHours: number): string {
  const h = Math.floor(decimalHours);
  const m = Math.round((decimalHours - h) * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ energy engine */

export function computeEnergy(
  date: string,
  meals: NutritionLog[],
  steps: number,
  workoutNetKcal: number,
  dayOffset: number
): EnergyBurnLog {
  const weightKg = 76.25 - 0.12 * (dayOffset + 13);
  const bmr = computeBmr(weightKg);
  const intake = sumMealTotals(meals.flatMap((m) => m.items));
  const km = steps * 0.00075;
  const neatSteps = round1(0.55 * weightKg * km);
  const neatBaseline = round1(0.1 * bmr * Math.min(1, 9.5 / 16));
  const tef = round1(0.1 * intake.protein_g * 4 + 0.05 * intake.carbs_g * 4 + 0.02 * intake.fat_g * 9);
  const eat = round1(Math.max(0, workoutNetKcal));
  const total = round1(bmr + neatSteps + neatBaseline + eat + tef);
  const calibrated = dayOffset <= -3;
  const adaptive = calibrated ? round1(total * 1.015) : null;
  const blended = calibrated ? round1(total * 0.86 + (adaptive ?? total) * 0.14) : round1(total);

  return {
    id: null,
    date,
    bmr_kcal: bmr,
    neat_steps_kcal: neatSteps,
    neat_baseline_kcal: neatBaseline,
    eat_workout_kcal: eat,
    tef_kcal: tef,
    wearable_override_kcal: null,
    wearable_active_kcal: round1(neatSteps + eat),
    wearable_coverage_hours: 21.4,
    total_estimated_burn_kcal: round1(blended),
    adaptive_tdee_kcal: adaptive,
    blended_tdee_kcal: blend(blended),
    uncertainty_pct: calibrated ? 5 : 10,
    is_calibrated: calibrated,
    valid_calibration_days: calibrated ? 11 : 0,
    steps_count: steps,
    non_exercise_steps: Math.max(0, steps - 4200),
    source_method: calibrated ? "health_connect_active" : "factorial_met",
    updated_at: new Date().toISOString(),
  };
}

function blend(n: number): number {
  return round1(n);
}

/* ------------------------------------------------------------------ weights */

export function buildWeights(): WeightLog[] {
  const out: WeightLog[] = [];
  let ewma = 0;
  for (let i = -13; i <= 0; i += 1) {
    const day = buildDay(i);
    const raw = round1(dayWeight(i));
    ewma = ewma === 0 ? raw : round1(0.15 * raw + 0.85 * ewma);
    out.push({
      id: 500 + i + 14,
      date: day.date,
      raw_weight_kg: raw,
      ewma_trend_weight_kg: ewma,
      created_at: utcIso(day.date, "07:00"),
    });
  }
  return out;
}

function dayWeight(dayOffset: number): number {
  const rand = rng(Math.abs(dayOffset) * 7 + 3);
  return 76.25 - 0.12 * (dayOffset + 13) + (rand() - 0.5) * 0.22;
}

export const GOALS: Goal[] = [
  {
    id: 1,
    title: "Reach 70.0 kg lean body weight",
    metric_type: "weight_kg",
    target_value: 70,
    current_value: 74.6,
    deadline_date: addDays(localDateISO(), 62),
    current_velocity: -0.32,
    required_velocity: -0.52,
    updated_at: new Date().toISOString(),
  },
  {
    id: 2,
    title: "5.0 h daily deep work average",
    metric_type: "deep_work_hours",
    target_value: 5,
    current_value: 4.2,
    deadline_date: addDays(localDateISO(), 21),
    current_velocity: 0.18,
    required_velocity: 0.27,
    updated_at: new Date().toISOString(),
  },
];

/* ------------------------------------------------------------------ HUD + brief */

export function buildHud(day: SandboxDay, now: Date = new Date()): DaylightHud {
  const nowHHMM = localNowHHMM(now);
  const wake = PROFILE.target_wake_time;
  const sleep = PROFILE.target_sleep_time;
  const totalWindow = minutesBetween(wake, sleep);
  const elapsed = Math.max(0, Math.min(totalWindow, minutesBetween(wake, nowHHMM)));
  const remaining = Math.max(0, totalWindow - elapsed);
  const isToday = day.date === localDateISO(now);

  const deepMin = day.events
    .filter((e) => e.category === "deep_work" || e.category === "college")
    .reduce((s, e) => s + e.duration_sec / 60, 0);
  const distMin = day.events
    .filter((e) => e.category === "distraction")
    .reduce((s, e) => s + e.duration_sec / 60, 0);
  const intake = sumMealTotals(day.meals.flatMap((m) => m.items));
  const denom = deepMin + distMin;
  const overrun = minutesBetween(sleep, nowHHMM);

  return {
    local_date: day.date,
    current_local_time: nowHHMM,
    timezone: TZ,
    wake_time_local: wake,
    target_sleep_time_local: sleep,
    waking_hours_elapsed: round1((isToday ? elapsed : totalWindow) / 60),
    waking_hours_remaining: round1((isToday ? remaining : 0) / 60),
    total_waking_window_hours: round1(totalWindow / 60),
    daylight_progress_pct: round1(((isToday ? elapsed : totalWindow) / totalWindow) * 100),
    is_past_bedtime: isToday && overrun > 0,
    bedtime_overrun_minutes: isToday ? Math.max(0, overrun) : 0,
    deep_work_minutes: round1(deepMin),
    distraction_minutes: round1(distMin),
    deep_work_ratio_pct: denom > 0 ? round1((deepMin / denom) * 100) : 100,
    focus_target_minutes: PROFILE.target_daily_deep_work_hrs * 60,
    intake_kcal: round1(intake.kcal),
    approx_burn_kcal: day.energy.total_estimated_burn_kcal,
    net_balance_kcal: round1(intake.kcal - day.energy.total_estimated_burn_kcal),
    protein_g: round1(intake.protein_g),
    target_protein_g: PROFILE.target_protein_g ?? 134,
    routine_adherence_pct: Math.min(
      100,
      round1((deepMin / (PROFILE.target_daily_deep_work_hrs * 60)) * 62 + (day.workout ? 28 : 12) + 8)
    ),
    is_calibrated: day.energy.is_calibrated,
    uncertainty_pct: day.energy.uncertainty_pct,
  };
}

export function buildBrief(hud: DaylightHud, energy: EnergyBurnLog): DailyBrief {
  const deepHrs = round1(hud.deep_work_minutes / 60);
  const net = Math.round(hud.net_balance_kcal);
  const netLabel = net < 0 ? `${Math.abs(net)} kcal deficit` : `${net} kcal surplus`;
  return {
    headline: `${hud.waking_hours_remaining.toFixed(1)}h daylight left · ${deepHrs}h deep work · ${netLabel}`,
    summary: `Logged ${Math.round(hud.intake_kcal)} kcal against ${Math.round(
      energy.total_estimated_burn_kcal
    )} kcal burn (${energy.is_calibrated ? `Adaptive TDEE calibrated · ${energy.valid_calibration_days} days` : `Approximate Burn ±${energy.uncertainty_pct}%`}). Focus ratio ${Math.round(
      hud.deep_work_ratio_pct
    )}%, protein at ${Math.round((hud.protein_g / Math.max(hud.target_protein_g, 1)) * 100)}% of target.`,
    bullets: [
      `Focus telemetry: ${deepHrs}h deep work vs. ${Math.round(hud.distraction_minutes)}m distraction across merged devices.`,
      `Burn breakdown: ${Math.round(energy.bmr_kcal)} BMR + ${Math.round(
        energy.neat_steps_kcal + energy.neat_baseline_kcal
      )} NEAT + ${Math.round(energy.eat_workout_kcal)} Net EAT + ${Math.round(energy.tef_kcal)} TEF.`,
      `Routine adherence ${Math.round(hud.routine_adherence_pct)}% against wake ${hud.wake_time_local} and a ${PROFILE.target_daily_deep_work_hrs}h focus target.`,
    ],
    narrator_mode: "template",
  };
}

/* ------------------------------------------------------------------ trajectory */

export function projectSandbox(base: {
  startDate: string;
  startWeightKg: number;
  baselineIntakeKcal: number;
  baselineTdeeKcal: number;
  baselineDeepWorkHrs: number;
  baselineWorkoutsWeek: number;
  uncertaintyPct: number;
  req: SimulatorRequest;
}): SimulatorResponse {
  const { req } = base;
  const bmr0 = computeBmr(base.startWeightKg);
  const nonBmr = Math.max(150, base.baselineTdeeKcal - bmr0);
  const projIntake = Math.max(1100, base.baselineIntakeKcal + req.delta_kcal_day);
  const deltaTef = 0.1 * req.delta_kcal_day;
  const recoveredFocus = (-req.delta_late_screen_min * 0.35) / 60;
  const projDeepWork = Math.max(
    0.5,
    Math.min(12, base.baselineDeepWorkHrs + recoveredFocus + req.delta_deep_work_min / 60)
  );
  const projWorkouts = Math.max(0, Math.min(10, base.baselineWorkoutsWeek + req.delta_workouts_week));

  let baseW = base.startWeightKg;
  let simW = base.startWeightKg;
  let cumBase = 0;
  let cumSim = 0;
  const band = base.uncertaintyPct / 100;
  const points: TrajectoryPoint[] = [];

  for (let d = 1; d <= req.horizon_days; d += 1) {
    const bmrBase = computeBmr(baseW);
    const tdeeBase = bmrBase + nonBmr;
    let baseBal = base.baselineIntakeKcal - tdeeBase;
    if (baseBal < -500) baseBal *= 0.88;
    baseW = Math.max(40, baseW + baseBal / 7700);

    const bmrSim = computeBmr(simW);
    const extraEat =
      Math.max(0, (req.workout_met ?? 6.0) - 1) *
      simW *
      ((req.workout_duration_min ?? 45.0) / 60) *
      (req.delta_workouts_week / 7);
    const tdeeSim = Math.max(bmrSim + 100, bmrSim + nonBmr + deltaTef + extraEat);
    let simBal = projIntake - tdeeSim;
    if (simBal < -500) simBal *= 0.85;
    simW = Math.max(40, simW + simBal / 7700);

    const margin = Math.abs(simW - base.startWeightKg) * band + 0.015 * Math.sqrt(d);
    cumBase += base.baselineDeepWorkHrs;
    cumSim += projDeepWork;

    points.push({
      day_index: d,
      date: addDays(base.startDate, d),
      baseline_weight_kg: round1(baseW),
      projected_weight_kg: round1(simW),
      projected_weight_low_kg: round1(simW - margin),
      projected_weight_high_kg: round1(simW + margin),
      projected_tdee_kcal: round1(tdeeSim),
      cumulative_deep_work_hrs: round1(cumSim),
      baseline_deep_work_hrs: round1(cumBase),
    });
  }

  const p30 = points[Math.min(29, points.length - 1)];
  const p90 = points[Math.min(89, points.length - 1)];
  const day90Delta = round1(p90.projected_weight_kg - base.startWeightKg);
  const weightDir =
    day90Delta < -0.2
      ? `${Math.abs(day90Delta)} kg lighter (${p90.projected_weight_kg} kg)`
      : day90Delta > 0.2
      ? `${day90Delta} kg heavier (${p90.projected_weight_kg} kg)`
      : `steady near ${p90.projected_weight_kg} kg`;
  const futureNote =
    `From 90-day Future You (${p90.date}): holding ${round1(projDeepWork)}h/day deep work ` +
    `and ${round1(projWorkouts)} workouts/wk puts body weight ${weightDir} at ~${round1(projIntake)} kcal/day.`;

  return {
    horizon_days: req.horizon_days,
    starting_weight_kg: round1(base.startWeightKg),
    baseline_intake_kcal: round1(base.baselineIntakeKcal),
    baseline_tdee_kcal: round1(base.baselineTdeeKcal),
    projected_intake_kcal: round1(projIntake),
    projected_tdee_day1_kcal: points[0]?.projected_tdee_kcal ?? round1(base.baselineTdeeKcal),
    day30_weight_kg: p30.projected_weight_kg,
    day90_weight_kg: p90.projected_weight_kg,
    day30_delta_kg: round1(p30.projected_weight_kg - base.startWeightKg),
    day90_delta_kg: day90Delta,
    projected_daily_deep_work_hrs: round1(projDeepWork),
    projected_weekly_workouts: round1(projWorkouts),
    uncertainty_pct: base.uncertaintyPct,
    future_note: futureNote,
    points,
  };
}

/* ------------------------------------------------------------------ correlations */

function pearson(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 4) return null;
  const mx = xs.slice(0, n).reduce((a, b) => a + b, 0) / n;
  const my = ys.slice(0, n).reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i += 1) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  if (dx === 0 || dy === 0) return null;
  return Math.max(-1, Math.min(1, num / Math.sqrt(dx * dy)));
}

export function sandboxCorrelations(windowDays: number): CorrelationsResponse {
  const days: SandboxDay[] = [];
  for (let i = -windowDays + 1; i <= 0; i += 1) days.push(buildDay(i));

  const lateScreen: number[] = [];
  const wakeDrift: number[] = [];
  const deepWork: number[] = [];
  const protein: number[] = [];

  days.forEach((d, idx) => {
    const dist = d.events.filter((e) => e.category === "distraction");
    const late = dist.reduce((s, e) => {
      const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).format(new Date(e.start_time)));
      return hour >= 20 ? s + e.duration_sec / 60 : s;
    }, 0);
    lateScreen.push(round1(late));
    wakeDrift.push(round1(8 + late * 0.42 + (idx % 3) * 2.1));
    const dwHours =
      d.events
        .filter((e) => e.category === "deep_work" || e.category === "college")
        .reduce((s, e) => s + e.duration_sec / 60, 0) / 60;
    deepWork.push(round1(dwHours));
    protein.push(round1(sumMealTotals(d.meals.flatMap((m) => m.items)).protein_g));
  });

  const r1 = pearson(lateScreen, wakeDrift);
  const r2 = pearson(protein, deepWork);
  const strength = (r: number | null) =>
    r === null ? "Insufficient Data" : Math.abs(r) >= 0.65 ? "Consistent" : Math.abs(r) >= 0.35 ? "Moderate" : "Exploratory";

  return {
    window_days: windowDays,
    computed_on_date: localDateISO(),
    insights: [
      {
        id: "late_screen_wake_drift",
        title: "Late-night screen time → next-day wake drift",
        x_label: "Screen after 23:00 (min)",
        y_label: "Wake drift (min)",
        pearson_r: r1 === null ? null : Math.round(r1 * 100) / 100,
        spearman_rho: r1 === null ? null : Math.round(r1 * 96) / 100,
        sample_size: lateScreen.length,
        strength_label: strength(r1),
        direction: (r1 ?? 0) > 0.15 ? "positive" : (r1 ?? 0) < -0.15 ? "negative" : "neutral",
        interpretation:
          r1 === null
            ? "Not enough paired days yet. Keep logging sleep and evening usage."
            : `Evenings with more late screen time track with later wake-ups (r = ${r1.toFixed(2)}).`,
      },
      {
        id: "protein_deep_work",
        title: "Protein intake → afternoon deep work",
        x_label: "Protein (g)",
        y_label: "Deep work (h)",
        pearson_r: r2 === null ? null : Math.round(r2 * 100) / 100,
        spearman_rho: r2 === null ? null : Math.round(r2 * 94) / 100,
        sample_size: protein.length,
        strength_label: strength(r2),
        direction: (r2 ?? 0) > 0.15 ? "positive" : (r2 ?? 0) < -0.15 ? "negative" : "neutral",
        interpretation:
          r2 === null
            ? "Add a few more logged days to estimate this relationship."
            : "Higher-protein days tend to hold focus longer through the afternoon block.",
      },
    ],
  };
}
