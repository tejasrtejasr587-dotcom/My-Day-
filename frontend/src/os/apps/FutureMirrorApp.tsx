import { useEffect, useMemo, useRef, useState } from "react";
import { Compass, Moon, Sparkles, Target, TrendingDown } from "lucide-react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../../api/client";
import type { CorrelationsResponse, DashboardResponse, SimulatorRequest, SimulatorResponse } from "../../types/chronos";

function clockLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[11.5px] font-medium text-[#334155]">{label}</span>
        <span className="mono text-[11.5px] font-semibold text-[#4F5BD5]">{format(value)}</span>
      </div>
      <input
        type="range"
        className="os-range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
    </div>
  );
}

export function FutureMirrorApp({
  dash,
  seed,
  onSeedApplied,
}: {
  dash: DashboardResponse;
  seed: SimulatorRequest | null;
  onSeedApplied: () => void;
}) {
  const phoneNow = Math.round(
    dash.timeline_events
      .filter((e) => e.source === "android" && e.category === "distraction")
      .reduce((s, e) => s + e.duration_sec / 60, 0)
  );
  const bedtimeBaseline = Number(dash.profile.target_sleep_time.slice(0, 2)) * 60 + Number(dash.profile.target_sleep_time.slice(3, 5));
  const deepBaseline = Math.max(1, Math.round((dash.hud.deep_work_minutes / 60) * 10) / 10);

  const [bedtime, setBedtime] = useState(bedtimeBaseline); // minutes from midnight
  const [phoneLimit, setPhoneLimit] = useState(Math.max(15, phoneNow));
  const [deepWorkHrs, setDeepWorkHrs] = useState(deepBaseline);
  const [calorieDelta, setCalorieDelta] = useState(0);
  const [workouts, setWorkouts] = useState(3.2);

  const [sim, setSim] = useState<SimulatorResponse | null>(null);
  const [corr, setCorr] = useState<CorrelationsResponse | null>(null);
  const [pending, setPending] = useState(false);
  const appliedSeed = useRef<SimulatorRequest | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getCorrelations(14)
      .then((c) => {
        if (!cancelled) setCorr(c);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!seed || appliedSeed.current === seed) return;
    appliedSeed.current = seed;
    setCalorieDelta(seed.delta_kcal_day);
    setWorkouts(Math.max(0, Math.min(7, 3.2 + seed.delta_workouts_week)));
    setDeepWorkHrs(Math.max(0.5, Math.min(9, deepBaseline + seed.delta_deep_work_min / 60)));
    setPhoneLimit(Math.max(0, Math.min(240, phoneNow + seed.delta_late_screen_min)));
    onSeedApplied();
  }, [seed, deepBaseline, phoneNow, onSeedApplied]);

  const request = useMemo<SimulatorRequest>(() => {
    const bedtimeCut = Math.max(-120, Math.min(120, bedtime - bedtimeBaseline));
    const phoneCut = Math.max(-120, Math.min(120, phoneLimit - phoneNow));
    return {
      horizon_days: 90,
      delta_kcal_day: calorieDelta,
      delta_workouts_week: Math.round((workouts - 3.2) * 10) / 10,
      delta_late_screen_min: Math.max(-180, Math.min(120, bedtimeCut + phoneCut)),
      delta_deep_work_min: Math.round((deepWorkHrs - deepBaseline) * 60),
    };
  }, [bedtime, bedtimeBaseline, phoneLimit, phoneNow, calorieDelta, workouts, deepWorkHrs, deepBaseline]);

  useEffect(() => {
    let cancelled = false;
    setPending(true);
    const handle = window.setTimeout(() => {
      api
        .projectSimulator(request)
        .then((res) => {
          if (!cancelled) setSim(res);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setPending(false);
        });
    }, 110);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [request]);

  const chartData = useMemo(
    () =>
      (sim?.points ?? []).map((p) => ({
        day: p.day_index,
        projected: p.projected_weight_kg,
        baseline: p.baseline_weight_kg,
        bandBase: p.projected_weight_low_kg,
        bandSpan: Math.max(0, p.projected_weight_high_kg - p.projected_weight_low_kg),
      })),
    [sim]
  );

  const target = dash.goals[0]?.target_value ?? 70;
  const goalDate = sim?.points.find((p) => p.projected_weight_kg <= target)?.date ?? null;
  const lastPoint = sim?.points[sim.points.length - 1];
  const deepGain = lastPoint ? lastPoint.cumulative_deep_work_hrs - lastPoint.baseline_deep_work_hrs : 0;
  const day90 = sim?.day90_weight_kg ?? 0;
  const day30 = sim?.day30_weight_kg ?? 0;

  const futureNote = sim
    ? goalDate
      ? `If you hold this, you cross ${target.toFixed(1)} kg around ${new Date(goalDate).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        })}. That is ${Math.abs(sim.day90_delta_kg).toFixed(1)} kg down by day 90, with ${Math.round(
          deepGain
        )} extra deep-work hours banked. The version of you at day 90 mostly remembers the evenings you closed the phone early, not the perfect days.`
      : `On this trajectory you land at ${day90.toFixed(1)} kg by day 90 — ${Math.abs(sim.day90_delta_kg).toFixed(
          1
        )} kg from today, not quite ${target.toFixed(1)} kg yet. You still bank ${Math.round(
          deepGain
        )} extra deep-work hours, which is the part future you actually notices.`
    : "Move a slider to see the trajectory.";

  return (
    <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
      {/* Sliders */}
      <div className="os-card p-4 xl:col-span-4">
        <div className="flex items-start justify-between">
          <div>
            <span className="ui-label flex items-center gap-1.5">
              <Compass className="h-3 w-3" /> What-if controls
            </span>
            <p className="mt-0.5 text-[11.5px] text-[#64748B]">
              Deterministic day-by-day model · no LLM arithmetic
            </p>
          </div>
          {pending && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#4F5BD5]" />}
        </div>

        <div className="mt-3 space-y-3.5">
          <Slider
            label="Target bedtime"
            value={bedtime}
            min={20 * 60}
            max={26 * 60}
            step={15}
            format={(v) => clockLabel(v)}
            onChange={setBedtime}
          />
          <Slider
            label="Daily phone limit"
            value={phoneLimit}
            min={0}
            max={240}
            step={15}
            format={(v) => `${v}m`}
            onChange={setPhoneLimit}
          />
          <Slider
            label="Daily deep work"
            value={deepWorkHrs}
            min={0.5}
            max={9}
            step={0.5}
            format={(v) => `${v.toFixed(1)}h`}
            onChange={setDeepWorkHrs}
          />
          <Slider
            label="Calorie delta"
            value={calorieDelta}
            min={-600}
            max={400}
            step={25}
            format={(v) => `${v >= 0 ? "+" : ""}${v} kcal`}
            onChange={setCalorieDelta}
          />
          <Slider
            label="Workouts / week"
            value={workouts}
            min={0}
            max={7}
            step={0.5}
            format={(v) => `${v.toFixed(1)}×`}
            onChange={setWorkouts}
          />
        </div>

        <div className="mt-3 flex gap-1.5">
          <button
            type="button"
            onClick={() => {
              setBedtime(bedtimeBaseline - 45);
              setPhoneLimit(Math.max(15, phoneNow - 45));
              setDeepWorkHrs(Math.min(9, deepBaseline + 0.5));
              setCalorieDelta(-250);
              setWorkouts(4.2);
            }}
            className="flex-1 cursor-pointer rounded-lg bg-[#0F172A] px-2 py-1.5 text-[10.5px] font-medium text-white"
          >
            Steady cut + focus
          </button>
          <button
            type="button"
            onClick={() => {
              setBedtime(bedtimeBaseline);
              setPhoneLimit(Math.max(15, phoneNow));
              setDeepWorkHrs(deepBaseline);
              setCalorieDelta(0);
              setWorkouts(3.2);
            }}
            className="cursor-pointer rounded-lg border border-[var(--hairline-strong)] px-2 py-1.5 text-[10.5px] font-medium text-[#475569]"
          >
            Reset
          </button>
        </div>
      </div>

      {/* Chart + KPIs */}
      <div className="space-y-3.5 xl:col-span-8">
        <div className="os-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <span className="ui-label flex items-center gap-1.5">
                <TrendingDown className="h-3 w-3 text-[#4F7A5F]" /> 90-day life projection
              </span>
              <p className="mt-0.5 text-[11.5px] text-[#64748B]">
                Body weight with ±{sim?.uncertainty_pct ?? 10}% confidence band · baseline dashed
              </p>
            </div>
            <div className="flex gap-3 text-right">
              <div>
                <span className="ui-label">Day 30</span>
                <p className="mono text-[13px] font-semibold text-[#0F172A]">{day30.toFixed(1)} kg</p>
              </div>
              <div>
                <span className="ui-label">Day 90</span>
                <p className="mono text-[13px] font-semibold text-[#4F5BD5]">{day90.toFixed(1)} kg</p>
              </div>
            </div>
          </div>

          <div className="mt-2 h-[214px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 6, right: 6, bottom: 0, left: -20 }}>
                <defs>
                  <linearGradient id="bandFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#4F5BD5" stopOpacity={0.16} />
                    <stop offset="100%" stopColor="#4F5BD5" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(15,23,42,0.06)" vertical={false} />
                <XAxis
                  dataKey="day"
                  tick={{ fontSize: 9.5, fill: "#94A3B8" }}
                  tickLine={false}
                  axisLine={{ stroke: "rgba(15,23,42,0.08)" }}
                  ticks={[1, 30, 60, 90]}
                />
                <YAxis
                  domain={["dataMin - 0.6", "dataMax + 0.6"]}
                  tick={{ fontSize: 9.5, fill: "#94A3B8" }}
                  tickLine={false}
                  axisLine={false}
                  width={44}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 10,
                    border: "1px solid rgba(15,23,42,0.08)",
                    fontSize: 11,
                    boxShadow: "var(--elev-2)",
                  }}
                  labelFormatter={(v) => `Day ${v}`}
                  formatter={(value, name) =>
                    name === "projected" || name === "baseline"
                      ? [`${Number(value).toFixed(2)} kg`, name === "projected" ? "What-if" : "Baseline"]
                      : [null, null]
                  }
                />
                <Area dataKey="bandBase" stackId="band" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area dataKey="bandSpan" stackId="band" stroke="none" fill="url(#bandFill)" isAnimationActive={false} />
                <Line
                  type="monotone"
                  dataKey="baseline"
                  stroke="rgba(15,23,42,0.22)"
                  strokeWidth={1.6}
                  strokeDasharray="5 4"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="projected"
                  stroke="#4F5BD5"
                  strokeWidth={2.4}
                  dot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <div className="os-card px-3.5 py-2.5">
            <span className="ui-label flex items-center gap-1">
              <Target className="h-3 w-3" /> Goal date
            </span>
            <p className="mono text-[14px] font-semibold text-[#0F172A]">
              {goalDate
                ? new Date(goalDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
                : "Beyond 90d"}
            </p>
            <p className="text-[10px] text-[#94A3B8]">target {target.toFixed(1)} kg</p>
          </div>
          <div className="os-card px-3.5 py-2.5">
            <span className="ui-label flex items-center gap-1">
              <TrendingDown className="h-3 w-3" /> 90-day change
            </span>
            <p className="mono text-[14px] font-semibold text-[#4F7A5F]">
              {(sim?.day90_delta_kg ?? 0) >= 0 ? "+" : "−"}
              {Math.abs(sim?.day90_delta_kg ?? 0).toFixed(1)} kg
            </p>
            <p className="text-[10px] text-[#94A3B8]">vs {(sim?.starting_weight_kg ?? 0).toFixed(1)} kg today</p>
          </div>
          <div className="os-card px-3.5 py-2.5">
            <span className="ui-label flex items-center gap-1">
              <Sparkles className="h-3 w-3" /> Deep work banked
            </span>
            <p className="mono text-[14px] font-semibold text-[#4F5BD5]">+{Math.round(deepGain)}h</p>
            <p className="text-[10px] text-[#94A3B8]">
              {(sim?.projected_daily_deep_work_hrs ?? 0).toFixed(1)}h/day projected
            </p>
          </div>
        </div>

        {/* Future-you note */}
        <div className="rounded-[18px] border border-[#DDE2F7] bg-[#EEF0FB] p-4">
          <span className="ui-label flex items-center gap-1.5 text-[#4F5BD5]">
            <Moon className="h-3 w-3" /> Note from 90-Day Future You
          </span>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#334155]">{futureNote}</p>
        </div>

        {corr && corr.insights.length > 0 && (
          <div className="os-card p-4">
            <span className="ui-label">Rolling correlations · {corr.window_days}d</span>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {corr.insights.slice(0, 2).map((ins) => (
                <div key={ins.id} className="rounded-xl border border-[var(--hairline)] bg-[#FBFBFD] p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[11.5px] font-semibold leading-snug text-[#0F172A]">{ins.title}</p>
                    <span className="shrink-0 rounded-full border border-[var(--hairline)] px-1.5 py-0.5 text-[9px] font-medium text-[#64748B]">
                      {ins.strength_label}
                    </span>
                  </div>
                  <p className="mono mt-1 text-[10.5px] text-[#64748B]">
                    r {ins.pearson_r === null ? "—" : ins.pearson_r.toFixed(2)} · ρ{" "}
                    {ins.spearman_rho === null ? "—" : ins.spearman_rho.toFixed(2)} · n {ins.sample_size}
                  </p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-[#94A3B8]">{ins.interpretation}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
