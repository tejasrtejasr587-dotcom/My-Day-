/**
 * Browser vault database: persists the OS state into IndexedDB stores and provides
 * export / import / panic-wipe. All types come from the sandbox state so the vault
 * can hydrate it verbatim and every API read derives from stored rows.
 */
import {
  VAULT_STORES,
  clear,
  count,
  del,
  getAll,
  get,
  put,
  tx,
  readonly,
  DB_NAME,
  DB_VERSION,
} from "./idb";
import type { SandboxDay } from "../sandbox/dataset";
import { buildDay, localDateISO } from "../sandbox/dataset";
import type { LifeEvent, NutritionLog } from "../types/chronos";
import {
  recomputeDay,
  getSnapshot,
  applySnapshot,
  emptySnapshot,
  type VaultSnapshot,
} from "../sandbox/api";

export const ENVELOPE_SCHEMA = "myday-vault";
export const ENVELOPE_VERSION = 1;

export interface VaultEnvelope {
  schema: string;
  version: number;
  exported_at: string;
  data: Record<string, unknown[]>;
}

/* ------------------------------------------------------------- persistence */

function flattenDays(days: Map<string, SandboxDay>) {
  const events: SandboxDay["events"] = [];
  const meals: SandboxDay["meals"] = [];
  const steps: { key: string; value: number }[] = [];
  for (const day of days.values()) {
    events.push(...day.events);
    meals.push(...day.meals);
    steps.push({ key: `steps:${day.date}`, value: day.steps });
  }
  return { events, meals, steps };
}

/** Write the current in-memory state into the IndexedDB stores (full replace). */
export async function persistSnapshot(): Promise<void> {
  const snap = getSnapshot();
  const { events, meals, steps } = flattenDays(snap.days);

  const configRows: { name: string; value: string }[] = [
    { name: "user_md", value: snap.userMd },
    { name: "memory_md", value: snap.memoryMd },
    { name: "rules", value: JSON.stringify(snap.rules) },
    { name: "model", value: JSON.stringify(snap.model) },
    { name: "mcp_servers", value: JSON.stringify(snap.mcpServers) },
    { name: "skills", value: JSON.stringify(snap.skills) },
    { name: "collectors", value: JSON.stringify(snap.collectors) },
  ];

  await clear("life_events");
  await clear("nutrition_logs");
  await clear("weight_logs");
  await clear("goals");
  await clear("agent_approvals");
  await clear("agent_audit_log");
  await clear("config_files");
  await clear("meta");

  for (const e of events) await put("life_events", e);
  for (const m of meals) await put("nutrition_logs", m);
  for (const w of snap.weights) await put("weight_logs", w);
  for (const g of snap.goals) await put("goals", g);
  for (const a of snap.approvals) await put("agent_approvals", a);
  for (const a of snap.audit) await put("agent_audit_log", a);
  for (const c of configRows) await put("config_files", c);
  await put("meta", { key: "schema_version", value: DB_VERSION });
  await put("meta", { key: "user_profile", value: JSON.stringify(snap.profile) });
  await put("meta", { key: "notifications", value: JSON.stringify(snap.notifications) });
  await put("meta", { key: "next_id", value: snap.nextId });
  for (const s of steps) await put("meta", { key: s.key, value: s.value });
}

