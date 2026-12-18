/**
 * In-memory implementation of the My-Day API surface for Web Sandbox Mode.
 *
 * The facade in `api/client.ts` swaps between this and the real fetch client, so every
 * existing view works unchanged: quick-log, gram edits, approvals, studio saves and the
 * Future Mirror simulator all mutate this deterministic store instead of SQLite.
 */

import type { ApiSurface } from "../api/client";
import type {
  AgentApproval,
  AgentAuditEntry,
  AgentModelConfig,
  AgentNotification,
  AiCard,
  AiCommandResponse,
  BriefingCard,
  CollectorStatus,
  CorrelationsResponse,
  DashboardResponse,
  FocusSessionResponse,
  FoodCatalogItem,
  Goal,
  InboxResponse,
  LifeEvent,
  MealActivityItem,
  MealType,
  MetricCitation,
  McpServerConfig,
  NutritionLog,
  ParsedFoodItem,
  PrivacyConfig,
  QuickLogResponse,
  RuleDiffCard,
  RuleTrigger,
  RulesConfig,
  SimulatorRequest,
  SimulatorResponse,
  SkillDefinition,
  StudioBrainResponse,
  TrajectoryDeltaCard,
  UserProfile,
  WeightLog,
} from "../types/chronos";
import {
  buildBrief,
  addDays,
  buildDay,
  buildFoodItem,
  buildHud,
  buildWeights,
  computeEnergy,
  findFood,
  FOODS,
  GOALS,
  localDateISO,
  localNowHHMM,
  PROFILE,
  projectSandbox,
  sandboxCorrelations,
  sumMealTotals,
  utcIso,
  type SandboxDay,
} from "./dataset";

const TODAY = localDateISO();
const DAY_MS = 86_400_000;

function diffDays(targetISO: string, baseISO: string): number {
  return Math.round((Date.parse(targetISO) - Date.parse(baseISO)) / DAY_MS);
}

/* ------------------------------------------------------------------ seed state */

const SKILLS: SkillDefinition[] = [
  {
    name: "morning-briefing",
    description: "Deliver a grounded morning daylight brief and trajectory focus check.",
    enabled: true,
    allowed_tools: ["get_today_summary", "get_energy_balance", "create_nudge"],
    default_autonomy: "L1_NOTIFY",
    instructions:
      "# Morning Briefing\n\n1. Read `get_today_summary` and `get_energy_balance`.\n2. Name the single highest-leverage block for today.\n3. Emit one calm nudge via `create_nudge`.",
  },
  {
    name: "distraction-shield",
    description: "Propose a focus reset block when distraction drift crosses the threshold.",
    enabled: true,
    allowed_tools: ["get_today_summary", "propose_schedule_adjustment"],
    default_autonomy: "L2_APPROVE",
    instructions:
      "# Distraction Shield\n\n1. Inspect recent distraction minutes.\n2. Propose a 25-minute reset block.\n3. Escalate to the user when autonomy is L2.",
  },
  {
    name: "nutrition-balance-coach",
    description: "Close the protein gap with a grounded IFCT/USDA suggestion.",
    enabled: true,
    allowed_tools: ["get_energy_balance", "log_quick_entry", "create_nudge"],
    default_autonomy: "L1_NOTIFY",
    instructions:
      "# Nutrition Balance Coach\n\n1. Compare protein vs. target.\n2. Suggest one food already in `data/food_db.json`.\n3. Never invent calories.",
  },
  {
    name: "trajectory-simulator",
    description: "Explain the 90-day trajectory using the deterministic projector only.",
    enabled: true,
    allowed_tools: ["simulate_trajectory", "get_correlations", "get_today_summary"],
    default_autonomy: "L2_APPROVE",
    instructions:
      "# Trajectory Simulator\n\n1. Run `simulate_trajectory` with the user's what-if.\n2. Quote only returned numbers.\n3. Propose an evening wind-down adjustment.",
  },
];

const RULES: RulesConfig = {
  autonomy_defaults: {
    default_level: "L1_NOTIFY",
    allow_auto_memory_append: false,
    allow_auto_quick_log: false,
  },
  quiet_hours: { enabled: true, start: "23:30", end: "06:30" },
  max_daily_agent_runs: 12,
  privacy: {
    blocked_apps: ["1password.exe", "bitwarden.exe", "keepass.exe", "incognito"],
    redacted_title_keywords: ["password", "bank", "otp", "private browsing", "secret"],
    privacy_pause_until: null,
  },
  triggers: [
    {
      id: "morning_briefing_cron",
      name: "Morning Daylight Briefing",
      enabled: true,
      condition: { type: "time_window", start_hhmm: "07:00", end_hhmm: "10:30", once_per_day: true },
      skill: "morning-briefing",
      autonomy: "L1_NOTIFY",
      cooldown_minutes: 720,
      description: "Deliver a grounded morning daylight brief once per morning.",
    },
    {
      id: "distraction_spike_guard",
      name: "Distraction Spike Shield",
      enabled: true,
      condition: { type: "distraction_minutes_recent", window_minutes: 60, threshold_minutes: 30 },
      skill: "distraction-shield",
      autonomy: "L2_APPROVE",
      cooldown_minutes: 90,
      description: "Trigger when recent distraction exceeds threshold; propose a focus reset.",
    },
    {
      id: "protein_deficit_nudge",
      name: "Afternoon Protein Check",
      enabled: true,
      condition: { type: "protein_pct_below_after_hour", after_hour_local: 16, min_protein_pct: 55 },
      skill: "nutrition-balance-coach",
      autonomy: "L1_NOTIFY",
      cooldown_minutes: 240,
      description: "Nudge after 16:00 if daily protein is below 55% of target.",
    },
    {
      id: "sleep_drift_alert",
      name: "Late-Night Screen & Wake Drift Guard",
      enabled: true,
      condition: { type: "wake_drift_minutes_gte", threshold_minutes: 35 },
      skill: "trajectory-simulator",
      autonomy: "L2_APPROVE",
      cooldown_minutes: 720,
      description: "Flag when morning wake drift >= 35 min.",
    },
    {
      id: "night_audit_cron",
      name: "Evening Behavioral & Energy Audit",
      enabled: true,
      condition: { type: "time_window", start_hhmm: "21:30", end_hhmm: "23:15", once_per_day: true },
      skill: "morning-briefing",
      autonomy: "L1_NOTIFY",
      cooldown_minutes: 720,
      description: "Summarize the completed day and tomorrow's leverage point.",
    },
  ],
};

