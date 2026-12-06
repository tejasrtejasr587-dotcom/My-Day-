import { useState } from "react";
import { Check, Edit3, Flame, Footprints, Scale, Search, Target, Trash2 } from "lucide-react";
import { api } from "../api/client";
import type {
  EnergyBurnLog,
  FoodCatalogItem,
  Goal,
  NutritionLog,
  WeightLog,
} from "../types/chronos";

interface Props {
  energy: EnergyBurnLog;
  nutritionLogs: NutritionLog[];
  weightHistory: WeightLog[];
  goals: Goal[];
  selectedDate: string;
  onUpdated: () => Promise<void>;
}

function WeightSparkline({ weights }: { weights: WeightLog[] }) {
  if (weights.length < 2) {
    return <p className="text-xs text-[#86868B]">Log at least 2 days of weight to see EWMA trend.</p>;
  }
  const w = 320;
  const h = 84;
  const pad = 10;
  const vals = weights.flatMap((x) => [x.raw_weight_kg, x.ewma_trend_weight_kg]);
  const minV = Math.min(...vals) - 0.3;
  const maxV = Math.max(...vals) + 0.3;
  const span = Math.max(0.5, maxV - minV);

  const toX = (idx: number) => pad + (idx / Math.max(1, weights.length - 1)) * (w - pad * 2);
  const toY = (val: number) => h - pad - ((val - minV) / span) * (h - pad * 2);

  const rawPoints = weights.map((x, idx) => `${toX(idx)},${toY(x.raw_weight_kg)}`).join(" ");
  const ewmaPath = weights
    .map((x, idx) => `${idx === 0 ? "M" : "L"}${toX(idx).toFixed(1)},${toY(x.ewma_trend_weight_kg).toFixed(1)}`)
    .join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-20 overflow-visible">
      <polyline
        fill="none"
        stroke="#D1D1D6"
        strokeWidth="1.5"
        strokeDasharray="3 3"
        points={rawPoints}
      />
      <path d={ewmaPath} fill="none" stroke="#0071E3" strokeWidth="2.4" strokeLinecap="round" />
      {weights.map((pt, idx) => (
        <circle
          key={pt.date}
          cx={toX(idx)}
          cy={toY(pt.raw_weight_kg)}
          r="2.2"
          fill="#8E8E93"
        />
      ))}
    </svg>
  );
}

