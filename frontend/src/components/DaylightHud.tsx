import { Activity, Brain, Flame, Sun, Moon } from "lucide-react";
import type { DailyBrief, DaylightHud } from "../types/chronos";

interface Props {
  hud: DaylightHud;
  brief: DailyBrief;
}

export function DaylightHudStrip({ hud, brief }: Props) {
  const dwHours = (hud.deep_work_minutes / 60).toFixed(1);
  const dwTargetHours = (hud.focus_target_minutes / 60).toFixed(1);
  const netAbs = Math.round(Math.abs(hud.net_balance_kcal));
  const isDeficit = hud.net_balance_kcal <= 0;
  const proteinPct = Math.min(100, Math.round((hud.protein_g / Math.max(hud.target_protein_g, 1)) * 100));

  return (
    <section className="space-y-4">
      {/* Daylight Waking Progress Strip */}
      <div className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-200/70">
              {hud.is_past_bedtime ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </span>
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-[#6E6E73]">
                Daylight Window · {hud.timezone}
              </p>
              <p className="text-sm font-semibold text-[#1D1D1F] tabular-nums">
                Wake {hud.wake_time_local} → Target Sleep {hud.target_sleep_time_local}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-right">
            <div>
              <span className="text-xs text-[#6E6E73] block">Elapsed</span>
              <span className="text-sm font-semibold text-[#1D1D1F] tabular-nums">
                {hud.waking_hours_elapsed.toFixed(1)}h
              </span>
            </div>
            <div className="h-6 w-px bg-black/[0.08]" />
            <div>
              <span className="text-xs text-[#6E6E73] block">
                {hud.is_past_bedtime ? "Bedtime Overrun" : "Remaining"}
              </span>
              {hud.is_past_bedtime ? (
                <span className="text-sm font-semibold text-rose-600 tabular-nums">
                  +{hud.bedtime_overrun_minutes}m past target
                </span>
              ) : (
                <span className="text-sm font-semibold text-[#0071E3] tabular-nums">
                  {hud.waking_hours_remaining.toFixed(1)}h left
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[#E8E8ED]">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              hud.is_past_bedtime ? "bg-rose-500" : "bg-[#0071E3]"
            }`}
            style={{ width: `${Math.min(100, Math.max(0, hud.daylight_progress_pct))}%` }}
          />
        </div>
        <div className="mt-2 flex items-center justify-between text-xs text-[#6E6E73]">
          <span>Local time {hud.current_local_time}</span>
          <span className="tabular-nums font-medium">{hud.daylight_progress_pct.toFixed(0)}% of waking window elapsed</span>
        </div>
      </div>

      {/* Three Clinical Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Deep Work vs Distraction */}
        <div className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium uppercase tracking-wider text-[#6E6E73]">
                Focus vs. Distraction
              </span>
              <Brain className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight text-[#1D1D1F] tabular-nums">
                {hud.deep_work_ratio_pct.toFixed(0)}%
              </span>
              <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-full">
                {dwHours}h / {dwTargetHours}h target
              </span>
            </div>
            <p className="mt-1.5 text-xs text-[#6E6E73] tabular-nums">
              {Math.round(hud.deep_work_minutes)}m focused · {Math.round(hud.distraction_minutes)}m distraction (merged wall-clock)
            </p>
          </div>
          <div className="mt-4">
            <div className="h-2 w-full rounded-full bg-[#E8E8ED] overflow-hidden flex">
              <div
                className="bg-emerald-600 h-full"
                style={{ width: `${Math.min(100, hud.deep_work_ratio_pct)}%` }}
              />
              <div
                className="bg-rose-400 h-full"
                style={{ width: `${Math.max(0, 100 - hud.deep_work_ratio_pct)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 2: Energy Balance & Protein */}
        <div className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium uppercase tracking-wider text-[#6E6E73]">
                Energy Balance
              </span>
              <Flame className="h-4 w-4 text-amber-600" />
            </div>
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-3xl font-semibold tracking-tight text-[#1D1D1F] tabular-nums">
                {isDeficit ? `-${netAbs}` : `+${netAbs}`}
              </span>
              <span className="text-xs text-[#6E6E73]">kcal {isDeficit ? "deficit" : "surplus"}</span>
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                  hud.is_calibrated
                    ? "bg-blue-50 text-[#0071E3] border-blue-200/80"
                    : "bg-amber-50 text-amber-800 border-amber-200/80"
                }`}
              >
                {hud.is_calibrated
                  ? "Adaptive TDEE"
                  : `Approx Burn ±${hud.uncertainty_pct.toFixed(0)}%`}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-[#6E6E73] tabular-nums">
              Intake <strong className="text-[#1D1D1F]">{Math.round(hud.intake_kcal)}</strong> vs Burn{" "}
              <strong className="text-[#1D1D1F]">{Math.round(hud.approx_burn_kcal)}</strong> kcal
            </p>
          </div>

          <div className="mt-4">
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#6E6E73]">Protein Progress</span>
              <span className="font-medium text-[#1D1D1F] tabular-nums">
                {hud.protein_g.toFixed(0)}g / {hud.target_protein_g.toFixed(0)}g ({proteinPct}%)
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#E8E8ED] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#0071E3] transition-all"
                style={{ width: `${proteinPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 3: Routine Adherence & Clinical Brief */}
        <div className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium uppercase tracking-wider text-[#6E6E73]">
                Routine Adherence
              </span>
              <Activity className="h-4 w-4 text-[#0071E3]" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight text-[#1D1D1F] tabular-nums">
                {hud.routine_adherence_pct.toFixed(0)}%
              </span>
              <span className="text-xs text-[#6E6E73]">
                {brief.narrator_mode === "llm" ? "AI Brief" : "Deterministic Brief"}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#424245] line-clamp-3">
              {brief.summary}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