/** Load stored rows back into the in-memory state. Returns null when the vault is empty. */
export async function hydrateSnapshot(): Promise<VaultSnapshot | null> {
  const [events, meals, weights, goals, approvals, audit, configRows, metaRows] =
    await Promise.all([
      getAll<LifeEvent>("life_events"),
      getAll<NutritionLog>("nutrition_logs"),
      getAll<VaultSnapshot["weights"][number]>("weight_logs"),
      getAll<VaultSnapshot["goals"][number]>("goals"),
      getAll<VaultSnapshot["approvals"][number]>("agent_approvals"),
      getAll<VaultSnapshot["audit"][number]>("agent_audit_log"),
      getAll<{ name: string; value: string }>("config_files"),
      getAll<{ key: string; value: unknown }>("meta"),
    ]);

  if (metaRows.length === 0 && events.length === 0 && meals.length === 0) return null;

  const meta = new Map(metaRows.map((r) => [r.key, r.value]));
  const cfg = new Map(configRows.map((r) => [r.name, r.value]));
  const profileRaw = meta.get("user_profile");

  const snap = emptySnapshot();
  snap.profile = profileRaw
    ? (JSON.parse(String(profileRaw)) as VaultSnapshot["profile"])
    : snap.profile;
  snap.weights = weights.sort((a, b) => a.date.localeCompare(b.date));
  snap.goals = goals;
  snap.approvals = approvals;
  snap.audit = audit;
  snap.notifications = meta.get("notifications")
    ? (JSON.parse(String(meta.get("notifications"))) as VaultSnapshot["notifications"])
    : [];
  snap.nextId = typeof meta.get("next_id") === "number" ? (meta.get("next_id") as number) : snap.nextId;

  const rulesRaw = cfg.get("rules");
  if (rulesRaw) snap.rules = JSON.parse(rulesRaw) as VaultSnapshot["rules"];
  const modelRaw = cfg.get("model");
  if (modelRaw) snap.model = JSON.parse(modelRaw) as VaultSnapshot["model"];
  const mcpRaw = cfg.get("mcp_servers");
  if (mcpRaw) snap.mcpServers = JSON.parse(mcpRaw) as VaultSnapshot["mcpServers"];
  const skillsRaw = cfg.get("skills");
  if (skillsRaw) snap.skills = JSON.parse(skillsRaw) as VaultSnapshot["skills"];
  const collectorsRaw = cfg.get("collectors");
  if (collectorsRaw) snap.collectors = JSON.parse(collectorsRaw) as VaultSnapshot["collectors"];
  const userMdRaw = cfg.get("user_md");
  if (userMdRaw) snap.userMd = userMdRaw;
  const memoryMdRaw = cfg.get("memory_md");
  if (memoryMdRaw) snap.memoryMd = memoryMdRaw;

  // Rebuild days from stored events/meals + steps, deriving energy per day.
  const byDate = new Map<string, SandboxDay>();
  const today = localDateISO();
  for (const e of events) {
    const date = e.start_time.slice(0, 10);
    if (!byDate.has(date)) byDate.set(date, { date, events: [], meals: [], energy: null as never, steps: 0, workout: null });
    byDate.get(date)!.events.push(e);
  }
  for (const m of meals) {
    if (!byDate.has(m.local_date)) byDate.set(m.local_date, { date: m.local_date, events: [], meals: [], energy: null as never, steps: 0, workout: null });
    byDate.get(m.local_date)!.meals.push(m);
  }
  for (const day of byDate.values()) {
    day.steps = typeof meta.get(`steps:${day.date}`) === "number" ? (meta.get(`steps:${day.date}`) as number) : 0;
    recomputeDay(day, today);
    snap.days.set(day.date, day);
  }
  // Keep the demo window (today minus 13) available so empty days render naturally.
  for (let i = -13; i <= 0; i += 1) {
    const d = buildDay(i);
    if (!snap.days.has(d.date)) snap.days.set(d.date, d);
  }
  return snap;
}

/* ------------------------------------------------------- export / import */

/** Versioned JSON envelope of every store. */
export async function exportVault(): Promise<VaultEnvelope> {
  const data: Record<string, unknown[]> = {};
  for (const spec of VAULT_STORES) {
    data[spec.name] = await getAll<unknown>(spec.name);
  }
  return {
    schema: ENVELOPE_SCHEMA,
    version: ENVELOPE_VERSION,
    exported_at: new Date().toISOString(),
    data,
  };
}

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

function hasFields(row: unknown, fields: string[]): boolean {
  return (
    typeof row === "object" &&
    row !== null &&
    fields.every((f) => f in (row as Record<string, unknown>))
  );
}

