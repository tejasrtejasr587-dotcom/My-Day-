import { useCallback, useEffect, useState } from "react";
import { Calendar, Compass, RefreshCw, Settings, Sparkles } from "lucide-react";
import { api } from "./api/client";
import { DaylightHudStrip } from "./components/DaylightHud";
import { EnergyBalancePanel } from "./components/EnergyBalancePanel";
import { ProfileSettingsModal } from "./components/ProfileSettingsModal";
import { QuickLogBar } from "./components/QuickLogBar";
import { SimulatorView } from "./components/SimulatorView";
import { UnifiedTimeline } from "./components/UnifiedTimeline";
import type { DashboardResponse } from "./types/chronos";

export function App() {
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [activeTab, setActiveTab] = useState<"today" | "simulator">("today");
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async (dateOverride?: string) => {
    try {
      setError(null);
      const data = await api.getDashboard(dateOverride || undefined);
      setDashboard(data);
      if (!dateOverride) {
        setSelectedDate(data.date);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach My-Day backend API");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard(selectedDate || undefined);
  }, [selectedDate, loadDashboard]);

  const handleSyncTelemetry = async () => {
    setSyncing(true);
    try {
      await api.syncTelemetry();
      await loadDashboard(selectedDate || undefined);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#1D1D1F]">
      {/* Clean Editorial Top Bar */}
      <header className="sticky top-0 z-30 bg-[#F5F5F7]/90 backdrop-blur-md border-b border-black/[0.06]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-xl bg-[#1D1D1F] text-white flex items-center justify-center font-semibold text-sm tracking-tight">
              M
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-[#1D1D1F]">My-Day</h1>
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-white border border-black/10 text-[#6E6E73]">
                  v0.1 Twin
                </span>
              </div>
            </div>

            <nav className="hidden sm:flex items-center gap-1 ml-4 bg-[#E8E8ED]/80 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setActiveTab("today")}
                className={`text-xs font-medium px-3 py-1 rounded-lg transition cursor-pointer ${
                  activeTab === "today"
                    ? "bg-white text-[#1D1D1F] shadow-xs"
                    : "text-[#6E6E73] hover:text-[#1D1D1F]"
                }`}
              >
                Today & Energy
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("simulator")}
                className={`text-xs font-medium px-3 py-1 rounded-lg transition cursor-pointer inline-flex items-center gap-1 ${
                  activeTab === "simulator"
                    ? "bg-white text-[#1D1D1F] shadow-xs"
                    : "text-[#6E6E73] hover:text-[#1D1D1F]"
                }`}
              >
                <Compass className="h-3.5 w-3.5" />
                Correlations & Future
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === "today" && (
              <label className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-black/[0.08] px-2.5 py-1.5 text-xs text-[#424245]">
                <Calendar className="h-3.5 w-3.5 text-[#6E6E73]" />
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="bg-transparent outline-none text-xs tabular-nums"
                />
              </label>
            )}

            <button
              type="button"
              onClick={handleSyncTelemetry}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-[#FBFBFD] border border-black/[0.08] px-3 py-1.5 text-xs font-medium text-[#1D1D1F] cursor-pointer"
              title="Poll ActivityWatch (localhost:5600) or generate Windows simulator tick"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              <span className="hidden md:inline">
                {dashboard?.telemetry_status.mode === "live" ? "AW Live" : "AW Sim"}
              </span>
            </button>

            {dashboard && (
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className="p-2 rounded-xl bg-white hover:bg-[#FBFBFD] border border-black/[0.08] text-[#424245] cursor-pointer"
                title="Profile & Targets"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Mobile Tab Switcher */}
        <div className="sm:hidden flex gap-2 px-4 pb-2.5">
          <button
            type="button"
            onClick={() => setActiveTab("today")}
            className={`flex-1 text-xs font-medium py-1.5 rounded-lg ${
              activeTab === "today" ? "bg-[#1D1D1F] text-white" : "bg-white text-[#6E6E73]"
            }`}
          >
            Today & Energy
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("simulator")}
            className={`flex-1 text-xs font-medium py-1.5 rounded-lg ${
              activeTab === "simulator" ? "bg-[#1D1D1F] text-white" : "bg-white text-[#6E6E73]"
            }`}
          >
            Correlations & Future
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {error && (
          <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700">
            {error} — Ensure the FastAPI backend is running on port 8000.
          </div>
        )}

        {loading && !dashboard ? (
          <div className="py-20 text-center text-sm text-[#6E6E73]">
            Loading My-Day behavioral twin...
          </div>
        ) : dashboard ? (
          <>
            <DaylightHudStrip hud={dashboard.hud} brief={dashboard.brief} />
            <QuickLogBar onLogged={() => loadDashboard(selectedDate || undefined)} />

            {activeTab === "today" ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-7 space-y-4">
                  <UnifiedTimeline
                    events={dashboard.timeline_events}
                    timezone={dashboard.profile.timezone}
                    onUpdated={() => loadDashboard(selectedDate || undefined)}
                  />

                  {/* Daily Clinical Brief Bullets */}
                  <div className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5">
                    <h3 className="text-sm font-semibold text-[#1D1D1F] flex items-center gap-2 mb-2">
                      <Sparkles className="h-4 w-4 text-[#0071E3]" />
                      {dashboard.brief.headline}
                    </h3>
                    <ul className="space-y-1.5 text-xs text-[#424245]">
                      {dashboard.brief.bullets.map((b, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#0071E3] mt-1.5 shrink-0" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="lg:col-span-5">
                  <EnergyBalancePanel
                    energy={dashboard.energy}
                    nutritionLogs={dashboard.nutrition_logs}
                    weightHistory={dashboard.weight_history}
                    goals={dashboard.goals}
                    selectedDate={dashboard.date}
                    onUpdated={() => loadDashboard(selectedDate || undefined)}
                  />
                </div>
              </div>
            ) : (
              <SimulatorView />
            )}
          </>
        ) : null}
      </main>

      {showSettings && dashboard && (
        <ProfileSettingsModal
          profile={dashboard.profile}
          onClose={() => setShowSettings(false)}
          onSaved={() => loadDashboard(selectedDate || undefined)}
        />
      )}
    </div>
  );
}

export default App;
