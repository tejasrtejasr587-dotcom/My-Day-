import { useState } from "react";
import { BadgeCheck, ChevronDown, ChevronUp, Flame, Scale, Search, Sparkles } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../../api/client";
import { QuickLogBar } from "../../components/QuickLogBar";
import type { DashboardResponse, NutritionLog, ParsedFoodItem } from "../../types/chronos";

const nf = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function confidenceTone(label: string) {
  return label === "Database Match"
    ? "bg-[#EEF4EF] text-[#4F7A5F] border-[#D9E6DC]"
    : "bg-[#FBF3E3] text-[#B77A1E] border-[#F0E0C2]";
}

function MacroPill({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-baseline gap-1 rounded-md bg-[#0F172A]/4 px-1.5 py-0.5">
      <span className="text-[9.5px] uppercase tracking-wide text-[#94A3B8]">{label}</span>
      <span className="mono text-[10.5px] font-semibold text-[#334155]">{value}</span>
    </span>
  );
}

function ItemRow({
  item,
  index,
  logId,
  onChanged,
}: {
  item: ParsedFoodItem;
  index: number;
  logId: number;
  onChanged: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [query, setQuery] = useState("");

  const patch = async (payload: { grams?: number; food_id?: string }) => {
    setBusy(true);
    try {
      await api.patchNutritionItem(logId, { item_patches: [{ index, ...payload }] });
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const swap = async () => {
    if (!query.trim()) return;
    const results = await api.searchFoods(query.trim());
    if (results.length > 0) {
      await patch({ food_id: results[0].id });
      setSwapping(false);
      setQuery("");
    }
  };

  return (
    <div className="rounded-lg border border-[var(--hairline)] bg-white px-2.5 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[12px] font-medium text-[#0F172A]">{item.matched_name}</span>
            <span
              className={`shrink-0 rounded border px-1 py-px text-[9px] font-semibold ${confidenceTone(
                item.confidence_label
              )}`}
              title={`${item.confidence_label} · ${Math.round(item.confidence_score * 100)}% · ${item.source_dataset}`}
            >
              {item.source_dataset.replace("_", " ")}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <MacroPill label="kcal" value={`${Math.round(item.kcal)}`} />
            <MacroPill label="P" value={`${item.protein_g.toFixed(1)}`} />
            <MacroPill label="C" value={`${item.carbs_g.toFixed(1)}`} />
            <MacroPill label="F" value={`${item.fat_g.toFixed(1)}`} />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setSwapping((v) => !v)}
            aria-label="Swap food"
            className="cursor-pointer rounded-md border border-[var(--hairline)] p-1 text-[#64748B] hover:bg-[#F8FAFC]"
          >
            <Search className="h-3 w-3" />
          </button>
          <div className="flex items-center rounded-md border border-[var(--hairline)]">
            <button
              type="button"
              disabled={busy || item.grams <= 10}
              onClick={() => patch({ grams: Math.max(5, item.grams - 10) })}
              aria-label="Decrease portion by 10 grams"
              className="cursor-pointer px-1 py-0.5 text-[#475569] disabled:opacity-30"
            >
              <ChevronDown className="h-3 w-3" />
            </button>
            <span className="mono w-11 text-center text-[10.5px] font-semibold text-[#0F172A]">
              {Math.round(item.grams)}g
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => patch({ grams: item.grams + 10 })}
              aria-label="Increase portion by 10 grams"
              className="cursor-pointer px-1 py-0.5 text-[#475569] disabled:opacity-30"
            >
              <ChevronUp className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {swapping && (
        <div className="mt-1.5 flex items-center gap-1">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void swap();
              if (e.key === "Escape") setSwapping(false);
            }}
            placeholder="Swap to… (e.g. paneer, oats)"
            autoFocus
            className="min-w-0 flex-1 rounded-md border border-[var(--hairline-strong)] px-1.5 py-1 text-[11px] outline-none focus:border-[#4F5BD5]/50"
          />
          <button
            type="button"
            onClick={() => void swap()}
            className="cursor-pointer rounded-md bg-[#0F172A] px-2 py-1 text-[10.5px] font-medium text-white"
          >
            Swap
          </button>
        </div>
      )}
    </div>
  );
}

