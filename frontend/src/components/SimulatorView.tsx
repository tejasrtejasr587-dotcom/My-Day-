import { useEffect, useState } from "react";
import { Sliders, TrendingDown, TrendingUp } from "lucide-react";
import { api } from "../api/client";
import type {
  CorrelationsResponse,
  SimulatorRequest,
  SimulatorResponse,
} from "../types/chronos";

function TrajectoryChart({ data }: { data: SimulatorResponse }) {
  const pts = data.points;
  if (pts.length === 0) return null;

  const w = 640;
  const h = 230;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 28;

  const allWeights = pts.flatMap((p) => [
    p.baseline_weight_kg,
    p.projected_weight_low_kg,
    p.projected_weight_high_kg,
  ]);
  const minW = Math.floor((Math.min(...allWeights) - 0.5) * 10) / 10;
  const maxW = Math.ceil((Math.max(...allWeights) + 0.5) * 10) / 10;
  const spanW = Math.max(1.0, maxW - minW);

  const toX = (idx: number) =>
    padL + (idx / Math.max(1, pts.length - 1)) * (w - padL - padR);
  const toY = (val: number) =>
    h - padB - ((val - minW) / spanW) * (h - padT - padB);

  const basePath = pts
    .map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.baseline_weight_kg).toFixed(1)}`)
    .join(" ");
  const projPath = pts
    .map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.projected_weight_kg).toFixed(1)}`)
    .join(" ");

  const upperBand = pts.map((p, i) => `${toX(i).toFixed(1)},${toY(p.projected_weight_high_kg).toFixed(1)}`);
  const lowerBand = [...pts]
    .reverse()
    .map((p, revI) => {
      const i = pts.length - 1 - revI;
      return `${toX(i).toFixed(1)},${toY(p.projected_weight_low_kg).toFixed(1)}`;
    });
  const bandPoints = [...upperBand, ...lowerBand].join(" ");

  const yTicks = [minW, minW + spanW / 2, maxW];

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-60">
      {yTicks.map((tick, idx) => {
        const y = toY(tick);
        return (
          <g key={idx}>
            <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#ECECF0" strokeWidth="1" />
            <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-[#86868B] text-[10px]">
              {tick.toFixed(1)}
            </text>
          </g>
        );
      })}

      <polygon points={bandPoints} fill="rgba(0, 113, 227, 0.12)" />
      <path d={basePath} fill="none" stroke="#8E8E93" strokeWidth="2" strokeDasharray="5 4" />
      <path d={projPath} fill="none" stroke="#0071E3" strokeWidth="2.8" strokeLinecap="round" />

      <text x={padL} y={h - 6} className="fill-[#86868B] text-[10px]">
        Day 1
      </text>
      <text x={toX(Math.floor(pts.length / 3))} y={h - 6} textAnchor="middle" className="fill-[#86868B] text-[10px]">
        Day 30
      </text>
      <text x={w - padR} y={h - 6} textAnchor="end" className="fill-[#86868B] text-[10px]">
        Day {pts.length}
      </text>
    </svg>
  );
}

