"""Pydantic v2 domain and API models for My-Day (Chronos OS v0.1)."""

from __future__ import annotations

from typing import Annotated, Any, Literal, Union
from pydantic import BaseModel, Field

Sex = Literal["male", "female", "other"]
GoalType = Literal["cut", "maintain", "bulk"]
SourceType = Literal["laptop", "android", "health_connect", "quick_log"]
CategoryType = Literal[
    "deep_work",
    "college",
    "workout",
    "meal",
    "sleep",
    "distraction",
    "routine",
]
MealType = Literal["breakfast", "lunch", "dinner", "snack"]


class UserProfile(BaseModel):
    id: int = 1
    age: int = Field(default=22, ge=12, le=110)
    sex: Sex = "male"
    height_cm: float = Field(default=175.0, ge=100.0, le=250.0)
    weight_kg: float = Field(default=74.0, ge=30.0, le=300.0)
    timezone: str = "Asia/Kolkata"
    target_wake_time: str = "06:45"
    target_sleep_time: str = "23:15"
    goal_type: GoalType = "cut"
    target_daily_deep_work_hrs: float = Field(default=5.0, ge=0.5, le=16.0)
    target_protein_g: float | None = Field(default=None, ge=30.0, le=400.0)
    updated_at: str = ""


class UserProfileUpdate(BaseModel):
    age: int | None = Field(default=None, ge=12, le=110)
    sex: Sex | None = None
    height_cm: float | None = Field(default=None, ge=100.0, le=250.0)
    weight_kg: float | None = Field(default=None, ge=30.0, le=300.0)
    timezone: str | None = None
    target_wake_time: str | None = None
    target_sleep_time: str | None = None
    goal_type: GoalType | None = None
    target_daily_deep_work_hrs: float | None = Field(default=None, ge=0.5, le=16.0)
    target_protein_g: float | None = Field(default=None, ge=30.0, le=400.0)


class LifeEvent(BaseModel):
    id: int
    dedup_key: str | None = None
    idempotency_key: str | None = None
    start_time: str
    end_time: str
    duration_sec: int
    source: SourceType
    category: CategoryType
    label: str
    cognitive_load: int = Field(default=0, ge=-2, le=2)
    metadata: dict[str, Any] = Field(default_factory=dict)


class LifeEventCreate(BaseModel):
    dedup_key: str | None = None
    idempotency_key: str | None = None
    start_time: str
    end_time: str
    source: SourceType
    category: CategoryType
    label: str
    cognitive_load: int = Field(default=0, ge=-2, le=2)
    metadata: dict[str, Any] = Field(default_factory=dict)


class LifeEventUpdate(BaseModel):
    category: CategoryType | None = None
    label: str | None = Field(default=None, min_length=1, max_length=200)
    cognitive_load: int | None = Field(default=None, ge=-2, le=2)


class ParsedFoodItem(BaseModel):
    food_id: str | None = None
    query_name: str
    matched_name: str
    source_dataset: str  # "IFCT_2017" | "USDA_FDC" | "Heuristic"
    quantity: float = Field(default=1.0, gt=0.0)
    unit: str = "serving"
    grams: float = Field(gt=0.0)
    kcal: float = Field(ge=0.0)
    protein_g: float = Field(ge=0.0)
    carbs_g: float = Field(ge=0.0)
    fat_g: float = Field(ge=0.0)
    fiber_g: float = Field(ge=0.0)
    confidence_score: float = Field(ge=0.0, le=1.0)
    confidence_label: Literal["Database Match", "Estimated"]


class NutritionLog(BaseModel):
    id: int
    event_id: int
    timestamp: str
    local_date: str
    meal_type: MealType
    raw_text: str
    items: list[ParsedFoodItem]
    total_kcal: float
    protein_g: float
    carbs_g: float
    fat_g: float
    fiber_g: float
    is_verified: bool = False


class NutritionItemPatch(BaseModel):
    index: int = Field(ge=0)
    grams: float | None = Field(default=None, gt=0.0, le=5000.0)
    quantity: float | None = Field(default=None, gt=0.0, le=50.0)
    food_id: str | None = None


class NutritionLogUpdate(BaseModel):
    meal_type: MealType | None = None
    is_verified: bool | None = None
    items: list[ParsedFoodItem] | None = None
    item_patches: list[NutritionItemPatch] | None = None


class EnergyBurnLog(BaseModel):
    id: int | None = None
    date: str
    bmr_kcal: float
    neat_steps_kcal: float
    neat_baseline_kcal: float
    eat_workout_kcal: float
    tef_kcal: float
    wearable_override_kcal: float | None = None
    wearable_active_kcal: float | None = None
    wearable_coverage_hours: float | None = None
    total_estimated_burn_kcal: float
    adaptive_tdee_kcal: float | None = None
    blended_tdee_kcal: float
    uncertainty_pct: float
    is_calibrated: bool = False
    valid_calibration_days: int = 0
    steps_count: int = 0
    non_exercise_steps: int = 0
    source_method: str = "factorial_met"
    updated_at: str = ""


