import type {
  AgentApproval,
  AgentModelConfig,
  AiCommandResponse,
  CategoryType,
  CollectorStatus,
  CorrelationsResponse,
  DashboardResponse,
  FocusSessionRequest,
  FocusSessionResponse,
  FoodCatalogItem,
  HealthPing,
  InboxResponse,
  LifeEvent,
  McpServerConfig,
  NutritionLog,
  PrivacyConfig,
  QuickLogResponse,
  RulesConfig,
  SimulatorRequest,
  SimulatorResponse,
  SkillDefinition,
  StudioBrainResponse,
  UserProfile,
  WeightLog,
} from "../types/chronos";
import { sandboxApi } from "../sandbox/api";

const TOKEN_STORAGE_KEY = "myday_sync_token";
const envToken = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_MYDAY_SYNC_TOKEN || ""
).trim();

export function getMyDayToken(): string {
  if (envToken) return envToken;
  try {
    return (typeof localStorage !== "undefined" ? localStorage.getItem(TOKEN_STORAGE_KEY) : "")?.trim() || "";
  } catch {
    return "";
  }
}

export function setMyDayToken(token: string): void {
  const trimmed = token.trim();
  try {
    if (typeof localStorage === "undefined") return;
    if (trimmed) localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode); callers can still rebuild with VITE_MYDAY_SYNC_TOKEN.
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const { headers, ...rest } = init || {};
  const token = getMyDayToken();
  const res = await fetch(url, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "X-MyDay-Token": token } : {}),
      ...(headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

/** The real FastAPI surface (Live Local OS Mode). */
const liveApi = {
  ping(): Promise<HealthPing> {
    return requestJson<HealthPing>("/api/v1/health/ping");
  },

  getDashboard(date?: string): Promise<DashboardResponse> {
    const query = date ? `?date=${encodeURIComponent(date)}` : "";
    return requestJson<DashboardResponse>(`/api/v1/dashboard${query}`);
  },

  submitQuickLog(text: string): Promise<QuickLogResponse> {
    return requestJson<QuickLogResponse>("/api/v1/quick-log", {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  },

  aiCommand(text: string): Promise<AiCommandResponse> {
    return requestJson<AiCommandResponse>("/api/v1/ai/command", {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  },

  logFocusSession(payload: FocusSessionRequest): Promise<FocusSessionResponse> {
    return requestJson<FocusSessionResponse>("/api/v1/focus/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  patchNutritionItem(
    logId: number,
    payload: {
      is_verified?: boolean;
      item_patches?: Array<{ index: number; grams?: number; food_id?: string }>;
    }
  ): Promise<NutritionLog> {
    return requestJson<NutritionLog>(`/api/v1/nutrition/${logId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  deleteNutritionLog(logId: number): Promise<{ deleted: boolean }> {
    return requestJson<{ deleted: boolean }>(`/api/v1/nutrition/${logId}`, { method: "DELETE" });
  },

  deleteEvent(eventId: number): Promise<{ deleted: boolean }> {
    return requestJson<{ deleted: boolean }>(`/api/v1/events/${eventId}`, { method: "DELETE" });
  },

  updateEvent(
    eventId: number,
    patch: { category?: CategoryType; label?: string }
  ): Promise<LifeEvent> {
    return requestJson<LifeEvent>(`/api/v1/events/${eventId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  logWeight(raw_weight_kg: number, date?: string): Promise<WeightLog> {
    return requestJson<WeightLog>("/api/v1/weights", {
      method: "POST",
      body: JSON.stringify({ raw_weight_kg, date }),
    });
  },

  updateProfile(patch: Partial<UserProfile>): Promise<UserProfile> {
    return requestJson<UserProfile>("/api/v1/profile", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  },

  syncTelemetry(): Promise<{ mode: string; ingested: number }> {
    return requestJson<{ mode: string; ingested: number }>("/api/v1/telemetry/sync", {
      method: "POST",
    });
  },

  getCorrelations(windowDays: number): Promise<CorrelationsResponse> {
    return requestJson<CorrelationsResponse>(
      `/api/v1/analytics/correlations?window_days=${windowDays}`
    );
  },

  projectSimulator(req: SimulatorRequest): Promise<SimulatorResponse> {
    return requestJson<SimulatorResponse>("/api/v1/simulator/project", {
      method: "POST",
      body: JSON.stringify(req),
    });
  },

  searchFoods(query: string): Promise<FoodCatalogItem[]> {
    return requestJson<FoodCatalogItem[]>(
      `/api/v1/foods/search?q=${encodeURIComponent(query)}&limit=8`
    );
  },

  // ---- Collectors, Privacy, Inbox & Agent Studio ----

  getCollectors(): Promise<{ collectors: CollectorStatus[]; privacy: PrivacyConfig }> {
    return requestJson<{ collectors: CollectorStatus[]; privacy: PrivacyConfig }>(
      "/api/v1/collectors"
    );
  },

  patchCollector(
    id: string,
    payload: { enabled?: boolean; interval_seconds?: number }
  ): Promise<CollectorStatus> {
    return requestJson<CollectorStatus>(`/api/v1/collectors/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  syncCollector(id: string): Promise<{ status: string; ingested_count: number; note: string }> {
    return requestJson<{ status: string; ingested_count: number; note: string }>(
      `/api/v1/collectors/${encodeURIComponent(id)}/sync`,
      { method: "POST" }
    );
  },

  updatePrivacy(privacy: PrivacyConfig): Promise<{ privacy: PrivacyConfig }> {
    return requestJson<{ privacy: PrivacyConfig }>("/api/v1/privacy", {
      method: "PUT",
      body: JSON.stringify(privacy),
    });
  },

  getInbox(): Promise<InboxResponse> {
    return requestJson<InboxResponse>("/api/v1/agent/inbox");
  },

  markNotificationRead(id: number): Promise<{ id: number; is_read: boolean }> {
    return requestJson<{ id: number; is_read: boolean }>(
      `/api/v1/agent/notifications/${id}/read`,
      { method: "POST" }
    );
  },

  resolveApproval(
    id: number,
    decision: "approve" | "reject",
    edited_payload?: Record<string, unknown>,
    note?: string
  ): Promise<AgentApproval> {
    return requestJson<AgentApproval>(`/api/v1/agent/approvals/${id}/resolve`, {
      method: "POST",
      body: JSON.stringify({ decision, edited_payload, note }),
    });
  },

  chatWithTwin(
    message: string
  ): Promise<{ reply: string; tool_calls: string[]; outcomes: unknown[] }> {
    return requestJson<{ reply: string; tool_calls: string[]; outcomes: unknown[] }>(
      "/api/v1/agent/chat",
      { method: "POST", body: JSON.stringify({ message }) }
    );
  },

  runSkill(
    skillName: string,
    prompt?: string
  ): Promise<{ status: string; decision: string; output_text: string; tool_calls: string[] }> {
    return requestJson<{
      status: string;
      decision: string;
      output_text: string;
      tool_calls: string[];
    }>(`/api/v1/agent/run-skill/${encodeURIComponent(skillName)}`, {
      method: "POST",
      body: JSON.stringify({
        prompt: prompt || "Execute this playbook concisely using today's live metrics.",
      }),
    });
  },

  evaluateRulesNow(): Promise<{ evaluated: number; fired: unknown[]; skipped_reason?: string }> {
    return requestJson<{ evaluated: number; fired: unknown[]; skipped_reason?: string }>(
      "/api/v1/agent/evaluate",
      { method: "POST" }
    );
  },

  getStudioBrain(): Promise<StudioBrainResponse> {
    return requestJson<StudioBrainResponse>("/api/v1/studio/brain");
  },

  saveUserMd(content: string): Promise<{ user_md: string }> {
    return requestJson<{ user_md: string }>("/api/v1/studio/user-md", {
      method: "PUT",
      body: JSON.stringify({ content }),
    });
  },

  saveMemoryMd(content: string): Promise<{ memory_md: string }> {
    return requestJson<{ memory_md: string }>("/api/v1/studio/memory-md", {
      method: "PUT",
      body: JSON.stringify({ content }),
    });
  },

  saveModelConfig(patch: Partial<AgentModelConfig>): Promise<AgentModelConfig> {
    return requestJson<AgentModelConfig>("/api/v1/studio/model", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  },

  saveRules(rules: RulesConfig): Promise<{ rules: RulesConfig }> {
    return requestJson<{ rules: RulesConfig }>("/api/v1/studio/rules", {
      method: "PUT",
      body: JSON.stringify({ rules }),
    });
  },

  saveMcpServers(servers: McpServerConfig[]): Promise<{ servers: McpServerConfig[] }> {
    return requestJson<{ servers: McpServerConfig[] }>("/api/v1/studio/mcp-servers", {
      method: "PUT",
      body: JSON.stringify({ servers }),
    });
  },

  saveSkill(skill: SkillDefinition): Promise<SkillDefinition> {
    return requestJson<SkillDefinition>("/api/v1/studio/skills", {
      method: "POST",
      body: JSON.stringify(skill),
    });
  },

  deleteSkill(name: string): Promise<{ deleted: boolean }> {
    return requestJson<{ deleted: boolean }>(
      `/api/v1/studio/skills/${encodeURIComponent(name)}`,
      { method: "DELETE" }
    );
  },
};

export type ApiSurface = typeof liveApi;

export type ApiMode = "live" | "sandbox";

let apiMode: ApiMode = "live";

/** Swapped by `useMode()` when the local FastAPI probe fails (or recovers). */
export function setApiMode(mode: ApiMode): void {
  apiMode = mode;
}

export function getApiMode(): ApiMode {
  return apiMode;
}

/**
 * One API surface, two implementations. Keeping the facade here means every existing
 * view (timeline, energy panel, studio, simulator) works untouched in Sandbox Mode.
 */
export const api: ApiSurface = Object.fromEntries(
  (Object.keys(liveApi) as (keyof ApiSurface)[]).map((key) => [
    key,
    (...args: unknown[]) => {
      const target: Record<string, (...a: unknown[]) => Promise<unknown>> =
        apiMode === "sandbox"
          ? (sandboxApi as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)
          : (liveApi as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>);
      return target[key](...args);
    },
  ])
) as ApiSurface;