export function SimulatorView() {
  const [windowDays, setWindowDays] = useState(14);
  const [correlations, setCorrelations] = useState<CorrelationsResponse | null>(null);
  const [simReq, setSimReq] = useState<SimulatorRequest>({
    horizon_days: 90,
    delta_kcal_day: -250,
    delta_workouts_week: 1,
    delta_late_screen_min: -45,
    delta_deep_work_min: 15,
  });
  const [simData, setSimData] = useState<SimulatorResponse | null>(null);

  useEffect(() => {
    api.getCorrelations(windowDays).then(setCorrelations).catch(console.error);
  }, [windowDays]);

  useEffect(() => {
    const timer = setTimeout(() => {
      api.projectSimulator(simReq).then(setSimData).catch(console.error);
    }, 90);
    return () => clearTimeout(timer);
  }, [simReq]);

  const strengthBadge = (label: string) => {
    if (label === "Consistent") return "bg-emerald-50 text-emerald-700 border-emerald-200";
    if (label === "Moderate") return "bg-blue-50 text-[#0071E3] border-blue-200";
    if (label === "Exploratory") return "bg-amber-50 text-amber-800 border-amber-200";
    return "bg-slate-100 text-slate-600 border-slate-200";
  };

  return (
    <div className="space-y-6">
      {/* Interactive What-If Future Simulator */}
      <section className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#1D1D1F] flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#0071E3]" />
              30 / 90-Day Deterministic Trajectory Simulator
            </h2>
            <p className="text-xs text-[#6E6E73]">
              Dynamic BMR adaptation + TEF coupling + Net MET amortization (no LLM math)
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() =>
                setSimReq({
                  horizon_days: 90,
                  delta_kcal_day: -300,
                  delta_workouts_week: 1,
                  delta_late_screen_min: -45,
                  delta_deep_work_min: 15,
                })
              }
              className="text-xs px-3 py-1 rounded-lg bg-[#F5F5F7] hover:bg-[#E8E8ED] font-medium cursor-pointer"
            >
              Steady Cut + Focus
            </button>
            <button
              type="button"
              onClick={() =>
                setSimReq({
                  horizon_days: 90,
                  delta_kcal_day: 250,
                  delta_workouts_week: 2,
                  delta_late_screen_min: -30,
                  delta_deep_work_min: 30,
                })
              }
              className="text-xs px-3 py-1 rounded-lg bg-[#F5F5F7] hover:bg-[#E8E8ED] font-medium cursor-pointer"
            >
              Lean Bulk + 4x Lift
            </button>
            <button
              type="button"
              onClick={() =>
                setSimReq({
                  horizon_days: 90,
                  delta_kcal_day: 0,
                  delta_workouts_week: 0,
                  delta_late_screen_min: 0,
                  delta_deep_work_min: 0,
                })
              }
              className="text-xs px-3 py-1 rounded-lg bg-[#F5F5F7] hover:bg-[#E8E8ED] font-medium cursor-pointer"
            >
              Reset Baseline
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Sliders */}
          <div className="space-y-4 bg-[#FBFBFD] border border-black/[0.05] rounded-xl p-4">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="font-medium text-[#1D1D1F]">Daily Intake Shift</span>
                <span className="font-semibold text-[#0071E3] tabular-nums">
                  {simReq.delta_kcal_day >= 0 ? `+${simReq.delta_kcal_day}` : simReq.delta_kcal_day} kcal/day
                </span>
              </div>
              <input
                type="range"
                min={-600}
                max={600}
                step={25}
                value={simReq.delta_kcal_day}
                onChange={(e) => setSimReq({ ...simReq, delta_kcal_day: Number(e.target.value) })}
                className="w-full accent-[#0071E3]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="font-medium text-[#1D1D1F]">Workouts / Week Delta</span>
                <span className="font-semibold text-[#0071E3] tabular-nums">
                  {simReq.delta_workouts_week >= 0
                    ? `+${simReq.delta_workouts_week}`
                    : simReq.delta_workouts_week}{" "}
                  sessions/wk
                </span>
              </div>
              <input
                type="range"
                min={-3}
                max={4}
                step={0.5}
                value={simReq.delta_workouts_week}
                onChange={(e) =>
                  setSimReq({ ...simReq, delta_workouts_week: Number(e.target.value) })
                }
                className="w-full accent-[#0071E3]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="font-medium text-[#1D1D1F]">Late-Night Phone Cut</span>
                <span className="font-semibold text-[#0071E3] tabular-nums">
                  {simReq.delta_late_screen_min} min/night
                </span>
              </div>
              <input
                type="range"
                min={-120}
                max={60}
                step={15}
                value={simReq.delta_late_screen_min}
                onChange={(e) =>
                  setSimReq({ ...simReq, delta_late_screen_min: Number(e.target.value) })
                }
                className="w-full accent-[#0071E3]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="font-medium text-[#1D1D1F]">Deep Work Block Shift</span>
                <span className="font-semibold text-[#0071E3] tabular-nums">
                  {simReq.delta_deep_work_min >= 0
                    ? `+${simReq.delta_deep_work_min}`
                    : simReq.delta_deep_work_min}{" "}
                  min/day
                </span>
              </div>
              <input
                type="range"
                min={-60}
                max={120}
                step={15}
                value={simReq.delta_deep_work_min}
                onChange={(e) =>
                  setSimReq({ ...simReq, delta_deep_work_min: Number(e.target.value) })
                }
                className="w-full accent-[#0071E3]"
              />
            </div>
          </div>

          {/* Chart & KPI Readouts */}
          <div className="lg:col-span-2 space-y-4">
            {simData && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl bg-[#FBFBFD] border border-black/[0.05] p-3">
                    <span className="text-[11px] text-[#6E6E73] block">Day 30 Weight</span>
                    <span className="text-lg font-semibold text-[#1D1D1F] tabular-nums">
                      {simData.day30_weight_kg.toFixed(1)} kg
                    </span>
                    <span className="block text-[11px] text-[#0071E3] tabular-nums">
                      {simData.day30_delta_kg >= 0 ? "+" : ""}
                      {simData.day30_delta_kg.toFixed(2)} kg
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#FBFBFD] border border-black/[0.05] p-3">
                    <span className="text-[11px] text-[#6E6E73] block">Day 90 Weight</span>
                    <span className="text-lg font-semibold text-[#1D1D1F] tabular-nums">
                      {simData.day90_weight_kg.toFixed(1)} kg
                    </span>
                    <span className="block text-[11px] text-[#0071E3] tabular-nums">
                      {simData.day90_delta_kg >= 0 ? "+" : ""}
                      {simData.day90_delta_kg.toFixed(2)} kg
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#FBFBFD] border border-black/[0.05] p-3">
                    <span className="text-[11px] text-[#6E6E73] block">Projected Intake</span>
                    <span className="text-lg font-semibold text-[#1D1D1F] tabular-nums">
                      {Math.round(simData.projected_intake_kcal)}
                    </span>
                    <span className="block text-[11px] text-[#6E6E73] tabular-nums">
                      vs {Math.round(simData.projected_tdee_day1_kcal)} burn
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#FBFBFD] border border-black/[0.05] p-3">
                    <span className="text-[11px] text-[#6E6E73] block">90d Deep Work</span>
                    <span className="text-lg font-semibold text-emerald-700 tabular-nums">
                      {simData.points[simData.points.length - 1]?.cumulative_deep_work_hrs.toFixed(0)}h
                    </span>
                    <span className="block text-[11px] text-[#6E6E73] tabular-nums">
                      {simData.projected_daily_deep_work_hrs.toFixed(1)}h / day
                    </span>
                  </div>
                </div>

                <div className="rounded-xl bg-[#FBFBFD] border border-black/[0.05] p-3">
                  <div className="flex items-center justify-between text-xs text-[#6E6E73] mb-1">
                    <span>Body Weight Trajectory (kg) · Shaded ±{simData.uncertainty_pct}% confidence band</span>
                    <span className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <span className="h-0.5 w-3 bg-[#8E8E93] inline-block" /> Baseline
                      </span>
                      <span className="inline-flex items-center gap-1 text-[#0071E3]">
                        <span className="h-0.5 w-3 bg-[#0071E3] inline-block" /> What-If
                      </span>
                    </span>
                  </div>
                  <TrajectoryChart data={simData} />
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Rolling Behavioral & Metabolic Correlations */}
      <section className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#1D1D1F]">
              Behavioral & Metabolic Correlations
            </h2>
            <p className="text-xs text-[#6E6E73]">
              Rolling Pearson r & Spearman ρ across completed behavioral days
            </p>
          </div>
          <div className="flex gap-1.5">
            {[7, 14, 30].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setWindowDays(d)}
                className={`text-xs px-3 py-1 rounded-lg font-medium cursor-pointer ${
                  windowDays === d
                    ? "bg-[#1D1D1F] text-white"
                    : "bg-[#F5F5F7] text-[#424245] hover:bg-[#E8E8ED]"
                }`}
              >
                {d}D Window
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {correlations?.insights.map((ins) => (
            <div
              key={ins.id}
              className="rounded-xl bg-[#FBFBFD] border border-black/[0.06] p-4 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#1D1D1F]">{ins.title}</h3>
                <span
                  className={`text-[11px] font-medium px-2 py-0.5 rounded-full border shrink-0 ${strengthBadge(
                    ins.strength_label
                  )}`}
                >
                  {ins.strength_label}
                </span>
              </div>

              <div className="flex items-center gap-4 text-xs tabular-nums">
                <span className="inline-flex items-center gap-1 font-semibold text-[#1D1D1F]">
                  {ins.direction === "negative" ? (
                    <TrendingDown className="h-3.5 w-3.5 text-rose-500" />
                  ) : (
                    <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
                  )}
                  Pearson r: {ins.pearson_r !== null ? ins.pearson_r.toFixed(2) : "—"}
                </span>
                <span className="text-[#6E6E73]">
                  Spearman ρ: {ins.spearman_rho !== null ? ins.spearman_rho.toFixed(2) : "—"}
                </span>
                <span className="text-[#86868B]">n = {ins.sample_size}</span>
              </div>

              <p className="text-xs text-[#424245] leading-relaxed">{ins.interpretation}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
