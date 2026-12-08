import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  Command,
  Laptop,
  Moon,
  Search,
  Settings2,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Sun,
  Sunrise,
  Sunset,
  X,
} from "lucide-react";
import type { ApiMode } from "../api/client";
import type { AgentApproval, DashboardResponse } from "../types/chronos";
import { useClock } from "./useClock";
import { THEME_LABELS, type CanvasPeriod, type ThemeMode } from "./useCircadianTheme";

interface Props {
  dashboard: DashboardResponse | null;
  mode: ApiMode;
  period: CanvasPeriod;
  periodLabel: string;
  themeMode: ThemeMode;
  onThemeMode: (mode: ThemeMode) => void;
  workspace: string;
  onOpenSpotlight: () => void;
  pending: AgentApproval[];
  onResolve: (id: number, decision: "approve" | "reject") => void;
  paused: boolean;
  onTogglePause: () => void;
  health: { laptop: boolean; android: boolean };
  onOpenProfile: () => void;
}

const PERIOD_ICON = {
  morning: Sunrise,
  midday: Sun,
  evening: Sunset,
  latenight: Moon,
} as const;

function fmtHours(hours: number): string {
  const total = Math.max(0, Math.round(hours * 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

const nf = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function TopBar({
  dashboard,
  mode,
  period,
  periodLabel,
  themeMode,
  onThemeMode,
  workspace,
  onOpenSpotlight,
  pending,
  onResolve,
  paused,
  onTogglePause,
  health,
  onOpenProfile,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const now = useClock(1000);
  const tz = dashboard?.profile.timezone ?? "Asia/Kolkata";
  const clock = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: tz,
  }).format(now);

  const PeriodIcon = PERIOD_ICON[period];
  const hud = dashboard?.hud;
  const intake = hud?.intake_kcal ?? 0;
  const burn = dashboard?.energy.blended_tdee_kcal ?? hud?.approx_burn_kcal ?? 0;
  const pct = burn > 0 ? Math.min(1, intake / burn) : 0;
  const isLive = mode === "live";

  const island = (
    <motion.div
      layout
      transition={{ type: "spring", stiffness: 320, damping: 32, mass: 0.7 }}
      className="glass w-full overflow-hidden rounded-[22px] shadow-[var(--elev-2)] lg:w-auto"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label="My-Day Pulse — daylight, energy and agent approvals"
        className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left lg:w-auto"
      >
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="breathe absolute inset-0 rounded-full bg-[#4F5BD5]/45" />
          <span className="relative h-2 w-2 rounded-full bg-[#4F5BD5]" />
        </span>

        <span className="mono text-[12.5px] font-medium text-[#0F172A]">
          {hud ? `${fmtHours(hud.waking_hours_remaining)} left` : "Connecting…"}
        </span>

        <span className="hidden h-3.5 w-px bg-[var(--hairline-strong)] sm:block" />

        <span className="mono hidden items-baseline gap-1 text-[12px] text-[#475569] sm:flex">
          {nf.format(intake)}
          <span className="text-[#94A3B8]">/</span>
          <span className="text-[#64748B]">{nf.format(burn)}</span>
          <span className="text-[10px] text-[#94A3B8]">kcal</span>
        </span>

        <span className="hidden h-1.5 w-11 overflow-hidden rounded-full bg-[#0F172A]/8 md:block">
          <motion.span
            className="block h-full rounded-full"
            style={{ background: pct > 0.66 ? "#B77A1E" : "#4F7A5F" }}
            animate={{ width: `${Math.round(pct * 100)}%` }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          />
        </span>

        {pending.length > 0 && (
          <span className="mono rounded-full bg-[#FBEDEB] px-1.5 py-0.5 text-[10px] font-semibold text-[#C05B4D]">
            {pending.length}
          </span>
        )}

        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#94A3B8] transition-transform duration-200 ${
            expanded ? "rotate-180" : ""
          }`}
        />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="island-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="w-full border-t border-[var(--hairline)] px-4 pb-3.5 pt-3 lg:w-[420px]">
              <div className="flex items-center justify-between">
                <span className="ui-label">AI Morning Briefing</span>
                <span className="mono text-[10px] text-[#94A3B8]">
                  {isLive ? "grounded · local" : "sandbox data"}
                </span>
              </div>

              <p className="mt-1.5 text-[13px] font-semibold leading-snug text-[#0F172A]">
                {dashboard?.brief.headline ?? "Waiting for the deterministic engines…"}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-[#64748B] line-clamp-2">
                {dashboard?.brief.bullets[0] ??
                  "Start the FastAPI backend on port 8000 to stream live daylight and energy metrics."}
              </p>

              {hud && (
                <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[#475569]">
                  <span>
                    Net{" "}
                    <b className="mono font-semibold text-[#0F172A]">
                      {hud.net_balance_kcal >= 0 ? "+" : "−"}
                      {nf.format(Math.abs(Math.round(hud.net_balance_kcal)))}
                    </b>{" "}
                    kcal
                  </span>
                  <span>
                    Focus{" "}
                    <b className="mono font-semibold text-[#4F7A5F]">
                      {(hud.deep_work_minutes / 60).toFixed(1)}h
                    </b>
                  </span>
                  <span>
                    Protein{" "}
                    <b className="mono font-semibold text-[#B77A1E]">
                      {Math.round((hud.protein_g / Math.max(hud.target_protein_g, 1)) * 100)}%
                    </b>
                  </span>
                </div>
              )}

              {pending.length > 0 && (
                <div className="mt-3 space-y-2">
                  <span className="ui-label">L2 Agent Approvals</span>
                  {pending.slice(0, 2).map((a) => (
                    <div
                      key={a.id}
                      className="rounded-xl border border-[var(--hairline)] bg-white/80 px-2.5 py-2"
                    >
                      <p className="text-[12px] font-medium leading-snug text-[#0F172A]">{a.summary}</p>
                      <p className="mt-0.5 line-clamp-1 text-[11px] text-[#64748B]">{a.reasoning}</p>
                      <div className="mt-1.5 flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => onResolve(a.id, "approve")}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#4F7A5F] px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-[#41664E]"
                        >
                          <Check className="h-3 w-3" /> Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => onResolve(a.id, "reject")}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--hairline-strong)] bg-white px-2 py-1 text-[11px] font-medium text-[#475569] transition hover:bg-[#F8FAFC]"
                        >
                          <X className="h-3 w-3" /> Reject
                        </button>
                        <span className="ml-auto self-center text-[10px] uppercase tracking-wide text-[#94A3B8]">
                          {a.skill_name}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={onTogglePause}
                role="switch"
                aria-checked={paused}
                className="mt-3 flex w-full cursor-pointer items-center justify-between rounded-xl border border-[var(--hairline)] bg-white/70 px-2.5 py-2 text-left transition hover:bg-white"
              >
                <span className="flex items-center gap-2 text-[12px] font-medium text-[#0F172A]">
                  {paused ? (
                    <ShieldOff className="h-3.5 w-3.5 text-[#C05B4D]" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5 text-[#4F7A5F]" />
                  )}
                  {paused ? "Tracking paused" : "Pause privacy tracking"}
                </span>
                <span
                  className={`relative h-4 w-7 rounded-full transition-colors ${
                    paused ? "bg-[#C05B4D]" : "bg-[#0F172A]/15"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-all ${
                      paused ? "left-3.5" : "left-0.5"
                    }`}
                  />
                </span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--hairline)]" style={{ background: "var(--canvas)" }}>
      <div className="mx-auto max-w-[1560px] px-3 sm:px-5">
        <div className="flex h-14 items-center justify-between gap-3">
          {/* Left cluster */}
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[#0F172A] text-[13px] font-semibold tracking-tight text-white">
              M
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold tracking-tight text-[#0F172A]">
                  My-Day OS
                </span>
                <span className="hidden truncate text-[11.5px] text-[#94A3B8] sm:inline">/ {workspace}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-medium ${
                    isLive ? "text-[#4F7A5F]" : "text-[#4F5BD5]"
                  }`}
                  title={
                    isLive
                      ? "Local Sync Active — reading and writing your real SQLite database and ./config files."
                      : "Web Sandbox Mode — the FastAPI backend is unreachable, so a deterministic 14-day dataset is driving the OS."
                  }
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${isLive ? "bg-[#4F7A5F]" : "bg-[#4F5BD5]"}`}
                  />
                  <span className="hidden sm:inline">{isLive ? "Local Sync Active" : "Web Sandbox Mode"}</span>
                </span>
                <span className="hidden h-2.5 w-px bg-[var(--hairline-strong)] md:block" />
                <span className="hidden items-center gap-1 text-[10px] font-medium text-[#64748B] md:inline-flex">
                  <PeriodIcon className="h-3 w-3" />
                  {periodLabel}
                </span>
              </div>
            </div>
          </div>

          {/* Center — Dynamic Island */}
          <div className="hidden flex-1 justify-center px-2 lg:flex">{island}</div>

          {/* Right cluster */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSpotlight}
              className="hidden cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--hairline-strong)] bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#475569] transition hover:bg-[#F8FAFC] md:inline-flex"
              title="Open the AI Spotlight (Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5 text-[#94A3B8]" />
              <span className="hidden lg:inline">Ask My-Day</span>
              <kbd className="mono ml-0.5 rounded border border-[var(--hairline)] bg-[#F8FAFC] px-1 py-px text-[10px] text-[#64748B]">
                <Command className="mr-0.5 inline h-2.5 w-2.5" />K
              </kbd>
            </button>

            <div
              className="hidden items-center gap-1.5 rounded-xl border border-[var(--hairline)] px-2 py-1.5 sm:flex"
              title={`Laptop collector ${health.laptop ? "online" : "offline"} · Android companion ${
                health.android ? "synced" : "not synced"
              }`}
            >
              <Laptop className={`h-3.5 w-3.5 ${health.laptop ? "text-[#4F7A5F]" : "text-[#CBD5E1]"}`} />
              <Smartphone className={`h-3.5 w-3.5 ${health.android ? "text-[#4F7A5F]" : "text-[#CBD5E1]"}`} />
            </div>

            <span className="mono hidden text-[12px] font-medium tabular-nums text-[#334155] sm:inline">
              {clock}
            </span>

            <select
              value={themeMode}
              onChange={(e) => onThemeMode(e.target.value as ThemeMode)}
              aria-label="Canvas theme"
              title="Canvas: Auto Circadian / Crisp White / Warm Paper"
              className="hidden cursor-pointer rounded-xl border border-[var(--hairline)] bg-transparent px-1.5 py-1.5 text-[11px] font-medium text-[#475569] outline-none lg:block"
            >
              {(Object.keys(THEME_LABELS) as ThemeMode[]).map((m) => (
                <option key={m} value={m}>
                  {THEME_LABELS[m]}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onOpenProfile}
              className="cursor-pointer rounded-xl border border-[var(--hairline)] bg-transparent p-1.5 text-[#475569] transition hover:bg-white"
              title="Profile & targets"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Island on narrow viewports */}
        <div className="pb-2 lg:hidden">{island}</div>
      </div>
    </header>
  );
}