const COLLECTORS: CollectorStatus[] = [
  {
    id: "activitywatch",
    name: "ActivityWatch (laptop windows)",
    enabled: true,
    interval_seconds: 60,
    last_sync_utc: new Date(Date.now() - 42_000).toISOString(),
    last_status: "live",
    last_ingested_count: 42,
    error_count: 0,
    last_error: null,
    config: { base_url: "http://localhost:5600" },
  },
  {
    id: "screenpipe",
    name: "Screenpipe (OCR context)",
    enabled: false,
    interval_seconds: 300,
    last_sync_utc: null,
    last_status: "idle",
    last_ingested_count: 0,
    error_count: 0,
    last_error: null,
    config: { base_url: "http://localhost:3030" },
  },
  {
    id: "android_companion",
    name: "Android Companion Sync",
    enabled: true,
    interval_seconds: 900,
    last_sync_utc: new Date(Date.now() - 640_000).toISOString(),
    last_status: "live",
    last_ingested_count: 18,
    error_count: 0,
    last_error: null,
    config: { transport: "usage_stats+health_connect" },
  },
  {
    id: "external_mcp",
    name: "External MCP Context (Calendar / GitHub)",
    enabled: false,
    interval_seconds: 1800,
    last_sync_utc: null,
    last_status: "idle",
    last_ingested_count: 0,
    error_count: 1,
    last_error: null,
    config: { servers: 2 },
  },
];

const USER_MD = `# USER.md — who this twin is for

- 22, male, 175 cm, cutting from 76 kg toward 70 kg.
- Wake target 06:45, sleep target 23:15 (Asia/Kolkata).
- Deep work target: 5 h/day, split into a 2.5 h morning block and a 2 h afternoon block.
- Protein target 134 g/day (IFCT 2017 staples + USDA for imported items).
- Distraction is almost always short-form video after 20:30 — that is the leverage point.
- Communication preference: quiet, specific, numbers first, zero motivational filler.
`;

const MEMORY_MD = `# Agent Behavioral Memory

- \`[${TODAY}]\` Cutting late Instagram sessions by 45 min correlates with earlier wake-ups in this window.
- \`[${TODAY}]\` Protein under 110 g on a training day predicts a weaker afternoon focus block.
- \`[${TODAY}]\` Badminton evenings produce the highest next-morning deep work of any workout type.
`;

const MODEL: AgentModelConfig = {
  provider: "openai",
  model_name: "gpt-4o-mini",
  base_url: "https://api.openai.com/v1",
  api_key: "",
};

const MCP_SERVERS: McpServerConfig[] = [
  {
    id: "calendar",
    name: "Local Calendar",
    enabled: true,
    transport: "stdio",
    command: "python",
    args: ["-m", "backend.mcp_calendar"],
    category: "productivity",
    description: "Read-only calendar context for college blocks.",
  },
  {
    id: "github",
    name: "GitHub Activity",
    enabled: false,
    transport: "streamable-http",
    url: "http://127.0.0.1:8002/mcp",
    category: "engineering",
    description: "Commit + PR context for deep work attribution.",
  },
];

/**
 * The mutable sandbox state. Kept in one object so the browser vault can snapshot it
 * to IndexedDB and hydrate it back without touching individual mutation sites.
 */
export interface SandboxState {
  profile: UserProfile;
  days: Map<string, SandboxDay>;
  weights: WeightLog[];
  goals: Goal[];
  privacy: PrivacyConfig;
  collectors: CollectorStatus[];
  rules: RulesConfig;
  userMd: string;
  memoryMd: string;
  model: AgentModelConfig;
  mcpServers: McpServerConfig[];
  skills: SkillDefinition[];
  notifications: AgentNotification[];
  approvals: AgentApproval[];
  audit: AgentAuditEntry[];
  nextId: number;
}

export type VaultSnapshot = Omit<SandboxState, "days"> & {
  days: Map<string, SandboxDay>;
};

let sampleLoaded = false;

const state: SandboxState = {
  profile: { ...PROFILE } as UserProfile,
  days: new Map<string, SandboxDay>(),
  weights: [] as WeightLog[],  goals: GOALS.map((g) => ({ ...g })) as Goal[],
  privacy: { ...RULES.privacy! } as PrivacyConfig,
  collectors: COLLECTORS.map((c) => ({ ...c })),
  rules: RULES,
  userMd: USER_MD,
  memoryMd: MEMORY_MD,
  model: { ...MODEL },
  mcpServers: MCP_SERVERS.map((m) => ({ ...m })),
  skills: SKILLS.map((s) => ({ ...s })),
  notifications: [] as AgentNotification[],
  approvals: [] as AgentApproval[],
  audit: [] as AgentAuditEntry[],
  nextId: 90_000,
};



/** Deep-enough copy of the live state for the vault to serialize. */
export function getSnapshot(): SandboxState {
  const days = new Map<string, SandboxDay>();
  for (const [date, day] of state.days) {
    days.set(date, {
      ...day,
      events: day.events.map((e) => ({ ...e, metadata: { ...e.metadata } })),
      meals: day.meals.map((m) => ({ ...m, items: m.items.map((i) => ({ ...i })) })),
      energy: { ...day.energy },
      workout: day.workout ? { ...day.workout } : null,
    });
  }
  return {
    ...state,
    days,
    weights: state.weights.map((w) => ({ ...w })),
    goals: state.goals.map((g) => ({ ...g })),
    collectors: state.collectors.map((c) => ({ ...c })),
    mcpServers: state.mcpServers.map((m) => ({ ...m })),
    skills: state.skills.map((s) => ({ ...s })),
    notifications: state.notifications.map((n) => ({ ...n })),
    approvals: state.approvals.map((a) => ({ ...a })),
    audit: state.audit.map((a) => ({ ...a })),
  };
}

/** Freshly-seeded state (used when the vault is empty or wiped). */
export function emptySnapshot(): SandboxState {
  sampleLoaded = false;
  const fresh: SandboxState = {
    profile: { ...PROFILE },
    days: new Map(),
    weights: buildWeights(),
    goals: GOALS.map((g) => ({ ...g })),
    privacy: { ...RULES.privacy! },
    collectors: COLLECTORS.map((c) => ({ ...c })),
    rules: RULES,
    userMd: USER_MD,
    memoryMd: MEMORY_MD,
    model: { ...MODEL },
    mcpServers: MCP_SERVERS.map((m) => ({ ...m })),
    skills: SKILLS.map((s) => ({ ...s })),
    notifications: [],
    approvals: [],
    audit: [],
    nextId: 90_000,
  };
  return fresh;
}