export function EnergyBalancePanel({
  energy,
  nutritionLogs,
  weightHistory,
  goals,
  selectedDate,
  onUpdated,
}: Props) {
  const [weightInput, setWeightInput] = useState("");
  const [savingWeight, setSavingWeight] = useState(false);
  const [editingItem, setEditingItem] = useState<{
    logId: number;
    index: number;
    grams: string;
    swapQuery: string;
    swapResults: FoodCatalogItem[];
  } | null>(null);

  const totalBurn = Math.max(1, energy.total_estimated_burn_kcal);
  const neatTotal = energy.neat_steps_kcal + energy.neat_baseline_kcal;
  const bmrPct = (energy.bmr_kcal / totalBurn) * 100;
  const neatPct = (neatTotal / totalBurn) * 100;
  const eatPct = (energy.eat_workout_kcal / totalBurn) * 100;
  const tefPct = (energy.tef_kcal / totalBurn) * 100;

  const latestWeight = weightHistory[weightHistory.length - 1];

  const handleWeightSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(weightInput);
    if (Number.isNaN(val) || val < 30 || val > 300) return;
    setSavingWeight(true);
    try {
      await api.logWeight(val, selectedDate);
      setWeightInput("");
      await onUpdated();
    } finally {
      setSavingWeight(false);
    }
  };

  const handleQuickGrams = async (logId: number, index: number, newGrams: number) => {
    await api.patchNutritionItem(logId, {
      item_patches: [{ index, grams: Math.max(5, Math.round(newGrams)) }],
    });
    await onUpdated();
  };

  const handleVerifyToggle = async (log: NutritionLog) => {
    await api.patchNutritionItem(log.id, { is_verified: !log.is_verified });
    await onUpdated();
  };

  const handleDeleteMeal = async (logId: number) => {
    await api.deleteNutritionLog(logId);
    await onUpdated();
  };

  const openEditor = async (logId: number, index: number, currentGrams: number, queryName: string) => {
    const results = await api.searchFoods(queryName);
    setEditingItem({
      logId,
      index,
      grams: String(Math.round(currentGrams)),
      swapQuery: queryName,
      swapResults: results,
    });
  };

  const handleSwapSearch = async (q: string) => {
    if (!editingItem) return;
    const results = await api.searchFoods(q);
    setEditingItem({ ...editingItem, swapQuery: q, swapResults: results });
  };

  const applySwapOrGrams = async (foodId?: string) => {
    if (!editingItem) return;
    const g = parseFloat(editingItem.grams);
    await api.patchNutritionItem(editingItem.logId, {
      item_patches: [
        {
          index: editingItem.index,
          grams: !Number.isNaN(g) && g > 0 ? g : undefined,
          food_id: foodId,
        },
      ],
    });
    setEditingItem(null);
    await onUpdated();
  };

  return (
    <div className="space-y-4">
      {/* Energy Expenditure Breakdown Card */}
      <div className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
              <Flame className="h-4 w-4 text-amber-600" />
              Energy Burn Architecture
            </h2>
            <p className="text-xs text-[#6E6E73]">
              {energy.is_calibrated
                ? `Adaptive TDEE calibrated (${energy.valid_calibration_days} valid days): ${Math.round(
                    energy.blended_tdee_kcal
                  )} kcal/day`
                : `Approximate Burn (±${energy.uncertainty_pct.toFixed(0)}%) · Calibrates after 14 valid days`}
            </p>
          </div>
          <span className="text-lg font-semibold text-[#1D1D1F] tabular-nums">
            {Math.round(energy.total_estimated_burn_kcal)} kcal
          </span>
        </div>

        {/* Stacked Burn Composition Bar */}
        <div className="h-3 w-full rounded-full overflow-hidden flex bg-[#E8E8ED] mb-3">
          <div className="bg-slate-600 h-full" style={{ width: `${bmrPct}%` }} title="BMR" />
          <div className="bg-[#0071E3] h-full" style={{ width: `${neatPct}%` }} title="NEAT" />
          <div className="bg-orange-500 h-full" style={{ width: `${eatPct}%` }} title="Net EAT" />
          <div className="bg-emerald-500 h-full" style={{ width: `${tefPct}%` }} title="TEF" />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div className="rounded-xl bg-[#FBFBFD] border border-black/[0.05] p-2.5">
            <span className="text-[#6E6E73] block">BMR (Mifflin)</span>
            <span className="font-semibold text-[#1D1D1F] tabular-nums">{Math.round(energy.bmr_kcal)} kcal</span>
          </div>
          <div className="rounded-xl bg-[#FBFBFD] border border-black/[0.05] p-2.5">
            <span className="text-[#6E6E73] block">NEAT (Steps+Base)</span>
            <span className="font-semibold text-[#1D1D1F] tabular-nums">{Math.round(neatTotal)} kcal</span>
          </div>
          <div className="rounded-xl bg-[#FBFBFD] border border-black/[0.05] p-2.5">
            <span className="text-[#6E6E73] block">Net EAT (MET-1)</span>
            <span className="font-semibold text-[#1D1D1F] tabular-nums">{Math.round(energy.eat_workout_kcal)} kcal</span>
          </div>
          <div className="rounded-xl bg-[#FBFBFD] border border-black/[0.05] p-2.5">
            <span className="text-[#6E6E73] block">TEF (Digestion)</span>
            <span className="font-semibold text-[#1D1D1F] tabular-nums">{Math.round(energy.tef_kcal)} kcal</span>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E6E73] pt-2.5 border-t border-black/[0.05]">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Footprints className="h-3.5 w-3.5 text-[#0071E3]" />
            {energy.steps_count.toLocaleString()} total steps ({energy.non_exercise_steps.toLocaleString()} non-exercise NEAT)
          </span>
          <span className="uppercase text-[10px] tracking-wider font-medium text-[#86868B]">
            Source: {energy.source_method.replace(/_/g, " ")}
          </span>
        </div>
      </div>

      {/* Meal Breakdown & Grounded Nutrition Card */}
      <div className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#1D1D1F]">Meals & Grounded Macros</h2>
            <p className="text-xs text-[#6E6E73]">IFCT 2017 + USDA FoodData Central · 1-click inline portion edits</p>
          </div>
          <span className="text-xs font-medium text-[#6E6E73] tabular-nums">
            {nutritionLogs.length} meals logged
          </span>
        </div>

        {nutritionLogs.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#86868B]">No meals logged for {selectedDate}.</p>
        ) : (
          <div className="space-y-3">
            {nutritionLogs.map((meal) => (
              <div
                key={meal.id}
                className="rounded-xl bg-[#FBFBFD] border border-black/[0.06] p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold uppercase tracking-wide text-[#1D1D1F]">
                      {meal.meal_type}
                    </span>
                    <span className="ml-2 text-xs text-[#6E6E73] tabular-nums">
                      {Math.round(meal.total_kcal)} kcal · P {meal.protein_g.toFixed(0)}g · C{" "}
                      {meal.carbs_g.toFixed(0)}g · F {meal.fat_g.toFixed(0)}g
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleVerifyToggle(meal)}
                      className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md border cursor-pointer ${
                        meal.is_verified
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-white text-[#424245] border-black/10"
                      }`}
                    >
                      <Check className="h-3 w-3" />
                      {meal.is_verified ? "Verified" : "Verify"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteMeal(meal.id)}
                      className="p-1 text-[#86868B] hover:text-rose-600 rounded-md cursor-pointer"
                      title="Delete meal"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {meal.items.map((item, idx) => (
                    <div
                      key={`${meal.id}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-black/[0.05] px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-medium text-[#1D1D1F] truncate">{item.matched_name}</span>
                        <span
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                            item.confidence_label === "Database Match"
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-amber-50 text-amber-800"
                          }`}
                        >
                          {item.confidence_label}
                        </span>
                        <span className="text-[10px] text-[#86868B]">{item.source_dataset}</span>
                      </div>

                      <div className="flex items-center gap-1.5 tabular-nums">
                        <span className="text-[#424245]">
                          {Math.round(item.grams)}g · {Math.round(item.kcal)} kcal ({item.protein_g.toFixed(1)}g P)
                        </span>
                        <button
                          type="button"
                          onClick={() => handleQuickGrams(meal.id, idx, item.grams - 15)}
                          className="px-1.5 py-0.5 rounded bg-[#F5F5F7] hover:bg-[#E8E8ED] cursor-pointer"
                        >
                          -15g
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickGrams(meal.id, idx, item.grams + 15)}
                          className="px-1.5 py-0.5 rounded bg-[#F5F5F7] hover:bg-[#E8E8ED] cursor-pointer"
                        >
                          +15g
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditor(meal.id, idx, item.grams, item.query_name)}
                          className="p-1 text-[#6E6E73] hover:text-[#0071E3] cursor-pointer"
                          title="Edit grams or swap food"
                        >
                          <Edit3 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {editingItem && editingItem.logId === meal.id && (
                  <div className="rounded-xl bg-white border border-blue-200 p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-medium text-[#1D1D1F]">
                        Exact grams:
                        <input
                          type="number"
                          value={editingItem.grams}
                          onChange={(e) => setEditingItem({ ...editingItem, grams: e.target.value })}
                          className="ml-2 w-20 rounded-lg border border-black/15 px-2 py-1 text-xs"
                        />
                      </label>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => applySwapOrGrams()}
                          className="rounded-lg bg-[#0071E3] text-white px-2.5 py-1 font-medium cursor-pointer"
                        >
                          Save Grams
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingItem(null)}
                          className="rounded-lg bg-[#F5F5F7] text-[#424245] px-2.5 py-1 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Search className="h-3.5 w-3.5 text-[#86868B]" />
                      <input
                        type="text"
                        value={editingItem.swapQuery}
                        onChange={(e) => handleSwapSearch(e.target.value)}
                        placeholder="Swap food item in IFCT/USDA DB..."
                        className="flex-1 rounded-lg border border-black/10 px-2.5 py-1 text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {editingItem.swapResults.slice(0, 5).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => applySwapOrGrams(f.id)}
                          className="text-[11px] bg-[#F5F5F7] hover:bg-blue-50 hover:text-[#0071E3] border border-black/[0.06] rounded-md px-2 py-1 cursor-pointer"
                        >
                          {f.name} ({Math.round(f.per_100g.kcal)} kcal/100g)
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* EWMA Weight Trend & Goals */}
      <div className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
              <Scale className="h-4 w-4 text-[#0071E3]" />
              EWMA Weight Trend
            </h2>
            <p className="text-xs text-[#6E6E73]">
              {latestWeight
                ? `Latest ${latestWeight.raw_weight_kg.toFixed(1)} kg · Trend ${latestWeight.ewma_trend_weight_kg.toFixed(2)} kg (α=0.15)`
                : "No weight entries yet"}
            </p>
          </div>

          <form onSubmit={handleWeightSubmit} className="flex items-center gap-1.5">
            <input
              type="number"
              step="0.1"
              min="30"
              max="300"
              value={weightInput}
              onChange={(e) => setWeightInput(e.target.value)}
              placeholder="kg"
              className="w-20 rounded-lg bg-[#F5F5F7] border border-black/10 px-2.5 py-1 text-xs tabular-nums"
            />
            <button
              type="submit"
              disabled={savingWeight || !weightInput}
              className="rounded-lg bg-[#1D1D1F] text-white text-xs font-medium px-3 py-1 disabled:opacity-40 cursor-pointer"
            >
              Log
            </button>
          </form>
        </div>

        <WeightSparkline weights={weightHistory} />

        {goals.length > 0 && (
          <div className="pt-2 border-t border-black/[0.06] space-y-2">
            <p className="text-xs font-medium text-[#6E6E73] flex items-center gap-1.5">
              <Target className="h-3.5 w-3.5 text-emerald-600" />
              Active Goals
            </p>
            {goals.map((g) => (
              <div key={g.id} className="flex items-center justify-between text-xs bg-[#FBFBFD] rounded-lg px-3 py-2 border border-black/[0.05]">
                <span className="font-medium text-[#1D1D1F]">{g.title}</span>
                <span className="text-[#6E6E73] tabular-nums">
                  {g.current_value} → {g.target_value} by {g.deadline_date}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
