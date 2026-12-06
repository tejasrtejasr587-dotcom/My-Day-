export type Sex = "male" | "female" | "other";
export type GoalType = "cut" | "maintain" | "bulk";
export type SourceType = "laptop" | "android" | "health_connect" | "quick_log";
export type CategoryType =
  | "deep_work"
  | "college"
  | "workout"
  | "meal"
  | "sleep"
  | "distraction"
  | "routine";
export type MealType = "breakfast" | "lunch" | "dinner" | "snack";

export interface UserProfile {
  id: number;
  age: number;
  sex: Sex;
  height_cm: number;
  weight_kg: number;
  timezone: string;
  target_wake_time: string;
  target_sleep_time: string;
  goal_type: GoalType;
  target_daily_deep_work_hrs: number;
  target_protein_g: number | null;
  updated_at: string;
}

export interface LifeEvent {
  id: number;
  dedup_key: string | null;
  start_time: string;
  end_time: string;
  duration_sec: number;
  source: SourceType;
  category: CategoryType;
  label: string;
  cognitive_load: number;
  metadata: Record<string, unknown>;
}

export interface ParsedFoodItem {
  food_id: string | null;
  query_name: string;
  matched_name: string;
  source_dataset: string;
  quantity: number;
  unit: string;
  grams: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  confidence_score: number;
  confidence_label: "Database Match" | "Estimated";
}

export interface NutritionLog {
  id: number;
  event_id: number;
  timestamp: string;
  local_date: string;
  meal_type: MealType;
  raw_text: string;
  items: ParsedFoodItem[];
  total_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  is_verified: boolean;
}

export interface EnergyBurnLog {
  id: number | null;
  date: string;
  bmr_kcal: number;
  neat_steps_kcal: number;
  neat_baseline_kcal: number;
  eat_workout_kcal: number;
  tef_kcal: number;
  wearable_override_kcal: number | null;
  wearable_active_kcal: number | null;
  wearable_coverage_hours: number | null;
  total_estimated_burn_kcal: number;
  adaptive_tdee_kcal: number | null;
  blended_tdee_kcal: number;
  uncertainty_pct: number;
  is_calibrated: boolean;
  valid_calibration_days: number;
  steps_count: number;
  non_exercise_steps: number;
  source_method: string;
  updated_at: string;
}

export interface WeightLog {
  id: number;
  date: string;
  raw_weight_kg: number;
  ewma_trend_weight_kg: number;
  created_at: string;
}

export interface Goal {
  id: number;
  title: string;
  metric_type: string;
  target_value: number;
  current_value: number;
  deadline_date: string;
  current_velocity: number;
  required_velocity: number;
  updated_at: string;
}

export interface DaylightHud {
  local_date: string;
  current_local_time: string;
  timezone: string;
  wake_time_local: string;
  target_sleep_time_local: string;
  waking_hours_elapsed: number;
  waking_hours_remaining: number;
  total_waking_window_hours: number;
  daylight_progress_pct: number;
  is_past_bedtime: boolean;
  bedtime_overrun_minutes: number;
  deep_work_minutes: number;
  distraction_minutes: number;
  deep_work_ratio_pct: number;
  focus_target_minutes: number;
  intake_kcal: number;
  approx_burn_kcal: number;
  net_balance_kcal: number;
  protein_g: number;
  target_protein_g: number;
  routine_adherence_pct: number;
  is_calibrated: boolean;
  uncertainty_pct: number;
}

export interface DailyBrief {
  headline: string;
  summary: string;
  bullets: string[];
  narrator_mode: "template" | "llm";
}

export interface DashboardResponse {
  date: string;
  profile: UserProfile;
  hud: DaylightHud;
  energy: EnergyBurnLog;
  nutrition_logs: NutritionLog[];
  timeline_events: LifeEvent[];
  weight_history: WeightLog[];
  goals: Goal[];
  brief: DailyBrief;
  telemetry_status: {
    mode: string;
    activitywatch_url: string;
    last_sync_utc: string | null;
    last_ingested_count: number;
  };
}

export interface QuickLogResponse {
  raw_text: string;
  parser_mode: "llm" | "deterministic";
  created_events: LifeEvent[];
  created_nutrition_logs: NutritionLog[];
  updated_energy: EnergyBurnLog;
  summary_message: string;
}

export interface CorrelationInsight {
  id: string;
  title: string;
  x_label: string;
  y_label: string;
  pearson_r: number | null;
  spearman_rho: number | null;
  sample_size: number;
  strength_label: "Insufficient Data" | "Exploratory" | "Moderate" | "Consistent";
  direction: "positive" | "negative" | "neutral";
  interpretation: string;
}

export interface CorrelationsResponse {
  window_days: number;
  computed_on_date: string;
  insights: CorrelationInsight[];
}

export interface SimulatorRequest {
  horizon_days: number;
  delta_kcal_day: number;
  delta_workouts_week: number;
  delta_late_screen_min: number;
  delta_deep_work_min: number;
  workout_met?: number;
  workout_duration_min?: number;
}

export interface TrajectoryPoint {
  day_index: number;
  date: string;
  baseline_weight_kg: number;
  projected_weight_kg: number;
  projected_weight_low_kg: number;
  projected_weight_high_kg: number;
  projected_tdee_kcal: number;
  cumulative_deep_work_hrs: number;
  baseline_deep_work_hrs: number;
}

export interface SimulatorResponse {
  horizon_days: number;
  starting_weight_kg: number;
  baseline_intake_kcal: number;
  baseline_tdee_kcal: number;
  projected_intake_kcal: number;
  projected_tdee_day1_kcal: number;
  day30_weight_kg: number;
  day90_weight_kg: number;
  day30_delta_kg: number;
  day90_delta_kg: number;
  projected_daily_deep_work_hrs: number;
  projected_weekly_workouts: number;
  uncertainty_pct: number;
  points: TrajectoryPoint[];
}

export interface FoodCatalogItem {
  id: string;
  name: string;
  source: string;
  default_serving_name: string;
  default_serving_g: number;
  per_100g: {
    kcal: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    fiber_g: number;
  };
}
