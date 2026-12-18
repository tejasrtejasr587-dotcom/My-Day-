import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { api, setApiMode, type ApiMode } from "./api/client";
import { CommandSpotlight } from "./ai/CommandSpotlight";
import { ProfileSettingsModal } from "./components/ProfileSettingsModal";
import { VaultPanel } from "./components/VaultPanel";
import { OSDock, OS_APPS, type OSAppId } from "./os/OSDock";
import { TopBar } from "./os/TopBar";
import { TimelineApp } from "./os/apps/TimelineApp";
import { TodayApp } from "./os/apps/TodayApp";
import { applySnapshot } from "./sandbox/api";
import { hydrateSnapshot } from "./storage/vaultDb";
import { idbAvailable } from "./storage/idb";

/** Recharts / studio views load on first visit so the Today shell stays small. */
const FuelApp = lazy(() => import("./os/apps/FuelApp").then((m) => ({ default: m.FuelApp })));
const FutureMirrorApp = lazy(() =>
  import("./os/apps/FutureMirrorApp").then((m) => ({ default: m.FutureMirrorApp }))
);
const StudioApp = lazy(() => import("./os/apps/StudioApp").then((m) => ({ default: m.StudioApp })));
import { ZenFocus } from "./os/apps/ZenFocus";
import { useCircadianTheme } from "./os/useCircadianTheme";
import { useMode } from "./os/useMode";
import type {
  CategoryType,
  CollectorStatus,
  DashboardResponse,
  InboxResponse,
  MetricCitation,
  PrivacyConfig,
  SimulatorRequest,
} from "./types/chronos";

interface CollectorPayload {
  collectors: CollectorStatus[];
  privacy: PrivacyConfig;
}

function AppFallback() {
  return (
    <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="os-card h-[220px] animate-pulse bg-white/70" />
      ))}
    </div>
  );
}