class WeightLog(BaseModel):
    id: int
    date: str
    raw_weight_kg: float
    ewma_trend_weight_kg: float
    created_at: str


class WeightLogCreate(BaseModel):
    date: str | None = None
    raw_weight_kg: float = Field(gt=30.0, le=300.0)


class Goal(BaseModel):
    id: int
    title: str
    metric_type: str
    target_value: float
    current_value: float
    deadline_date: str
    current_velocity: float
    required_velocity: float
    updated_at: str


class GoalCreate(BaseModel):
    title: str
    metric_type: str
    target_value: float
    current_value: float = 0.0
    deadline_date: str


class QuickLogRequest(BaseModel):
    text: str = Field(min_length=2, max_length=1000)
    timestamp: str | None = None  # optional ISO override; defaults to current UTC
    meal_type: MealType | None = None


class QuickLogResponse(BaseModel):
    raw_text: str
    parser_mode: Literal["llm", "deterministic"]
    created_events: list[LifeEvent]
    created_nutrition_logs: list[NutritionLog]
    updated_energy: EnergyBurnLog
    summary_message: str


class MobileUsageEvent(BaseModel):
    package_name: str
    app_label: str
    start_time: str
    end_time: str
    category: CategoryType | None = None
    idempotency_key: str | None = None


class MobileHealthConnectPayload(BaseModel):
    date: str  # YYYY-MM-DD local date
    steps_count: int | None = Field(default=None, ge=0)
    active_calories_burned_kcal: float | None = Field(default=None, ge=0.0)
    total_calories_burned_kcal: float | None = Field(default=None, ge=0.0)
    coverage_hours: float | None = Field(default=None, ge=0.0, le=24.0)
    sleep_start: str | None = None
    sleep_end: str | None = None
    workouts: list[dict[str, Any]] = Field(default_factory=list)
    idempotency_key: str | None = None


class MobileIngestRequest(BaseModel):
    device_id: str = "android-companion"
    usage_events: list[MobileUsageEvent] = Field(default_factory=list)
    health_connect: list[MobileHealthConnectPayload] = Field(default_factory=list)


class MobileIngestResponse(BaseModel):
    ingested_events: int
    skipped_duplicates: int
    updated_dates: list[str]


class CorrelationInsight(BaseModel):
    id: str
    title: str
    x_label: str
    y_label: str
    pearson_r: float | None
    spearman_rho: float | None
    sample_size: int
    strength_label: Literal["Insufficient Data", "Exploratory", "Moderate", "Consistent"]
    direction: Literal["positive", "negative", "neutral"]
    interpretation: str


class CorrelationsResponse(BaseModel):
    window_days: int
    computed_on_date: str
    insights: list[CorrelationInsight]


class SimulatorRequest(BaseModel):
    horizon_days: int = Field(default=90, ge=7, le=180)
    delta_kcal_day: float = Field(default=0.0, ge=-1200.0, le=1200.0)
    delta_workouts_week: float = Field(default=0.0, ge=-5.0, le=7.0)
    delta_late_screen_min: float = Field(default=0.0, ge=-180.0, le=120.0)
    delta_deep_work_min: float = Field(default=0.0, ge=-180.0, le=240.0)
    delta_bedtime_min: float = Field(default=0.0, ge=-120.0, le=120.0)
    workout_met: float = Field(default=6.0, ge=2.0, le=12.0)
    workout_duration_min: float = Field(default=45.0, ge=10.0, le=180.0)


class TrajectoryPoint(BaseModel):
    day_index: int
    date: str
    baseline_weight_kg: float
    projected_weight_kg: float
    projected_weight_low_kg: float
    projected_weight_high_kg: float
    projected_tdee_kcal: float
    cumulative_deep_work_hrs: float
    baseline_deep_work_hrs: float


class SimulatorResponse(BaseModel):
    horizon_days: int
    starting_weight_kg: float
    baseline_intake_kcal: float
    baseline_tdee_kcal: float
    projected_intake_kcal: float
    projected_tdee_day1_kcal: float
    day30_weight_kg: float
    day90_weight_kg: float
    day30_delta_kg: float
    day90_delta_kg: float
    projected_daily_deep_work_hrs: float
    projected_weekly_workouts: float
    uncertainty_pct: float
    future_note: str = ""
    points: list[TrajectoryPoint]


class DaylightHud(BaseModel):
    local_date: str
    current_local_time: str
    timezone: str
    wake_time_local: str
    target_sleep_time_local: str
    waking_hours_elapsed: float
    waking_hours_remaining: float
    total_waking_window_hours: float
    daylight_progress_pct: float
    is_past_bedtime: bool
    bedtime_overrun_minutes: int
    deep_work_minutes: float
    distraction_minutes: float
    deep_work_ratio_pct: float
    focus_target_minutes: float
    intake_kcal: float
    approx_burn_kcal: float
    net_balance_kcal: float
    protein_g: float
    target_protein_g: float
    routine_adherence_pct: float
    is_calibrated: bool
    uncertainty_pct: float