/** Pure validator: envelope schema/version and required fields on every row. */
export function validateEnvelope(raw: unknown): ValidationResult {
  if (typeof raw !== "object" || raw === null) {
    return { ok: false, error: "Import file is not a JSON object." };
  }
  const env = raw as Record<string, unknown>;
  if (env.schema !== ENVELOPE_SCHEMA) {
    return { ok: false, error: `Wrong schema: expected "${ENVELOPE_SCHEMA}", got "${String(env.schema)}".` };
  }
  if (env.version !== ENVELOPE_VERSION) {
    return { ok: false, error: `Unsupported vault version: ${String(env.version)} (expected ${ENVELOPE_VERSION}).` };
  }
  const data = env.data;
  if (typeof data !== "object" || data === null) {
    return { ok: false, error: "Envelope is missing the data section." };
  }
  const required: Record<string, string[]> = {
    user_profile: ["key", "value"],
    life_events: ["id", "start_time", "end_time", "category", "label"],
    nutrition_logs: ["id", "local_date", "items", "total_kcal"],
    weight_logs: ["id", "date", "raw_weight_kg", "ewma_trend_weight_kg"],
    goals: ["id", "title", "metric_type", "target_value"],
    config_files: ["name", "value"],
    agent_approvals: ["id", "skill_name", "status"],
    agent_audit_log: ["id", "skill_name", "decision", "created_at"],
    meta: ["key"],
  };
  for (const [store, fields] of Object.entries(required)) {
    const rows = (data as Record<string, unknown>)[store];
    if (rows === undefined) continue; // store may be absent when empty
    if (!Array.isArray(rows)) {
      return { ok: false, error: `Store "${store}" is not an array.` };
    }
    for (let i = 0; i < rows.length; i += 1) {
      if (!hasFields(rows[i], fields)) {
        return {
          ok: false,
          error: `Row ${i} of store "${store}" is missing required fields (${fields.join(", ")}).`,
        };
      }
    }
  }
  return { ok: true };
}

/**
 * Validate everything first, then write — a rejected import never touches the vault.
 */
export async function importVault(raw: unknown): Promise<ValidationResult> {
  const check = validateEnvelope(raw);
  if (!check.ok) return check;
  const data = (raw as Record<string, unknown>).data as Record<string, unknown[]>;

  for (const spec of VAULT_STORES) {
    const rows = data[spec.name];
    await clear(spec.name);
    if (!rows) continue;
    for (const row of rows) {
      await put(spec.name, row);
    }
  }
  return { ok: true };
}

/** Delete the IndexedDB database and every My-Day web-storage key. */
export async function panicWipe(): Promise<void> {
  try {
    sessionStorage.clear();
  } catch {
    /* storage blocked — nothing to clear */
  }
  try {
    localStorage.clear();
  } catch {
    /* storage blocked — nothing to clear */
  }
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
  applySnapshot(emptySnapshot());
}

/** Human-readable footprint: storage estimate + per-store row counts. */
export async function storageFootprint(): Promise<{
  usageBytes: number | null;
  quotaBytes: number | null;
  rows: { store: string; count: number }[];
}> {
  const rows: { store: string; count: number }[] = [];
  for (const spec of VAULT_STORES) {
    rows.push({ store: spec.name, count: await count(spec.name) });
  }
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  try {
    const est = await navigator.storage.estimate();
    usageBytes = est.usage ?? null;
    quotaBytes = est.quota ?? null;
  } catch {
    /* estimate unsupported */
  }
  return { usageBytes, quotaBytes, rows };
}

/** Delete one row (used by vault detail views). */
export async function deleteRow(store: string, key: IDBValidKey): Promise<void> {
  await del(store, key);
}

/** Single-key read (used by the BYOK guard display). */
export async function readMeta<T>(key: string): Promise<T | undefined> {
  const row = await get<{ key: string; value: T }>("meta", key);
  return row?.value;
}

/** Count rows without loading them (used by the Zero-Network Proof badge). */
export async function rowCount(store: string): Promise<number> {
  return count(store);
}

export { tx, readonly };
