import { useMemo, useState } from "react";
import { ArrowRight, Check, Clock, Minus, Plus, ShieldCheck, Sparkles, Target, TrendingDown } from "lucide-react";
import { api } from "../api/client";
import type {
  BriefingCard as BriefingCardData,
  FocusLaunchCard as FocusLaunchCardData,
  MealActivityCard as MealActivityCardData,
  MetricCitation,
  RuleDiffCard as RuleDiffCardData,
  SimulatorRequest,
  TrajectoryDeltaCard as TrajectoryDeltaCardData,
} from "../types/chronos";

const nf = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[16px] border border-[var(--hairline)] bg-white p-3 shadow-[var(--elev-1)]">
      {children}
    </div>
  );
}

/* ------------------------------------------------------------ meal + activity */

export function MealActivityCard({
  card,
  onSaved,
  onDone,
}: {
  card: MealActivityCardData;
  onSaved: () => void | Promise<void>;
  onDone: () => void;
}) {
  const [grams, setGrams] = useState<number[]>(() => card.items.map((i) => Math.round(i.grams)));
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");

  const items = useMemo(
    () =>
      card.items.map((it, idx) => {
        const factor = grams[idx] / Math.max(1, it.grams);
        return {
          ...it,
          scaledKcal: it.kcal * factor,
          scaledProtein: it.protein_g * factor,
          scaledCarbs: it.carbs_g * factor,
          scaledFat: it.fat_g * factor,
        };
      }),
    [card.items, grams]
  );

  const totals = items.reduce(
    (acc, it) => ({
      kcal: acc.kcal + it.scaledKcal,
      protein: acc.protein + it.scaledProtein,
      carbs: acc.carbs + it.scaledCarbs,
      fat: acc.fat + it.scaledFat,
    }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  );

  const save = async () => {
    setStatus("saving");
    try {
      const res = await api.submitQuickLog(card.text);
      const log = res.created_nutrition_logs[0];
      const patches = card.items
        .map((_item, idx) => ({ index: idx, grams: grams[idx] }))
        .filter((p, idx) => Math.abs(p.grams - Math.round(card.items[idx].grams)) >= 1);
      if (log && patches.length > 0) {
        await api.patchNutritionItem(log.id, { item_patches: patches });
      }
      await onSaved();
      setStatus("saved");
      window.setTimeout(onDone, 700);
    } catch {
      setStatus("idle");
    }
  };

  return (
    <Shell>
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="ui-label flex items-center gap-1.5">
            <Sparkles className="h-3 w-3 text-[#4F5BD5]" /> Generative meal & activity card
          </span>
          <p className="mt-0.5 text-[11px] text-[#64748B]">
            {card.meal_type} · grounded in IFCT 2017 / USDA FoodData Central
          </p>
        </div>
        <div className="text-right">
          <p className="mono text-[16px] font-semibold text-[#B77A1E]">{nf.format(totals.kcal)}</p>
          <p className="text-[9.5px] text-[#94A3B8]">kcal</p>
        </div>
      </div>

      <div className="mt-2 space-y-1">
        {items.map((it, idx) => (
          <div
            key={`${it.query_name}-${idx}`}
            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--hairline)] px-2 py-1.5"
          >
            <div className="min-w-0">
              <p className="truncate text-[11.5px] font-medium text-[#0F172A]">{it.matched_name}</p>
              <p className="text-[9.5px] text-[#94A3B8]">
                {Math.round(it.scaledKcal)} kcal · P {it.scaledProtein.toFixed(0)} · C {it.scaledCarbs.toFixed(0)} · F{" "}
                {it.scaledFat.toFixed(0)} · {it.confidence_label}
              </p>
            </div>
            <div className="flex shrink-0 items-center rounded-md border border-[var(--hairline)]">
              <button
                type="button"
                aria-label="Decrease grams"
                onClick={() =>
                  setGrams((g) => g.map((v, i) => (i === idx ? Math.max(5, v - 10) : v)))
                }
                className="cursor-pointer px-1 py-0.5 text-[#475569]"
              >
                <Minus className="h-2.5 w-2.5" />
              </button>
              <span className="mono w-10 text-center text-[10px] font-semibold text-[#0F172A]">{grams[idx]}g</span>
              <button
                type="button"
                aria-label="Increase grams"
                onClick={() => setGrams((g) => g.map((v, i) => (i === idx ? v + 10 : v)))}
                className="cursor-pointer px-1 py-0.5 text-[#475569]"
              >
                <Plus className="h-2.5 w-2.5" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {card.workouts.length > 0 && (
        <div className="mt-1.5 space-y-1">
          {card.workouts.map((w) => (
            <div
              key={w.label}
              className="flex items-center justify-between rounded-lg border border-[#F0E0C2] bg-[#FBF3E3] px-2 py-1.5 text-[10.5px] text-[#B77A1E]"
            >
              <span className="font-medium">{w.label}</span>
              <span className="mono">−{w.net_kcal} net kcal</span>
            </div>
          ))}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-[10px] text-[#94A3B8]">
          P {totals.protein.toFixed(0)}g · C {totals.carbs.toFixed(0)}g · F {totals.fat.toFixed(0)}g
        </p>
        <button
          type="button"
          onClick={() => void save()}
          disabled={status !== "idle"}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#4F7A5F] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#41664E] disabled:opacity-60"
        >
          {status === "saved" ? <Check className="h-3 w-3" /> : null}
          {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Save to today"}
        </button>
      </div>
    </Shell>
  );
}

/* ------------------------------------------------------------ trajectory delta */

export function TrajectoryDeltaCard({
  card,
  onOpenFuture,
}: {
  card: TrajectoryDeltaCardData;
  onOpenFuture: (req: SimulatorRequest) => void;
}) {
  return (
    <Shell>
      <span className="ui-label flex items-center gap-1.5">
        <TrendingDown className="h-3 w-3 text-[#4F7A5F]" /> Trajectory delta
      </span>
      <p className="mt-1 text-[12px] font-semibold leading-snug text-[#0F172A]">{card.headline}</p>

      <div className="mt-2 grid grid-cols-3 gap-1.5">
        <div className="rounded-lg bg-[#FBFBFD] px-2 py-1.5">
          <span className="ui-label">Day 30</span>
          <p className="mono text-[12.5px] font-semibold text-[#0F172A]">{card.day30_weight_kg.toFixed(1)}</p>
          <p className="mono text-[9.5px] text-[#4F7A5F]">
            {card.day30_delta_kg >= 0 ? "+" : "−"}
            {Math.abs(card.day30_delta_kg).toFixed(2)} kg
          </p>
        </div>
        <div className="rounded-lg bg-[#FBFBFD] px-2 py-1.5">
          <span className="ui-label">Day 90</span>
          <p className="mono text-[12.5px] font-semibold text-[#4F5BD5]">{card.day90_weight_kg.toFixed(1)}</p>
          <p className="mono text-[9.5px] text-[#4F5BD5]">
            {card.day90_delta_kg >= 0 ? "+" : "−"}
            {Math.abs(card.day90_delta_kg).toFixed(2)} kg
          </p>
        </div>
        <div className="rounded-lg bg-[#FBFBFD] px-2 py-1.5">
          <span className="ui-label">Deep work</span>
          <p className="mono text-[12.5px] font-semibold text-[#0F172A]">+{Math.round(card.deep_work_gain_hrs)}h</p>
          <p className="text-[9.5px] text-[#94A3B8]">
            {card.projected_goal_date ? `goal ${card.projected_goal_date.slice(5)}` : "goal > 90d"}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onOpenFuture(card.request)}
        className="mt-2 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--hairline-strong)] py-1.5 text-[11px] font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
      >
        Open in Future Mirror <ArrowRight className="h-3 w-3" />
      </button>
    </Shell>
  );
}

/* ------------------------------------------------------------ briefing */

export function BriefingCard({
  card,
  onCite,
}: {
  card: BriefingCardData;
  onCite: (c: MetricCitation) => void;
}) {
  return (
    <Shell>
      <span className="ui-label flex items-center gap-1.5">
        <Sparkles className="h-3 w-3 text-[#4F5BD5]" /> Grounded briefing
      </span>
      <p className="mt-1 text-[12px] font-semibold leading-snug text-[#0F172A]">{card.headline}</p>
      <ul className="mt-1.5 space-y-1.5">
        {card.bullets.map((b, i) => (
          <li key={i} className="flex items-start gap-1.5">
            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#4F5BD5]" />
            <div className="min-w-0">
              <p className="text-[11.5px] leading-relaxed text-[#334155]">{b.text}</p>
              {b.citations.length > 0 && (
                <div className="mt-0.5 flex flex-wrap gap-1">
                  {b.citations.map((c, j) => (
                    <button
                      key={j}
                      type="button"
                      onClick={() => onCite(c)}
                      className="cursor-pointer rounded border border-[#DDE2F7] bg-[#EEF0FB] px-1.5 py-0.5 text-[9.5px] font-medium text-[#4F5BD5] transition hover:bg-[#E4E7F9]"
                    >
                      [{c.label}: {c.value}]
                    </button>
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Shell>
  );
}

/* ------------------------------------------------------------ focus */

export function FocusLaunchCard({
  card,
  onStart,
}: {
  card: FocusLaunchCardData;
  onStart: (minutes: number) => void;
}) {
  return (
    <Shell>
      <span className="ui-label flex items-center gap-1.5">
        <ShieldCheck className="h-3 w-3 text-[#4F7A5F]" /> Zen Focus
      </span>
      <div className="mt-1 flex items-center justify-between gap-2">
        <div>
          <p className="mono text-[17px] font-semibold text-[#0F172A]">{card.duration_min}m</p>
          <p className="text-[10.5px] text-[#64748B]">{card.label}</p>
        </div>
        <button
          type="button"
          onClick={() => onStart(card.duration_min)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#4F7A5F] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#41664E]"
        >
          <Clock className="h-3 w-3" /> Start now
        </button>
      </div>
    </Shell>
  );
}

/* ------------------------------------------------------------ rule diff */

export function RuleDiffCard({
  card,
  onSaved,
  onDone,
}: {
  card: RuleDiffCardData;
  onSaved: () => void | Promise<void>;
  onDone: () => void;
}) {
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const save = async () => {
    setStatus("saving");
    try {
      const brain = await api.getStudioBrain();
      const nextRules = {
        ...brain.rules,
        triggers: [...brain.rules.triggers, card.rule],
      };
      await api.saveRules(nextRules);
      await onSaved();
      setStatus("saved");
      window.setTimeout(onDone, 900);
    } catch {
      setStatus("error");
    }
  };

  return (
    <Shell>
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="ui-label flex items-center gap-1.5">
            <Target className="h-3 w-3 text-[#4F5BD5]" /> Proposed RULES.yaml diff
          </span>
          <p className="mt-0.5 text-[11px] text-[#64748B]">
            {card.rule.name} · {card.rule.autonomy === "L2_APPROVE" ? "L2 Ask Me" : "L1 Notify"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void save()}
          disabled={status === "saving" || status === "saved"}
          className="shrink-0 cursor-pointer rounded-lg bg-[#0F172A] px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-60"
        >
          {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Save rule"}
        </button>
      </div>

      <pre className="mono mt-2 max-h-[168px] overflow-auto thin-scrollbar rounded-lg bg-[#FBFBFD] p-2 text-[10px] leading-[1.55]">
        {card.diff.map((line, i) => (
          <div
            key={i}
            className={
              line.type === "add"
                ? "text-[#4F7A5F]"
                : line.type === "remove"
                  ? "text-[#C05B4D]"
                  : "text-[#94A3B8]"
            }
          >
            {line.type === "add" ? "+ " : line.type === "remove" ? "− " : "  "}
            {line.text}
          </div>
        ))}
      </pre>
      {status === "error" && (
        <p className="mt-1 text-[10px] text-[#C05B4D]">Could not save — start the local backend to persist rules.</p>
      )}
    </Shell>
  );
}
