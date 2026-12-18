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
  dedup_key?: string | null;
  idempotency_key?: string | null;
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
  delta_bedtime_min?: number;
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
  future_note: string;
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

export interface CollectorStatus {
  id: string;
  name: string;
  enabled: boolean;
  interval_seconds: number;
  last_sync_utc: string | null;
  last_status: string;
  last_ingested_count: number;
  error_count: number;
  last_error: string | null;
  config: Record<string, unknown>;
}

export interface PrivacyConfig {
  blocked_apps: string[];
  redacted_title_keywords: string[];
  privacy_pause_until: string | null;
}

export interface AgentNotification {
  id: number;
  rule_id: string | null;
  skill_name: string;
  title: string;
  body: string;
  severity: string;
  is_read: number;
  metadata_json: string;
  created_at: string;
}

export interface AgentApproval {
  id: number;
  rule_id: string | null;
  skill_name: string;
  tool_name: string;
  summary: string;
  reasoning: string;
  payload_json: string;
  status: "pending" | "approved" | "rejected" | "executed";
  decision_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface AgentAuditEntry {
  id: number;
  trigger_id: string;
  trigger_source: string;
  skill_name: string;
  autonomy_level: string;
  model_provider: string;
  model_name: string;
  tool_calls_json: string;
  decision: string;
  token_estimate: number;
  details: string;
  local_date: string;
  created_at: string;
}

export interface InboxResponse {
  notifications: AgentNotification[];
  approvals: AgentApproval[];
  audit_log: AgentAuditEntry[];
  budget: {
    runs_today: number;
    max_daily_agent_runs: number;
  };
}

export interface SkillDefinition {
  name: string;
  description: string;
  enabled: boolean;
  allowed_tools: string[];
  default_autonomy: "L1_NOTIFY" | "L2_APPROVE" | "L3_AUTO" | string;
  instructions: string;
  raw_markdown?: string;
}

export interface AgentModelConfig {
  provider: string;
  model_name: string;
  base_url: string;
  api_key: string;
  has_api_key?: boolean;
  api_key_masked?: string;
  clear_api_key?: boolean;
}

export interface McpServerConfig {
  id: string;
  name: string;
  enabled: boolean;
  transport: string;
  url?: string;
  command?: string;
  args?: string[];
  category?: string;
  description?: string;
}

export interface RuleTrigger {
  id: string;
  name: string;
  enabled: boolean;
  condition: Record<string, unknown>;
  skill: string;
  autonomy: string;
  cooldown_minutes: number;
  description?: string;
}

export interface RulesConfig {
  autonomy_defaults: {
    default_level: string;
    allow_auto_memory_append?: boolean;
    allow_auto_quick_log?: boolean;
  };
  quiet_hours: {
    enabled: boolean;
    start: string;
    end: string;
  };
  max_daily_agent_runs: number;
  privacy?: PrivacyConfig;
  triggers: RuleTrigger[];
}

// ---- Phase 4: AI OS command surface (POST /api/v1/ai/command) ----

export type AiIntent = "log" | "simulate" | "brief" | "focus" | "rule" | "unknown";
export type AiCardType = "meal_activity" | "trajectory_delta" | "briefing" | "focus_launch" | "rule_diff" | "none";

export interface MetricCitation {
  label: string;
  value: string;
  target: {
    kind: "timeline" | "app" | "metric";
    category?: CategoryType;
    app?: "today" | "timeline" | "fuel" | "future" | "studio" | "zen";
  };
}

export interface MealActivityItem {
  index: number;
  query_name: string;
  matched_name: string;
  grams: number;
  unit: string;
  quantity: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  confidence_label: "Database Match" | "Estimated";
  source_dataset: string;
}

export interface MealActivityCard {
  kind: "meal_activity";
  text: string;
  meal_type: MealType;
  items: MealActivityItem[];
  totals: { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
  workouts: { label: string; duration_min: number; net_kcal: number }[];
}

export interface TrajectoryDeltaCard {
  kind: "trajectory_delta";
  request: SimulatorRequest;
  day30_weight_kg: number;
  day90_weight_kg: number;
  day30_delta_kg: number;
  day90_delta_kg: number;
  deep_work_gain_hrs: number;
  projected_goal_date: string | null;
  headline: string;
}

export interface BriefingCard {
  kind: "briefing";
  headline: string;
  bullets: { text: string; citations: MetricCitation[] }[];
}

export interface FocusLaunchCard {
  kind: "focus_launch";
  duration_min: number;
  label: string;
}

export interface RuleDiffLine {
  type: "add" | "remove" | "context";
  text: string;
}

export interface RuleDiffCard {
  kind: "rule_diff";
  rule: RuleTrigger;
  yaml_after: string;
  diff: RuleDiffLine[];
}

export type AiCard =
  | MealActivityCard
  | TrajectoryDeltaCard
  | BriefingCard
  | FocusLaunchCard
  | RuleDiffCard;

export interface AiCommandResponse {
  intent: AiIntent;
  message: string;
  ui_card_type: AiCardType;
  card_payload: AiCard | null;
  citations: MetricCitation[];
  parser_mode: "deterministic" | "llm";
}

export interface HealthPing {
  status: string;
  mode: string;
  version: string;
  app_name?: string;
}

export interface FocusSessionRequest {
  duration_min: number;
  label?: string;
  started_at?: string;
}

export interface FocusSessionResponse {
  event: LifeEvent | null;
  deep_work_minutes: number;
  summary: string;
}

export interface StudioBrainResponse {
  user_md: string;
  memory_md: string;
  model_config: AgentModelConfig;
  rules: RulesConfig;
  mcp_servers: { servers: McpServerConfig[] };
  skills: SkillDefinition[];
}
