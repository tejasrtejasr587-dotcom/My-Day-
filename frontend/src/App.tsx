import { useCallback, useEffect, useState } from "react";
import {
  Calendar,
  Compass,
  Inbox,
  RefreshCw,
  Settings,
  Sliders,
  Sparkles,
} from "lucide-react";
import { api } from "./api/client";
import { AgentStudioView } from "./components/AgentStudioView";
import { DaylightHudStrip } from "./components/DaylightHud";
import { EnergyBalancePanel } from "./components/EnergyBalancePanel";
import { InboxBriefingView } from "./components/InboxBriefingView";
import { ProfileSettingsModal } from "./components/ProfileSettingsModal";
import { QuickLogBar } from "./components/QuickLogBar";
import { SimulatorView } from "./components/SimulatorView";
import { UnifiedTimeline } from "./components/UnifiedTimeline";
import type { DashboardResponse } from "./types/chronos";

type MainTab = "today" | "simulator" | "inbox" | "studio";

export function App() {
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [activeTab, setActiveTab] = useState<MainTab>("today");
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInboxBadge = useCallback(async () => {
    try {
      const inbox = await api.getInbox();
      const pending = inbox.approvals.filter((a) => a.status === "pending").length;
      const unread = inbox.notifications.filter((n) => !n.is_read).length;
      setPendingCount(pending + unread);
    } catch {
      // ignore if inbox not yet initialized
    }
  }, []);

  const loadDashboard = useCallback(
    async (dateOverride?: string) => {
      try {
        setError(null);
        const data = await api.getDashboard(dateOverride || undefined);
        setDashboard(data);
        if (!dateOverride) {
          setSelectedDate(data.date);
        }
        await loadInboxBadge();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to reach My-Day backend API");
      } finally {
        setLoading(false);
      }
    },
    [loadInboxBadge]
  );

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
                  Agentic OS
                </span>
              </div>
            </div>

            <nav className="hidden md:flex items-center gap-1 ml-3 bg-[#E8E8ED]/80 p-1 rounded-xl">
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
              <button
                type="button"
                onClick={() => setActiveTab("inbox")}
                className={`text-xs font-medium px-3 py-1 rounded-lg transition cursor-pointer inline-flex items-center gap-1.5 ${
                  activeTab === "inbox"
                    ? "bg-white text-[#1D1D1F] shadow-xs"
                    : "text-[#6E6E73] hover:text-[#1D1D1F]"
                }`}
              >
                <Inbox className="h-3.5 w-3.5" />
                Inbox & Briefing
                {pendingCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-[#0071E3] text-white text-[10px] tabular-nums">
                    {pendingCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("studio")}
                className={`text-xs font-medium px-3 py-1 rounded-lg transition cursor-pointer inline-flex items-center gap-1 ${
                  activeTab === "studio"
                    ? "bg-white text-[#1D1D1F] shadow-xs"
                    : "text-[#6E6E73] hover:text-[#1D1D1F]"
                }`}
              >
                <Sliders className="h-3.5 w-3.5" />
                Agent Studio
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
              title="Sync ActivityWatch / Windows telemetry"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              <span className="hidden lg:inline">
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
        <div className="md:hidden grid grid-cols-4 gap-1.5 px-4 pb-2.5">
          {[
            { id: "today", label: "Today" },
            { id: "simulator", label: "Future" },
            { id: "inbox", label: `Inbox${pendingCount > 0 ? ` (${pendingCount})` : ""}` },
            { id: "studio", label: "Studio" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as MainTab)}
              className={`text-xs font-medium py-1.5 rounded-lg ${
                activeTab === t.id ? "bg-[#1D1D1F] text-white" : "bg-white text-[#6E6E73]"
              }`}
            >
              {t.label}
            </button>
          ))}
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
            {(activeTab === "today" || activeTab === "simulator") && (
              <>
                <DaylightHudStrip hud={dashboard.hud} brief={dashboard.brief} />
                <QuickLogBar onLogged={() => loadDashboard(selectedDate || undefined)} />
              </>
            )}

            {activeTab === "today" && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-7 space-y-4">
                  <UnifiedTimeline
                    events={dashboard.timeline_events}
                    timezone={dashboard.profile.timezone}
                    onUpdated={() => loadDashboard(selectedDate || undefined)}
                  />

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
            )}

            {activeTab === "simulator" && <SimulatorView />}

            {activeTab === "inbox" && (
              <InboxBriefingView
                brief={dashboard.brief}
                onActionExecuted={() => loadDashboard(selectedDate || undefined)}
              />
            )}

            {activeTab === "studio" && (
              <AgentStudioView onInboxChanged={() => loadDashboard(selectedDate || undefined)} />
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