function MealCard({
  log,
  onChanged,
}: {
  log: NutritionLog;
  onChanged: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="rounded-xl border border-[var(--hairline)] bg-[#FCFCFD] p-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-start justify-between gap-2 text-left"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] font-semibold capitalize text-[#0F172A]">{log.meal_type}</span>
            {log.is_verified && <BadgeCheck className="h-3 w-3 text-[#4F7A5F]" />}
            <span className="mono text-[10px] text-[#94A3B8]">
              {new Date(log.timestamp).toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              })}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[11px] text-[#64748B]">{log.raw_text}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="mono text-[13px] font-semibold text-[#B77A1E]">{Math.round(log.total_kcal)}</p>
          <p className="text-[9.5px] text-[#94A3B8]">kcal</p>
        </div>
      </button>

      {open && (
        <div className="mt-1.5 space-y-1">
          {log.items.map((item, idx) => (
            <ItemRow key={`${log.id}-${idx}`} item={item} index={idx} logId={log.id} onChanged={onChanged} />
          ))}
          <div className="flex flex-wrap items-center gap-1 pl-0.5 text-[10px] text-[#64748B]">
            <span className="mono">P {log.protein_g.toFixed(1)}g</span>
            <span className="text-[#CBD5E1]">·</span>
            <span className="mono">C {log.carbs_g.toFixed(1)}g</span>
            <span className="text-[#CBD5E1]">·</span>
            <span className="mono">F {log.fat_g.toFixed(1)}g</span>
            <span className="text-[#CBD5E1]">·</span>
            <span className="mono">Fiber {log.fiber_g.toFixed(1)}g</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function FuelApp({
  dash,
  onChanged,
}: {
  dash: DashboardResponse;
  onChanged: () => void | Promise<void>;
}) {
  const { energy, hud, nutrition_logs: meals, weight_history: weights } = dash;
  const [weightInput, setWeightInput] = useState("");
  const [saving, setSaving] = useState(false);

  const weightSeries = weights.map((w) => ({
    date: w.date.slice(5),
    raw: w.raw_weight_kg,
    ewma: w.ewma_trend_weight_kg,
  }));

  const saveWeight = async () => {
    const value = Number(weightInput);
    if (!Number.isFinite(value) || value <= 30 || value > 300) return;
    setSaving(true);
    try {
      await api.logWeight(value);
      setWeightInput("");
      await onChanged();
    } finally {
      setSaving(false);
    }
  };

  const components: { label: string; value: number; color: string }[] = [
    { label: "BMR", value: energy.bmr_kcal, color: "#94A3B8" },
    { label: "NEAT", value: energy.neat_steps_kcal + energy.neat_baseline_kcal, color: "#4F7A5F" },
    { label: "Net MET", value: energy.eat_workout_kcal, color: "#C77B3A" },
    { label: "TEF", value: energy.tef_kcal, color: "#4F5BD5" },
  ];

  return (
    <div className="space-y-3.5">
      <QuickLogBar onLogged={async () => { await onChanged(); }} />

      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
        <div className="space-y-3.5 xl:col-span-7">
          {/* Stacked burn breakdown */}
          <div className="os-card p-4">
            <div className="flex items-start justify-between">
              <div>
                <span className="ui-label flex items-center gap-1.5">
                  <Flame className="h-3 w-3" /> Burn breakdown
                </span>
                <p className="mt-0.5 text-[11.5px] text-[#64748B]">
                  {energy.is_calibrated
                    ? `Adaptive TDEE calibrated · ${energy.valid_calibration_days} valid days`
                    : `Approximate Burn ±${energy.uncertainty_pct}% · uncalibrated`}
                </p>
              </div>
              <span className="mono text-[15px] font-semibold text-[#0F172A]">
                {nf.format(energy.blended_tdee_kcal)}
                <span className="ml-1 text-[10px] font-medium text-[#94A3B8]">kcal</span>
              </span>
            </div>

            <div className="mt-2 h-[64px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[{ name: "burn", ...Object.fromEntries(components.map((c) => [c.label, c.value])) }]} layout="vertical" margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
                  <XAxis type="number" hide domain={[0, "dataMax"]} />
                  <YAxis type="category" dataKey="name" hide />
                  <Tooltip
                    cursor={{ fill: "transparent" }}
                    contentStyle={{
                      borderRadius: 10,
                      border: "1px solid rgba(15,23,42,0.08)",
                      fontSize: 11,
                      boxShadow: "var(--elev-2)",
                    }}
                    formatter={(value) => `${Math.round(Number(value))} kcal`}
                  />
                  {components.map((c, i) => (
                    <Bar
                      key={c.label}
                      dataKey={c.label}
                      stackId="burn"
                      fill={c.color}
                      radius={i === 0 ? [6, 0, 0, 6] : i === components.length - 1 ? [0, 6, 6, 0] : 0}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {components.map((c) => (
                <div key={c.label} className="rounded-lg bg-[#FBFBFD] px-2 py-1.5">
                  <span className="flex items-center gap-1 text-[9.5px] uppercase tracking-wide text-[#94A3B8]">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: c.color }} />
                    {c.label}
                  </span>
                  <p className="mono text-[12px] font-semibold text-[#0F172A]">{nf.format(c.value)}</p>
                </div>
              ))}
            </div>
          </div>

          {/* EWMA vs TDEE */}
          <div className="os-card p-4">
            <div className="flex items-start justify-between">
              <div>
                <span className="ui-label flex items-center gap-1.5">
                  <Scale className="h-3 w-3" /> Trend weight vs. Adaptive TDEE
                </span>
                <p className="mt-0.5 text-[11.5px] text-[#64748B]">
                  EWMA α=0.15 · dashed line is the blended TDEE for the selected day
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={weightInput}
                  onChange={(e) => setWeightInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void saveWeight();
                  }}
                  inputMode="decimal"
                  placeholder="74.2"
                  className="mono w-16 rounded-lg border border-[var(--hairline-strong)] px-1.5 py-1 text-[11px] outline-none focus:border-[#4F5BD5]/50"
                  aria-label="Log weight in kilograms"
                />
                <button
                  type="button"
                  onClick={() => void saveWeight()}
                  disabled={saving}
                  className="cursor-pointer rounded-lg bg-[#0F172A] px-2 py-1 text-[10.5px] font-medium text-white disabled:opacity-50"
                >
                  Log kg
                </button>
              </div>
            </div>

            <div className="mt-2 h-[168px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={weightSeries} margin={{ top: 6, right: 6, bottom: 0, left: -18 }}>
                  <CartesianGrid stroke="rgba(15,23,42,0.06)" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 9.5, fill: "#94A3B8" }}
                    tickLine={false}
                    axisLine={{ stroke: "rgba(15,23,42,0.08)" }}
                    interval="preserveStartEnd"
                    minTickGap={24}
                  />
                  <YAxis
                    domain={["dataMin - 0.4", "dataMax + 0.4"]}
                    tick={{ fontSize: 9.5, fill: "#94A3B8" }}
                    tickLine={false}
                    axisLine={false}
                    width={40}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 10,
                      border: "1px solid rgba(15,23,42,0.08)",
                      fontSize: 11,
                      boxShadow: "var(--elev-2)",
                    }}
                  />
                  <Line type="monotone" dataKey="raw" stroke="rgba(15,23,42,0.18)" strokeWidth={1.5} dot={false} name="Raw" />
                  <Line type="monotone" dataKey="ewma" stroke="#4F7A5F" strokeWidth={2.4} dot={false} name="EWMA trend" />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-1 text-[10px] text-[#94A3B8]">
              Blended TDEE for this day stays at {nf.format(energy.blended_tdee_kcal)} kcal in the deterministic model;
              only calibrated days (≥14) move the blend.
            </p>
          </div>
        </div>

        {/* Meals */}
        <div className="xl:col-span-5">
          <div className="os-card flex h-full flex-col p-4">
            <div className="flex items-start justify-between">
              <div>
                <span className="ui-label flex items-center gap-1.5">
                  <Sparkles className="h-3 w-3 text-[#4F5BD5]" /> Meal timeline
                </span>
                <p className="mt-0.5 text-[11.5px] text-[#64748B]">
                  Grounded IFCT 2017 / USDA matches · tap ± to re-portion
                </p>
              </div>
              <div className="text-right">
                <p className="mono text-[15px] font-semibold text-[#B77A1E]">{nf.format(hud.intake_kcal)}</p>
                <p className="text-[9.5px] text-[#94A3B8]">kcal in</p>
              </div>
            </div>

            <div className="mt-2.5 space-y-1.5">
              {meals.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[var(--hairline-strong)] px-3 py-6 text-center text-[11.5px] text-[#94A3B8]">
                  No meals logged yet. Use the quick-log bar above: “2 idli, sambar and 1 boiled egg”.
                </p>
              ) : (
                meals.map((log) => <MealCard key={log.id} log={log} onChanged={onChanged} />)
              )}
            </div>

            <div className="mt-auto grid grid-cols-3 gap-1.5 border-t border-[var(--hairline)] pt-2.5">
              <div>
                <span className="ui-label">Protein</span>
                <p className="mono text-[12.5px] font-semibold text-[#4F7A5F]">
                  {Math.round(hud.protein_g)}
                  <span className="text-[9.5px] font-medium text-[#94A3B8]">/{Math.round(hud.target_protein_g)}g</span>
                </p>
              </div>
              <div>
                <span className="ui-label">Net</span>
                <p className="mono text-[12.5px] font-semibold text-[#0F172A]">
                  {hud.net_balance_kcal <= 0 ? "−" : "+"}
                  {nf.format(Math.abs(Math.round(hud.net_balance_kcal)))}
                </p>
              </div>
              <div>
                <span className="ui-label">Steps</span>
                <p className="mono text-[12.5px] font-semibold text-[#334155]">{nf.format(energy.steps_count)}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