class DailyBrief(BaseModel):
    headline: str
    summary: str
    bullets: list[str]
    narrator_mode: Literal["template", "llm"]


class DashboardResponse(BaseModel):
    date: str
    profile: UserProfile
    hud: DaylightHud
    energy: EnergyBurnLog
    nutrition_logs: list[NutritionLog]
    timeline_events: list[LifeEvent]
    weight_history: list[WeightLog]
    goals: list[Goal]
    brief: DailyBrief
    telemetry_status: dict[str, Any]


class HealthStatus(BaseModel):
    status: str
    app_name: str = "My-Day"
    version: str = "0.2.0"
    python_version: str
    db_path: str
    timezone: str
    activitywatch_mode: Literal["live", "simulator"]
    total_events: int
    total_days_logged: int


class HealthPing(BaseModel):
    """Sub-5 ms liveness probe used by the frontend Live/Sandbox mode switch."""

    status: str = "ok"
    mode: str = "live"
    version: str = "0.2.0"
    app_name: str = "My-Day"
    auth_required: bool = False
    server_time_utc: str = ""


# ---------- Phase 4: AI OS command routing & Generative UI cards ----------

AiIntent = Literal["log", "simulate", "brief", "focus", "rule", "unknown"]
AiCardType = Literal["meal_activity", "trajectory_delta", "briefing", "focus_launch", "rule_diff", "none"]


class CitationTarget(BaseModel):
    kind: Literal["timeline", "app", "metric"] = "metric"
    category: CategoryType | None = None
    app: str | None = None


class MetricCitation(BaseModel):
    label: str
    value: str
    target: CitationTarget = Field(default_factory=CitationTarget)


class MealActivityItem(BaseModel):
    index: int = Field(ge=0)
    query_name: str
    matched_name: str
    grams: float = Field(ge=0.0)
    unit: str = "serving"
    quantity: float = Field(gt=0.0)
    kcal: float = Field(ge=0.0)
    protein_g: float = Field(ge=0.0)
    carbs_g: float = Field(ge=0.0)
    fat_g: float = Field(ge=0.0)
    confidence_label: str = "Estimated"
    source_dataset: str = "Heuristic"


class MealActivityCard(BaseModel):
    kind: Literal["meal_activity"] = "meal_activity"
    text: str
    meal_type: MealType = "snack"
    items: list[MealActivityItem] = Field(default_factory=list)
    totals: dict[str, float] = Field(default_factory=dict)
    workouts: list[dict[str, Any]] = Field(default_factory=list)


class TrajectoryDeltaCard(BaseModel):
    kind: Literal["trajectory_delta"] = "trajectory_delta"
    request: SimulatorRequest
    day30_weight_kg: float
    day90_weight_kg: float
    day30_delta_kg: float
    day90_delta_kg: float
    deep_work_gain_hrs: float
    projected_goal_date: str | None = None
    headline: str


class BriefingBullet(BaseModel):
    text: str
    citations: list[MetricCitation] = Field(default_factory=list)


class BriefingCard(BaseModel):
    kind: Literal["briefing"] = "briefing"
    headline: str
    bullets: list[BriefingBullet] = Field(default_factory=list)


class FocusLaunchCard(BaseModel):
    kind: Literal["focus_launch"] = "focus_launch"
    duration_min: int = Field(ge=1, le=480)
    label: str = "Deep work · protected block"


class RuleDiffLine(BaseModel):
    type: Literal["add", "remove", "context"]
    text: str


class RuleDiffCard(BaseModel):
    kind: Literal["rule_diff"] = "rule_diff"
    rule: dict[str, Any] = Field(default_factory=dict)
    yaml_after: str = ""
    diff: list[RuleDiffLine] = Field(default_factory=list)


AiCard = Annotated[
    Union[
        MealActivityCard,
        TrajectoryDeltaCard,
        BriefingCard,
        FocusLaunchCard,
        RuleDiffCard,
    ],
    Field(discriminator="kind"),
]


class AiCommandRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


class AiCommandResponse(BaseModel):
    intent: AiIntent
    message: str
    ui_card_type: AiCardType = "none"
    card_payload: AiCard | None = None
    citations: list[MetricCitation] = Field(default_factory=list)
    parser_mode: Literal["deterministic", "llm"] = "deterministic"


class FocusSessionRequest(BaseModel):
    duration_min: int = Field(ge=1, le=480)
    label: str = Field(default="Zen Focus session", max_length=120)
    started_at: str | None = None


class FocusSessionResponse(BaseModel):
    event: LifeEvent | None = None
    deep_work_minutes: float
    summary: str
