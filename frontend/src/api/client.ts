import type {
  CorrelationsResponse,
  DashboardResponse,
  FoodCatalogItem,
  NutritionLog,
  QuickLogResponse,
  SimulatorRequest,
  SimulatorResponse,
  UserProfile,
  WeightLog,
} from "../types/chronos";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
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
    return requestJson<{ deleted: boolean }>(`/api/v1/nutrition/${logId}`, {
      method: "DELETE",
    });
  },

  deleteEvent(eventId: number): Promise<{ deleted: boolean }> {
    return requestJson<{ deleted: boolean }>(`/api/v1/events/${eventId}`, {
      method: "DELETE",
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
};