/** Replace the live state from a vault snapshot (hydration / wipe reset). */
export function applySnapshot(snap: SandboxState): void {
  state.profile = { ...snap.profile };
  state.days = snap.days;
  state.weights = snap.weights;
  state.goals = snap.goals;
  state.privacy = { ...snap.privacy };
  state.collectors = snap.collectors;
  state.rules = snap.rules;
  state.userMd = snap.userMd;
  state.memoryMd = snap.memoryMd;
  state.model = { ...snap.model };
  state.mcpServers = snap.mcpServers;
  state.skills = snap.skills;
  state.notifications = snap.notifications;
  state.approvals = snap.approvals;
  state.audit = snap.audit;
  state.nextId = snap.nextId;
}

function seedInbox(): void {
  const stamp = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
  state.notifications = [
    {
      id: 1,
      rule_id: "morning_briefing_cron",
      skill_name: "morning-briefing",
      title: "Morning brief · 2.5 h block protected",
      body: "Your 08:10–10:40 block is the highest-leverage window today. Protein is the weak leg so far.",
      severity: "info",
      is_read: 0,
      metadata_json: "{}",
      created_at: stamp(96),
    },
    {
      id: 2,
      rule_id: "protein_deficit_nudge",
      skill_name: "nutrition-balance-coach",
      title: "Protein at 62% of target",
      body: "Add paneer or curd to dinner to close the remaining ~50 g gap.",
      severity: "info",
      is_read: 0,
      metadata_json: "{}",
      created_at: stamp(48),
    },
    {
      id: 3,
      rule_id: "night_audit_cron",
      skill_name: "morning-briefing",
      title: "Yesterday's audit is ready",
      body: "Deep work ratio 71%, distraction drift concentrated after 20:30.",
      severity: "info",
      is_read: 1,
      metadata_json: "{}",
      created_at: stamp(700),
    },
  ];

  state.approvals = [
    {
      id: 1,
      rule_id: "distraction_spike_guard",
      skill_name: "distraction-shield",
      tool_name: "propose_schedule_adjustment",
      summary: "Insert a 25-minute focus reset block at 16:40",
      reasoning:
        "Recent 60-minute window shows 34 minutes of distraction drift, above the 30-minute rule threshold.",
      payload_json: JSON.stringify({
        label: "Focus reset",
        category: "deep_work",
        duration_min: 25,
      }),
      status: "pending",
      decision_note: null,
      created_at: stamp(22),
      resolved_at: null,
    },
    {
      id: 2,
      rule_id: "sleep_drift_alert",
      skill_name: "trajectory-simulator",
      tool_name: "propose_schedule_adjustment",
      summary: "Move wind-down 30 minutes earlier tonight",
      reasoning:
        "Wake drift is +41 minutes against target and the 90-day projection improves with an earlier bedtime.",
      payload_json: JSON.stringify({
        label: "Wind-down",
        category: "routine",
        window: "22:45",
      }),
      status: "pending",
      decision_note: null,
      created_at: stamp(140),
      resolved_at: null,
    },
  ];

  state.audit = [
    {
      id: 1,
      trigger_id: "morning_briefing_cron",
      trigger_source: "scheduler",
      skill_name: "morning-briefing",
      autonomy_level: "L1_NOTIFY",
      model_provider: "openai",
      model_name: "gpt-4o-mini",
      tool_calls_json: JSON.stringify(["get_today_summary", "create_nudge"]),
      decision: "notified",
      token_estimate: 820,
      details: "Morning brief delivered.",
      local_date: TODAY,
      created_at: stamp(96),
    },
    {
      id: 2,
      trigger_id: "distraction_spike_guard",
      trigger_source: "scheduler",
      skill_name: "distraction-shield",
      autonomy_level: "L2_APPROVE",
      model_provider: "openai",
      model_name: "gpt-4o-mini",
      tool_calls_json: JSON.stringify(["propose_schedule_adjustment"]),
      decision: "pending_approval",
      token_estimate: 640,
      details: "Queued focus reset for review.",
      local_date: TODAY,
      created_at: stamp(22),
    },
  ];
}

export { recomputeDay };

/* ------------------------------------------------------------------ day access */

function emptyDay(dateISO: string): SandboxDay {
  const offset = diffDays(dateISO, TODAY);
  return {
    date: dateISO,
    events: [],
    meals: [],
    energy: computeEnergy(dateISO, [], 0, 0, offset),
    steps: 0,
    workout: null,
  };
}

function dayFor(dateISO: string): SandboxDay {
  const cached = state.days.get(dateISO);
  if (cached) return cached;
  const offset = diffDays(dateISO, TODAY);
  const day = sampleLoaded && offset >= -13 && offset <= 0 ? buildDay(offset) : emptyDay(dateISO);
  state.days.set(dateISO, day);
  return day;
}

/**
 * One-click "Load 14-day sample data": fills the vault with the deterministic
 * demo history (14 days of logs, weights, inbox) alongside the quick-log starter.
 * The vault starts empty until this is called or the user logs their own entries.
 */
export function loadSampleData(): void {
  sampleLoaded = true;
  state.weights = buildWeights();
  for (let offset = -13; offset <= 0; offset++) dayFor(addDays(TODAY, offset));
  seedInbox();
}

function recomputeDay(day: SandboxDay, todayISO: string = TODAY): void {
  const offset = diffDays(day.date, todayISO);
  const workoutNet = day.events
    .filter((e) => e.category === "workout")
    .reduce((s, e) => {
      const net = e.metadata.net_kcal;
      return s + (typeof net === "number" ? net : 0);
    }, 0);
  day.energy = computeEnergy(day.date, day.meals, day.steps, workoutNet, offset);
  day.workout = workoutNet
    ? { label: "Logged workout", net_kcal: Math.round(workoutNet), duration_min: 0 }
    : null;
}

function nextId(): number {
  state.nextId += 1;
  return state.nextId;
}

/* ------------------------------------------------------------------ parsing */