export function App() {
  const { mode: detectedMode, checking } = useMode();  const [modeOverride, setModeOverride] = useState<ApiMode | null>(null);
  const mode: ApiMode = modeOverride ?? detectedMode;

  const { period, periodLabel, themeMode, setThemeMode } = useCircadianTheme();

  const [activeApp, setActiveApp] = useState<OSAppId>("today");
  const [dash, setDash] = useState<DashboardResponse | null>(null);
  const [inbox, setInbox] = useState<InboxResponse | null>(null);
  const [collectors, setCollectors] = useState<CollectorPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [focusCategory, setFocusCategory] = useState<CategoryType | null>(null);
  const [futureSeed, setFutureSeed] = useState<SimulatorRequest | null>(null);
  const [zen, setZen] = useState<{ open: boolean; minutes: number }>({ open: false, minutes: 45 });
  const [vaultReady, setVaultReady] = useState(false);
  const [storageFallback, setStorageFallback] = useState(false);

  /** Hydrate the in-memory OS state from the browser vault before the first load. */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const available = await idbAvailable();
        if (cancelled) return;
        if (!available) {
          setStorageFallback(true);
          setVaultReady(true);
          return;
        }
        const snap = await hydrateSnapshot();
        if (!cancelled && snap) applySnapshot(snap);
      } catch {
        if (!cancelled) setStorageFallback(true);
      } finally {
        if (!cancelled) setVaultReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** Persist the state after every dashboard refresh (the app's single write path). */
  useEffect(() => {
    if (!vaultReady || storageFallback || !dash) return;
    void (async () => {
      try {
        const { persistSnapshot } = await import("./storage/vaultDb");
        await persistSnapshot();
      } catch {
        /* storage hiccup — the in-memory state is still authoritative */
      }
    })();
  }, [dash, vaultReady, storageFallback]);

  /** Stale-while-revalidate: never unmount the previous dashboard while refetching. */
  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [nextDash, nextInbox, nextCollectors] = await Promise.all([
        api.getDashboard(),
        api.getInbox(),
        api.getCollectors(),
      ]);
      setDash(nextDash);
      setInbox(nextInbox);
      setCollectors(nextCollectors);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach the My-Day backend API.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (checking || !vaultReady) return;
    void load();
  }, [checking, vaultReady, load]);

  useEffect(() => {
    const id = window.setInterval(() => void load(), 120_000);
    return () => window.clearInterval(id);
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSpotlightOpen((v) => !v);
      }
      if (e.key === "Escape") setSpotlightOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pending = useMemo(
    () => (inbox?.approvals ?? []).filter((a) => a.status === "pending"),
    [inbox]
  );

  /** Fill the empty vault with the deterministic 14-day sample, then refresh. */
  const loadSample = useCallback(async () => {
    const { loadSampleData } = await import("./sandbox/api");
    loadSampleData();
    await load();
  }, [load]);

  const paused = useMemo(() => {
    const until = collectors?.privacy.privacy_pause_until;
    return Boolean(until) && new Date(until as string).getTime() > Date.now();
  }, [collectors]);

  const health = useMemo(() => {
    const list = collectors?.collectors ?? [];
    const laptop = list.find((c) => c.id === "activitywatch");
    const android = list.find((c) => c.id === "android_companion");
    return {
      laptop: Boolean(laptop?.enabled) && laptop?.last_status !== "error",
      android: (android?.last_ingested_count ?? 0) > 0 && Boolean(android?.enabled),
    };
  }, [collectors]);

  const togglePause = async () => {
    if (!collectors) return;
    const next: PrivacyConfig = {
      ...collectors.privacy,
      privacy_pause_until: paused ? null : new Date(Date.now() + 30 * 60_000).toISOString(),
    };
    try {
      await api.updatePrivacy(next);
      setCollectors({ ...collectors, privacy: next });
    } catch {
      setError("Could not update the privacy pause state.");
    }
  };

  const resolveApproval = async (id: number, decision: "approve" | "reject") => {
    try {
      await api.resolveApproval(id, decision);
      await load();
    } catch {
      setError("Could not resolve that proposal.");
    }
  };

  const handleCite = (citation: MetricCitation) => {
    if (citation.target.kind === "timeline" && citation.target.category) {
      setFocusCategory(citation.target.category);
      setActiveApp("timeline");
      return;
    }
    if (citation.target.app) setActiveApp(citation.target.app);
  };

  const openFuture = (req: SimulatorRequest) => {
    setFutureSeed(req);
    setActiveApp("future");
  };

  const selectApp = (id: OSAppId) => {
    if (id === "zen") {
      setZen({ open: true, minutes: 45 });
      return;
    }
    setActiveApp(id);
  };

  const switchToSandbox = () => {
    setApiMode("sandbox");
    setModeOverride("sandbox");
    setError(null);
    setLoading(true);
    void load();
  };

  const workspace = OS_APPS.find((a) => a.id === activeApp)?.label ?? "Today";

  return (
    <div className="min-h-screen" style={{ background: "var(--canvas)" }}>
      <TopBar
        dashboard={dash}
        mode={mode}
        period={period}
        periodLabel={periodLabel}
        themeMode={themeMode}
        onThemeMode={setThemeMode}
        workspace={workspace}
        onOpenSpotlight={() => setSpotlightOpen(true)}
        pending={pending}
        onResolve={(id, decision) => void resolveApproval(id, decision)}
        paused={paused}
        onTogglePause={() => void togglePause()}
        health={health}
        onOpenProfile={() => setSettingsOpen(true)}
      />

      {refreshing && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px] overflow-hidden">
          <div className="h-full w-1/3 bg-[#4F5BD5]/60" style={{ animation: "shimmer 1.1s ease-in-out infinite" }} />
        </div>
      )}

      <main className="mx-auto max-w-[1560px] px-3 pb-[104px] pt-3.5 sm:px-5">
        {storageFallback && (
          <div
            role="status"
            className="mb-3 rounded-[16px] border border-[#E5C363] bg-[#FFF7E6] px-3 py-2"
          >
            <span className="flex items-center gap-1.5 text-[11.5px] text-[#5C4400]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              This browser is blocking local database storage, so My-Day is running on
              in-memory storage — records last until you close the tab. Nothing crashed
              and nothing was sent anywhere.
            </span>
          </div>
        )}

        {error && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[16px] border border-[#F3D6D1] bg-[#FBEDEB] px-3 py-2">
            <span className="flex items-center gap-1.5 text-[11.5px] text-[#9A3A28]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {mode === "live"
                ? "Local backend unreachable — start uvicorn on port 8000, or explore the sandbox."
                : "Sandbox request failed. Reload to reseed the demo dataset."}
            </span>
            <div className="flex gap-1.5">
              {mode === "live" && (
                <button
                  type="button"
                  onClick={switchToSandbox}
                  className="cursor-pointer rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-white"
                >
                  Use sandbox
                </button>
              )}
              <button
                type="button"
                onClick={() => void load()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#F3D6D1] px-2.5 py-1 text-[11px] font-medium text-[#9A3A28]"
              >
                <RefreshCw className="h-3 w-3" /> Retry
              </button>
            </div>
          </div>
        )}

        {dash && mode === "sandbox" && dash.timeline_events.length === 0 && (
          <div className="os-card mb-3.5 p-6 text-center">
            <p className="text-[14px] font-semibold text-[#0F172A]">Your vault is empty — by design</p>
            <p className="mx-auto mt-1 max-w-[52ch] text-[12px] leading-relaxed text-[#475569]">
              Every entry you make is stored only in this browser. Start with a 5-second
              quick-log, or fill the OS with 14 days of sample data to see briefs, energy
              and trajectory working.
            </p>
            <p className="mt-2 text-[12px] text-[#55625F]">
              Try the quick-log with: <span className="font-medium text-[#0F172A]">&ldquo;coffee 8:10&rdquo;</span>,{" "}
              <span className="font-medium text-[#0F172A]">&ldquo;deep work 90m&rdquo;</span> or{" "}
              <span className="font-medium text-[#0F172A]">&ldquo;walked 20 min&rdquo;</span>
            </p>
            <button
              type="button"
              onClick={() => void loadSample()}
              className="mt-3 cursor-pointer rounded-lg bg-[#0F172A] px-3.5 py-1.5 text-[11.5px] font-semibold text-white"
            >
              Load 14-day sample data
            </button>
          </div>
        )}

        {loading && !dash ? (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="os-card h-[248px] animate-pulse bg-white/70" />
            ))}
            <div className="os-card h-[92px] animate-pulse bg-white/70 md:col-span-3" />
          </div>
        ) : dash ? (
          <Suspense fallback={<AppFallback />}>
            {activeApp === "today" && <TodayApp dash={dash} onChanged={load} />}
            {activeApp === "timeline" && (
              <TimelineApp
                dash={dash}
                focus={focusCategory}
                onClearFocus={() => setFocusCategory(null)}
                onChanged={load}
              />
            )}
            {activeApp === "fuel" && <FuelApp dash={dash} onChanged={load} />}
            {activeApp === "future" && (
              <FutureMirrorApp dash={dash} seed={futureSeed} onSeedApplied={() => setFutureSeed(null)} />
            )}
            {activeApp === "studio" && <StudioApp dash={dash} onChanged={load} />}
          </Suspense>
        ) : (
          <div className="os-card p-8 text-center">
            <p className="text-[13px] font-semibold text-[#0F172A]">No day data yet</p>
            <p className="mt-1 text-[12px] text-[#55625F]">
              Log a meal or sync telemetry to populate the OS, or continue in the sandbox showcase.
            </p>
            <button
              type="button"
              onClick={switchToSandbox}
              className="mt-3 cursor-pointer rounded-lg bg-[#0F172A] px-3 py-1.5 text-[11.5px] font-semibold text-white"
            >
              Explore sandbox
            </button>
          </div>
        )}
      </main>

      <OSDock active={activeApp} onSelect={selectApp} badge={pending.length} />

      <CommandSpotlight
        open={spotlightOpen}
        onClose={() => setSpotlightOpen(false)}
        onSaved={load}
        onOpenFuture={openFuture}
        onCite={handleCite}
        onStartFocus={(minutes) => setZen({ open: true, minutes })}
      />

      {zen.open && dash && (
        <ZenFocus
          minutes={zen.minutes}
          goalTitle={dash.goals[0]?.title ?? "Daily deep work target"}
          distractionMinutes={dash.hud.distraction_minutes}
          onClose={() => setZen({ open: false, minutes: zen.minutes })}
          onLogged={load}
        />
      )}

      {settingsOpen && dash && (
        <ProfileSettingsModal
          profile={dash.profile}
          onClose={() => setSettingsOpen(false)}
          onSaved={load}
        >
          <div className="mt-4 border-t border-[#E7E9EE] pt-4">
            <VaultPanel onLoadSample={() => void loadSample()} />
          </div>
        </ProfileSettingsModal>
      )}
    </div>
  );
}

export default App;