interface ParsedChunk {
  items: { foodId: string; qty: number }[];
  workouts: { label: string; duration_min: number; net_kcal: number }[];
  wakeHHMM: string | null;
  weightKg: number | null;
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

export function parseSandboxText(raw: string): ParsedChunk {
  const text = raw.toLowerCase();
  const out: ParsedChunk = { items: [], workouts: [], wakeHHMM: null, weightKg: null };

  const wake = text.match(/woke up at (\d{1,2})[:.]?(\d{2})?/);
  if (wake) {
    out.wakeHHMM = `${wake[1].padStart(2, "0")}:${(wake[2] || "00").padStart(2, "0")}`;
  }

  const weight = text.match(/(\d{2}(?:\.\d)?)\s?kg/);
  if (weight) out.weightKg = Number(weight[1]);

  const workoutRe =
    /(walk(?:ed|ing)?|run(?:ning)?|jog(?:ged|ging)?|gym|lift(?:ed|ing)?|weight training|badminton|cricket|cycl(?:e|ing)|yoga|swim(?:ming)?)[^.,;]*?(\d{2,3})\s?(?:min|mins|minutes|m)\b/g;
  for (const m of text.matchAll(workoutRe)) {
    const activity = m[1];
    const mins = Number(m[2]);
    const met = activity.startsWith("run") || activity.startsWith("jog") ? 8.3
      : activity.includes("badminton") ? 5.5
      : activity.includes("walk") ? 4.3
      : activity.includes("cycl") ? 6.8
      : activity.includes("swim") ? 7.0
      : activity.includes("yoga") ? 2.8
      : 5.0;
    out.workouts.push({
      label: `${activity.charAt(0).toUpperCase()}${activity.slice(1)} (${mins}m)`,
      duration_min: mins,
      net_kcal: Math.round(Math.max(0, met - 1) * PROFILE.weight_kg * (mins / 60)),
    });
  }

  const chunks = raw
    .toLowerCase()
    .replace(/\bwoke up at [^.,;]*/g, " ")
    .replace(/(?:walk(?:ed|ing)?|run(?:ning)?|jog(?:ged|ging)?|gym|lift(?:ed|ing)?|weight training|badminton|cricket|cycl(?:e|ing)|yoga|swim(?:ming)?)[^.,;]*/g, " ")
    .replace(/\b(?:i|ate|had|drank|logged|today|and|with|plus|for|of|my|the|at|then|also|about|around)\b/g, " ")
    .split(/[,;.]+/);

  for (const chunk of chunks) {
    const food = findFood(chunk);
    if (!food) continue;
    const numMatch = chunk.match(/(\d+(?:\.\d+)?)/);
    let qty = numMatch ? Number(numMatch[1]) : 1;
    if (!numMatch) {
      for (const [word, val] of Object.entries(NUMBER_WORDS)) {
        if (new RegExp(`\\b${word}\\b`).test(chunk)) {
          qty = val;
          break;
        }
      }
    }
    const gramsMatch = chunk.match(/(\d{2,4})\s?g\b/);
    const effectiveQty = gramsMatch ? Number(gramsMatch[1]) / food.servingG : qty;
    if (out.items.some((i) => i.foodId === food.id)) continue;
    out.items.push({ foodId: food.id, qty: Math.max(0.25, Math.round(effectiveQty * 100) / 100) });
  }

  return out;
}

function inferMealType(): MealType {
  const hh = Number(localNowHHMM().slice(0, 2));
  if (hh >= 5 && hh < 11) return "breakfast";
  if (hh >= 11 && hh < 16) return "lunch";
  if (hh >= 19 && hh <= 23) return "dinner";
  return "snack";
}

/* ------------------------------------------------------------------ builders */

function buildDashboard(dateISO: string): DashboardResponse {
  const day = dayFor(dateISO);
  const hud = buildHud(day);
  return {
    date: dateISO,
    profile: state.profile,
    hud,
    energy: day.energy,
    nutrition_logs: [...day.meals].sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    timeline_events: [...day.events].sort((a, b) => a.start_time.localeCompare(b.start_time)),
    weight_history: state.weights,
    goals: state.goals,
    brief: buildBrief(hud, day.energy),
    telemetry_status: {
      mode: "simulator",
      activitywatch_url: "sandbox://in-memory",
      last_sync_utc: new Date(Date.now() - 42_000).toISOString(),
      last_ingested_count: 42,
    },
  };
}

function totalsFor(items: ParsedFoodItem[]) {
  const t = sumMealTotals(items);
  return {
    kcal: Math.round(t.kcal),
    protein_g: Math.round(t.protein_g * 10) / 10,
    carbs_g: Math.round(t.carbs_g * 10) / 10,
    fat_g: Math.round(t.fat_g * 10) / 10,
  };
}

function buildMealItems(chunk: ParsedChunk): ParsedFoodItem[] {
  return chunk.items
    .map((it) => {
      const food = FOODS.find((f) => f.id === it.foodId);
      return food ? buildFoodItem(food, it.qty) : null;
    })
    .filter((x): x is ParsedFoodItem => x !== null);
}

function createMealLog(
  dateISO: string,
  mealType: MealType,
  rawText: string,
  items: ParsedFoodItem[]
): { log: NutritionLog; event: LifeEvent } {
  const id = nextId();
  const now = new Date();
  const totals = sumMealTotals(items);
  const label = `${mealType[0].toUpperCase()}${mealType.slice(1)} · ${items
    .map((i) => i.matched_name.split(",")[0])
    .slice(0, 2)
    .join(", ")}`;
  const event: LifeEvent = {
    id,
    dedup_key: `sb-live-${id}`,
    start_time: now.toISOString(),
    end_time: new Date(now.getTime() + 25 * 60_000).toISOString(),
    duration_sec: 1500,
    source: "quick_log",
    category: "meal",
    label,
    cognitive_load: 0,
    metadata: { total_kcal: Math.round(totals.kcal), meal_type: mealType },
  };
  const log: NutritionLog = {
    id,
    event_id: id,
    timestamp: now.toISOString(),
    local_date: dateISO,
    meal_type: mealType,
    raw_text: rawText,
    items,
    total_kcal: Math.round(totals.kcal),
    protein_g: Math.round(totals.protein_g * 10) / 10,
    carbs_g: Math.round(totals.carbs_g * 10) / 10,
    fat_g: Math.round(totals.fat_g * 10) / 10,
    fiber_g: Math.round(totals.fiber_g * 10) / 10,
    is_verified: false,
  };
  return { log, event };
}

/* ------------------------------------------------------------------ AI routing */

const HELP_MESSAGE =
  "Try `/log 2 idli, sambar and 1 boiled egg`, `/simulate cut Instagram by 45 min`, `/brief`, `/focus 45m`, or `/rule if I use Instagram more than 45 min, ask me before continuing`.";

function citationsFromDashboard(dash: DashboardResponse): MetricCitation[] {
  return [
    {
      label: "Deep Work",
      value: `${(dash.hud.deep_work_minutes / 60).toFixed(1)}h`,
      target: { kind: "timeline", category: "deep_work" },
    },
    {
      label: "Distraction",
      value: `${Math.round(dash.hud.distraction_minutes)}m`,
      target: { kind: "timeline", category: "distraction" },
    },
    {
      label: "Intake",
      value: `${Math.round(dash.hud.intake_kcal)} kcal`,
      target: { kind: "app", app: "fuel" },
    },
    {
      label: "Burn",
      value: `${Math.round(dash.energy.total_estimated_burn_kcal)} kcal`,
      target: { kind: "app", app: "fuel" },
    },
    {
      label: "Daylight",
      value: `${dash.hud.waking_hours_remaining.toFixed(1)}h left`,
      target: { kind: "app", app: "today" },
    },
  ];
}

function ruleFromText(text: string): RuleTrigger {
  const lower = text.toLowerCase();
  const minutes = lower.match(/(\d{2,3})\s?(?:min|mins|minutes)/);
  const isInstagram = /instagram|insta|reels/.test(lower);
  const isYoutube = /youtube|shorts/.test(lower);
  const isLate = /late|midnight|bed|sleep/.test(lower);
  const threshold = minutes ? Number(minutes[1]) : isLate ? 30 : 45;
  const appName = isInstagram ? "Instagram" : isYoutube ? "YouTube" : "short-form video";
  const wantsApproval = /ask me|approve|check with me|confirm/.test(lower);

  if (isLate) {
    return {
      id: `late_screen_${threshold}m`,
      name: `Wind-down guard · ${threshold}m late screen`,
      enabled: true,
      condition: { type: "wake_drift_minutes_gte", threshold_minutes: threshold },
      skill: "trajectory-simulator",
      autonomy: wantsApproval ? "L2_APPROVE" : "L1_NOTIFY",
      cooldown_minutes: 720,
      description: `Notify when wake drift passes ${threshold} min after late ${appName.toLowerCase()} use.`,
    };
  }

  return {
    id: `${isInstagram ? "instagram" : isYoutube ? "youtube" : "distraction"}_limit_${threshold}m`,
    name: `${appName} limit · ${threshold}m/hour`,
    enabled: true,
    condition: { type: "distraction_minutes_recent", window_minutes: 60, threshold_minutes: threshold },
    skill: "distraction-shield",
    autonomy: wantsApproval ? "L2_APPROVE" : "L1_NOTIFY",
    cooldown_minutes: 90,
    description: `Trigger when ${appName.toLowerCase()} passes ${threshold} min in a rolling hour.`,
  };
}

function ruleYaml(rule: RuleTrigger): string {
  return [
    `  - id: ${rule.id}`,
    `    name: ${rule.name}`,
    `    enabled: ${rule.enabled}`,
    "    condition:",
    ...Object.entries(rule.condition).map(
      ([k, v]) => `      ${k}: ${typeof v === "string" ? `"${v}"` : String(v)}`
    ),
    `    skill: ${rule.skill}`,
    `    autonomy: ${rule.autonomy}`,
    `    cooldown_minutes: ${rule.cooldown_minutes}`,
  ].join("\n");
}

function aiCommand(text: string): AiCommandResponse {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  const dash = buildDashboard(TODAY);

  if (/^\/(log|eat|ate)\b/.test(lower) || /\b(ate|had|drank|walked|ran|logged)\b/.test(lower)) {
    const parsed = parseSandboxText(trimmed.replace(/^\/log\s*/i, ""));
    const items = buildMealItems(parsed);
    if (items.length === 0 && parsed.workouts.length === 0) {
      return {
        intent: "log",
        message: "I could not ground any food or workout in that sentence yet. Name the item and quantity, e.g. `2 idli and 1 boiled egg`.",
        ui_card_type: "none",
        card_payload: null,
        citations: [],
        parser_mode: "deterministic",
      };
    }
    const mealType = inferMealType();
    const cardItems: MealActivityItem[] = items.map((it, index) => ({
      index,
      query_name: it.query_name,
      matched_name: it.matched_name,
      grams: it.grams,
      unit: it.unit,
      quantity: it.quantity,
      kcal: it.kcal,
      protein_g: it.protein_g,
      carbs_g: it.carbs_g,
      fat_g: it.fat_g,
      confidence_label: it.confidence_label,
      source_dataset: it.source_dataset,
    }));
    const card: AiCard = {
      kind: "meal_activity",
      text: trimmed,
      meal_type: mealType,
      items: cardItems,
      totals: totalsFor(items),
      workouts: parsed.workouts.map((w) => ({
        label: w.label,
        duration_min: w.duration_min,
        net_kcal: w.net_kcal,
      })),
    };
    return {
      intent: "log",
      message: `Parsed ${items.length} food item${items.length === 1 ? "" : "s"}${
        parsed.workouts.length ? ` and ${parsed.workouts.length} workout` : ""
      }. Adjust grams, then save.`,
      ui_card_type: "meal_activity",
      card_payload: card,
      citations: [
        {
          label: "Today so far",
          value: `${Math.round(dash.hud.intake_kcal)} kcal`,
          target: { kind: "app", app: "fuel" },
        },
      ],
      parser_mode: "deterministic",
    };
  }

  if (/^\/simulate\b/.test(lower) || /what if|what-if|simulate|could i/.test(lower)) {
    const cut = lower.match(/(?:cut|reduce|drop|by|less)\D{0,12}(\d{2,3})/);
    const lateScreen = lower.match(/(instagram|phone|screen|youtube|reels)/);
    const deltaLate = cut ? -Math.min(120, Number(cut[1])) : lateScreen ? -30 : 0;
    const workoutGain = /workout|gym|lift/.test(lower) ? 1 : 0;
    const req: SimulatorRequest = {
      horizon_days: 90,
      delta_kcal_day: /calorie|kcal|deficit/.test(lower) && cut ? -Math.min(600, Number(cut[1])) : 0,
      delta_workouts_week: workoutGain,
      delta_late_screen_min: deltaLate,
      delta_deep_work_min: /deep work|focus/.test(lower) ? 20 : 0,
    };
    const sim = projectSandbox({
      startDate: TODAY,
      startWeightKg: state.weights[state.weights.length - 1]?.ewma_trend_weight_kg ?? PROFILE.weight_kg,
      baselineIntakeKcal: dash.hud.intake_kcal || 2150,
      baselineTdeeKcal: dash.energy.blended_tdee_kcal,
      baselineDeepWorkHrs: dash.hud.deep_work_minutes / 60 || 4.2,
      baselineWorkoutsWeek: 3.2,
      uncertaintyPct: dash.energy.uncertainty_pct,
      req,
    });
    const targetKg = state.goals[0]?.target_value ?? 70;
    const goalPoint = sim.points.find((p) => p.projected_weight_kg <= targetKg);
    const gain =
      (sim.points[sim.points.length - 1]?.cumulative_deep_work_hrs ?? 0) -
      (sim.points[sim.points.length - 1]?.baseline_deep_work_hrs ?? 0);
    const card: TrajectoryDeltaCard = {
      kind: "trajectory_delta",
      request: req,
      day30_weight_kg: sim.day30_weight_kg,
      day90_weight_kg: sim.day90_weight_kg,
      day30_delta_kg: sim.day30_delta_kg,
      day90_delta_kg: sim.day90_delta_kg,
      deep_work_gain_hrs: Math.round(gain * 10) / 10,
      projected_goal_date: goalPoint?.date ?? null,
      headline: cut
        ? `Cutting ${Math.abs(deltaLate)} min of late screen time moves day 90 to ${sim.day90_weight_kg.toFixed(1)} kg.`
        : `Baseline holds at ${sim.day90_weight_kg.toFixed(1)} kg by day 90.`,
    };
    return {
      intent: "simulate",
      message: card.headline,
      ui_card_type: "trajectory_delta",
      card_payload: card,
      citations: [
        {
          label: "Baseline Burn",
          value: `${Math.round(dash.energy.blended_tdee_kcal)} kcal`,
          target: { kind: "app", app: "fuel" },
        },
      ],
      parser_mode: "deterministic",
    };
  }

  if (/^\/(brief|status|today)\b/.test(lower) || /how am i doing|brief me|status/.test(lower)) {
    const deep = (dash.hud.deep_work_minutes / 60).toFixed(1);
    const card: BriefingCard = {
      kind: "briefing",
      headline: dash.brief.headline,
      bullets: [
        {
          text: `Deep work stands at ${deep}h against a ${(dash.hud.focus_target_minutes / 60).toFixed(1)}h target.`,
          citations: [
            { label: "Deep Work", value: `${deep}h`, target: { kind: "timeline", category: "deep_work" } },
          ],
        },
        {
          text: `Distraction drift is ${Math.round(dash.hud.distraction_minutes)}m, mostly after 20:30.`,
          citations: [
            {
              label: "Distraction",
              value: `${Math.round(dash.hud.distraction_minutes)}m`,
              target: { kind: "timeline", category: "distraction" },
            },
          ],
        },
        {
          text: `Intake ${Math.round(dash.hud.intake_kcal)} kcal vs. burn ${Math.round(dash.energy.total_estimated_burn_kcal)} kcal.`,
          citations: [
            {
              label: "Intake",
              value: `${Math.round(dash.hud.intake_kcal)} kcal`,
              target: { kind: "app", app: "fuel" },
            },
          ],
        },
      ],
    };
    return {
      intent: "brief",
      message: dash.brief.summary,
      ui_card_type: "briefing",
      card_payload: card,
      citations: citationsFromDashboard(dash),
      parser_mode: "deterministic",
    };
  }

  if (/^\/focus\b/.test(lower) || /\bfocus (?:for|session|mode)\b/.test(lower)) {
    const mins = lower.match(/(\d{2,3})\s?(?:m|min|mins|minutes)?/);
    const duration = mins ? Math.min(180, Math.max(5, Number(mins[1]))) : 45;
    return {
      intent: "focus",
      message: `Starting a ${duration}-minute Zen Focus block. Distraction shield armed for the session.`,
      ui_card_type: "focus_launch",
      card_payload: {
        kind: "focus_launch",
        duration_min: duration,
        label: "Deep work · protected block",
      },
      citations: [],
      parser_mode: "deterministic",
    };
  }

  if (/^\/rule\b/.test(lower) || /^if i\b/.test(lower) || /rule for/.test(lower)) {
    const rule = ruleFromText(trimmed.replace(/^\/rule\s*/i, ""));
    const yaml = ruleYaml(rule);
    const card: RuleDiffCard = {
      kind: "rule_diff",
      rule,
      yaml_after: yaml,
      diff: [
        { type: "context", text: "triggers:" },
        ...yaml.split("\n").map((line) => ({ type: "add" as const, text: line })),
      ],
    };
    return {
      intent: "rule",
      message: `Prepared a new ${rule.autonomy === "L2_APPROVE" ? "L2 Ask Me" : "L1 Notify"} rule. Review the YAML diff before saving.`,
      ui_card_type: "rule_diff",
      card_payload: card,
      citations: [],
      parser_mode: "deterministic",
    };
  }

  return {
    intent: "unknown",
    message: HELP_MESSAGE,
    ui_card_type: "none",
    card_payload: null,
    citations: citationsFromDashboard(dash),
    parser_mode: "deterministic",
  };
}

/* ------------------------------------------------------------------ API surface */

function publicModelConfig(cfg: AgentModelConfig): AgentModelConfig {
  const key = (cfg.api_key || "").trim();
  return {
    provider: cfg.provider,
    model_name: cfg.model_name,
    base_url: cfg.base_url,
    api_key: "",
    has_api_key: Boolean(key),
    api_key_masked: key ? (key.length <= 4 ? "••••" : `••••${key.slice(-4)}`) : "",
  };
}

export const sandboxApi: ApiSurface = {
  async ping() {
    return { status: "ok", mode: "sandbox", version: "0.2.0", app_name: "My-Day" };
  },

  async getDashboard(date?: string) {
    return buildDashboard(date || TODAY);
  },

  async submitQuickLog(text: string): Promise<QuickLogResponse> {
    const parsed = parseSandboxText(text);
    const dateISO = TODAY;
    const day = dayFor(dateISO);
    const items = buildMealItems(parsed);
    const createdNutrition: NutritionLog[] = [];
    const createdEvents: LifeEvent[] = [];
    const parts: string[] = [];

    if (parsed.wakeHHMM) {
      const id = nextId();
      const event: LifeEvent = {
        id,
        dedup_key: `sb-wake-${id}`,
        start_time: utcIso(dateISO, parsed.wakeHHMM),
        end_time: utcIso(dateISO, parsed.wakeHHMM),
        duration_sec: 600,
        source: "quick_log",
        category: "routine",
        label: `Woke up at ${parsed.wakeHHMM}`,
        cognitive_load: 0,
        metadata: { routine_type: "wake", time_local: parsed.wakeHHMM },
      };
      day.events.push(event);
      createdEvents.push(event);
      parts.push(`wake @ ${parsed.wakeHHMM}`);
    }

    if (items.length > 0) {
      const { log, event } = createMealLog(dateISO, inferMealType(), text, items);
      day.meals.push(log);
      day.events.push(event);
      createdNutrition.push(log);
      createdEvents.push(event);
      parts.push(`${log.meal_type} (${log.total_kcal} kcal)`);
    }

    for (const w of parsed.workouts) {
      const id = nextId();
      const now = new Date();
      const event: LifeEvent = {
        id,
        dedup_key: `sb-workout-${id}`,
        start_time: new Date(now.getTime() - w.duration_min * 60_000).toISOString(),
        end_time: now.toISOString(),
        duration_sec: w.duration_min * 60,
        source: "quick_log",
        category: "workout",
        label: w.label,
        cognitive_load: 1,
        metadata: { met: 5.5, is_exercise: true, net_kcal: w.net_kcal },
      };
      day.events.push(event);
      createdEvents.push(event);
      parts.push(`${w.label} (~${w.net_kcal} net kcal)`);
    }

    if (parsed.weightKg) {
      await sandboxApi.logWeight(parsed.weightKg, dateISO);
      parts.push(`weight ${parsed.weightKg.toFixed(1)} kg`);
    }

    recomputeDay(day);

    return {
      raw_text: text,
      parser_mode: "deterministic",
      created_events: createdEvents,
      created_nutrition_logs: createdNutrition,
      updated_energy: day.energy,
      summary_message: parts.length ? `Logged: ${parts.join(" · ")}` : "No structured items detected.",
    };
  },

  async aiCommand(text: string) {
    return aiCommand(text);
  },

  async logFocusSession(payload): Promise<FocusSessionResponse> {
    const day = dayFor(TODAY);
    const id = nextId();
    const now = new Date();
    const duration = Math.max(1, Math.round(payload.duration_min));
    const event: LifeEvent = {
      id,
      dedup_key: `sb-focus-${id}`,
      start_time: new Date(now.getTime() - duration * 60_000).toISOString(),
      end_time: now.toISOString(),
      duration_sec: duration * 60,
      source: "quick_log",
      category: "deep_work",
      label: payload.label || "Zen Focus session",
      cognitive_load: 2,
      metadata: { logged_via: "zen_focus" },
    };
    day.events.push(event);
    recomputeDay(day);
    return {
      event,
      deep_work_minutes: Math.round(buildHud(day).deep_work_minutes),
      summary: `Logged ${duration}m of protected deep work into today's life stream.`,
    };
  },

  async patchNutritionItem(logId, payload) {
    const day = dayFor(TODAY);
    const log = day.meals.find((m) => m.id === logId);
    if (!log) throw new Error("Nutrition log not found");
    if (payload.item_patches) {
      for (const patch of payload.item_patches) {
        const item = log.items[patch.index];
        if (!item) continue;
        if (patch.food_id) {
          const food = FOODS.find((f) => f.id === patch.food_id);
          if (food) {
            const rebuilt = buildFoodItem(food, item.quantity);
            log.items[patch.index] = rebuilt;
            continue;
          }
        }
        if (patch.grams && item.grams > 0) {
          const factor = patch.grams / item.grams;
          log.items[patch.index] = {
            ...item,
            grams: Math.round(patch.grams),
            kcal: Math.round(item.kcal * factor * 10) / 10,
            protein_g: Math.round(item.protein_g * factor * 10) / 10,
            carbs_g: Math.round(item.carbs_g * factor * 10) / 10,
            fat_g: Math.round(item.fat_g * factor * 10) / 10,
            fiber_g: Math.round(item.fiber_g * factor * 10) / 10,
          };
        }
      }
    }
    if (payload.is_verified !== undefined) log.is_verified = payload.is_verified;
    const totals = sumMealTotals(log.items);
    log.total_kcal = Math.round(totals.kcal);
    log.protein_g = Math.round(totals.protein_g * 10) / 10;
    log.carbs_g = Math.round(totals.carbs_g * 10) / 10;
    log.fat_g = Math.round(totals.fat_g * 10) / 10;
    log.fiber_g = Math.round(totals.fiber_g * 10) / 10;
    const ev = day.events.find((e) => e.id === log.event_id);
    if (ev) ev.metadata = { ...ev.metadata, total_kcal: log.total_kcal };
    recomputeDay(day);
    return { ...log };
  },

  async deleteNutritionLog(logId) {
    const day = dayFor(TODAY);
    day.meals = day.meals.filter((m) => m.id !== logId);
    day.events = day.events.filter((e) => e.id !== logId);
    recomputeDay(day);
    return { deleted: true };
  },

  async deleteEvent(eventId) {
    const day = dayFor(TODAY);
    day.events = day.events.filter((e) => e.id !== eventId);
    day.meals = day.meals.filter((m) => m.event_id !== eventId);
    recomputeDay(day);
    return { deleted: true };
  },

  async updateEvent(eventId, patch) {
    const day = dayFor(TODAY);
    const event = day.events.find((e) => e.id === eventId);
    if (!event) throw new Error("Life event not found");
    if (patch.category) event.category = patch.category;
    if (patch.label) event.label = patch.label;
    recomputeDay(day);
    return { ...event };
  },

  async logWeight(raw_weight_kg: number, date?: string) {
    const dayISO = date || TODAY;
    let ewma = raw_weight_kg;
    const existing = state.weights.filter((w) => w.date !== dayISO);
    const entry: WeightLog = {
      id: nextId(),
      date: dayISO,
      raw_weight_kg: Math.round(raw_weight_kg * 10) / 10,
      ewma_trend_weight_kg: Math.round(raw_weight_kg * 10) / 10,
      created_at: new Date().toISOString(),
    };
    const merged = [...existing, entry].sort((a, b) => a.date.localeCompare(b.date));
    for (const w of merged) {
      ewma = 0.15 * w.raw_weight_kg + 0.85 * ewma;
      w.ewma_trend_weight_kg = Math.round(ewma * 10) / 10;
    }
    state.weights = merged;
    state.profile = { ...state.profile, weight_kg: entry.raw_weight_kg };
    return entry;
  },

  async updateProfile(patch) {
    state.profile = { ...state.profile, ...patch, updated_at: new Date().toISOString() };
    state.days.clear();
    return state.profile;
  },

  async syncTelemetry() {
    return { mode: "simulator", ingested: 12 };
  },

  async getCorrelations(windowDays: number): Promise<CorrelationsResponse> {
    return sandboxCorrelations(Math.max(7, Math.min(30, windowDays)));
  },

  async projectSimulator(req: SimulatorRequest): Promise<SimulatorResponse> {
    const dash = buildDashboard(TODAY);
    return projectSandbox({
      startDate: TODAY,
      startWeightKg: state.weights[state.weights.length - 1]?.ewma_trend_weight_kg ?? state.profile.weight_kg,
      baselineIntakeKcal: dash.hud.intake_kcal || 2150,
      baselineTdeeKcal: dash.energy.blended_tdee_kcal,
      baselineDeepWorkHrs: dash.hud.deep_work_minutes / 60 || 4.2,
      baselineWorkoutsWeek: 3.2,
      uncertaintyPct: dash.energy.uncertainty_pct,
      req,
    });
  },

  async searchFoods(query: string): Promise<FoodCatalogItem[]> {
    const q = query.toLowerCase().trim();
    const matches = FOODS.filter(
      (f) => !q || f.name.toLowerCase().includes(q) || f.aliases.some((a) => a.includes(q))
    ).slice(0, 8);
    return matches.map((f) => ({
      id: f.id,
      name: f.name,
      source: f.dataset,
      default_serving_name: f.servingName,
      default_serving_g: f.servingG,
      per_100g: {
        kcal: f.per100g.kcal,
        protein_g: f.per100g.p,
        carbs_g: f.per100g.c,
        fat_g: f.per100g.f,
        fiber_g: f.per100g.fiber,
      },
    }));
  },

  async getCollectors() {
    return { collectors: state.collectors, privacy: state.privacy };
  },

  async patchCollector(id, payload) {
    const c = state.collectors.find((x) => x.id === id);
    if (!c) throw new Error("Collector not found");
    if (payload.enabled !== undefined) c.enabled = payload.enabled;
    if (payload.interval_seconds !== undefined) c.interval_seconds = payload.interval_seconds;
    return { ...c };
  },

  async syncCollector(id) {
    const c = state.collectors.find((x) => x.id === id);
    if (!c) throw new Error("Collector not found");
    c.last_sync_utc = new Date().toISOString();
    c.last_status = c.id === "activitywatch" ? "live" : "synced";
    c.last_ingested_count = c.id === "activitywatch" ? 14 : 6;
    c.error_count = 0;
    return { status: c.last_status, ingested_count: c.last_ingested_count, note: "Sandbox sync" };
  },

  async updatePrivacy(privacy: PrivacyConfig) {
    state.privacy = privacy;
    state.rules = { ...state.rules, privacy };
    return { privacy };
  },

  async getInbox(): Promise<InboxResponse> {
    return {
      notifications: state.notifications,
      approvals: state.approvals,
      audit_log: state.audit,
      budget: { runs_today: 3, max_daily_agent_runs: state.rules.max_daily_agent_runs },
    };
  },

  async markNotificationRead(id: number) {
    const n = state.notifications.find((x) => x.id === id);
    if (n) n.is_read = 1;
    return { id, is_read: true };
  },

  async resolveApproval(id, decision, edited_payload, note) {
    const a = state.approvals.find((x) => x.id === id);
    if (!a) throw new Error("Approval proposal not found");
    a.status = decision === "approve" ? "executed" : "rejected";
    a.resolved_at = new Date().toISOString();
    a.decision_note = note ?? null;
    if (edited_payload) a.payload_json = JSON.stringify(edited_payload);
    state.audit.unshift({
      id: nextId(),
      trigger_id: a.rule_id ?? "manual",
      trigger_source: "approval",
      skill_name: a.skill_name,
      autonomy_level: "L2_APPROVE",
      model_provider: state.model.provider,
      model_name: state.model.model_name,
      tool_calls_json: JSON.stringify([a.tool_name]),
      decision: a.status,
      token_estimate: 120,
      details: a.summary,
      local_date: TODAY,
      created_at: new Date().toISOString(),
    });
    return { ...a };
  },

  async chatWithTwin(message: string) {
    const dash = buildDashboard(TODAY);
    return {
      reply: `${dash.brief.headline}. ${dash.brief.summary} (Sandbox answer — start the FastAPI backend for live twin reasoning. You asked: "${message.slice(0, 120)}")`,
      tool_calls: ["get_today_summary"],
      outcomes: [],
    };
  },

  async runSkill(skillName: string) {
    const skill = state.skills.find((s) => s.name === skillName);
    const approval: AgentApproval = {
      id: nextId(),
      rule_id: `manual:${skillName}`,
      skill_name: skillName,
      tool_name: "propose_schedule_adjustment",
      summary: `${skill?.description ?? "Playbook"} — proposed adjustment`,
      reasoning: "Manual sandbox test run using today's deterministic metrics.",
      payload_json: JSON.stringify({ label: "Sandbox proposal", duration_min: 25 }),
      status: "pending",
      decision_note: null,
      created_at: new Date().toISOString(),
      resolved_at: null,
    };
    state.approvals.unshift(approval);
    return {
      status: "ok",
      decision: "pending_approval",
      output_text: `Sandbox run of ${skillName}: queued one L2 proposal for review. ${skill?.instructions.slice(0, 120) ?? ""}`,
      tool_calls: skill?.allowed_tools.slice(0, 2) ?? [],
    };
  },

  async evaluateRulesNow() {
    return { evaluated: state.rules.triggers.length, fired: [], skipped_reason: "sandbox_mode" };
  },

  async getStudioBrain(): Promise<StudioBrainResponse> {
    return {
      user_md: state.userMd,
      memory_md: state.memoryMd,
      model_config: publicModelConfig(state.model),
      rules: state.rules,
      mcp_servers: { servers: state.mcpServers },
      skills: state.skills,
    };
  },

  async saveUserMd(content: string) {
    state.userMd = content;
    return { user_md: content };
  },

  async saveMemoryMd(content: string) {
    state.memoryMd = content;
    return { memory_md: content };
  },

  async saveModelConfig(patch: Partial<AgentModelConfig>) {
    const currentKey = (state.model.api_key || "").trim();
    const incoming = patch.api_key;
    const incomingTrimmed = (incoming || "").trim();
    let nextKey = currentKey;
    if (patch.clear_api_key) {
      nextKey = "";
    } else if (
      incoming !== undefined &&
      incomingTrimmed !== "" &&
      incomingTrimmed !== "***" &&
      !incomingTrimmed.startsWith("••••") &&
      !incomingTrimmed.startsWith("****")
    ) {
      nextKey = incomingTrimmed;
    }
    const { clear_api_key: _clear, ...rest } = patch;
    state.model = { ...state.model, ...rest, api_key: nextKey };
    return publicModelConfig(state.model);
  },

  async saveRules(rules: RulesConfig) {
    state.rules = rules;
    return { rules };
  },

  async saveMcpServers(servers: McpServerConfig[]) {
    state.mcpServers = servers;
    return { servers };
  },

  async saveSkill(skill: SkillDefinition) {
    const idx = state.skills.findIndex((s) => s.name === skill.name);
    if (idx >= 0) state.skills[idx] = skill;
    else state.skills.push(skill);
    return skill;
  },

  async deleteSkill(name: string) {
    state.skills = state.skills.filter((s) => s.name !== name);
    return { deleted: true };
  },
};

/** Exposed so the UI can label the pill and demo the "resume live" path. */
export const SANDBOX_META = {
  days: 14,
  profile: state.profile,
  today: TODAY,
};
