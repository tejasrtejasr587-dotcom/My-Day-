import { useState } from "react";
import { Check, Mic, MicOff, Plus, Sparkles, Trash2, Zap } from "lucide-react";
import { api } from "../api/client";
import type { NutritionLog, QuickLogResponse } from "../types/chronos";

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionResultListLike {
  readonly [index: number]: SpeechRecognitionResultLike | undefined;
}

interface SpeechRecognitionEventLike {
  results?: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

interface SpeechWindow extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

interface Props {
  onLogged: () => Promise<void>;
}

const EXAMPLE_PROMPTS = [
  "Woke up 6:40, ate 2 masala dosa, sambar, 1 boiled egg, 45m push workout",
  "1 scoop whey protein with 250ml toned milk and 1 banana",
  "Lunch: 2 chapati, 150g paneer bhurji, 1 katori dal tadka",
  "Ran 30 min, studied 90 min",
];

export function QuickLogBar({ onLogged }: Props) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<QuickLogResponse | null>(null);

  const SpeechRec =
    typeof window !== "undefined"
      ? (window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition
      : undefined;

  const handleVoice = () => {
    if (!SpeechRec || listening) return;
    try {
      const recognition = new SpeechRec();
      recognition.lang = "en-IN";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      setListening(true);
      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        const transcript = event.results?.[0]?.[0]?.transcript || "";
        setText((prev) => (prev ? `${prev}, ${transcript}` : transcript));
      };
      recognition.onend = () => setListening(false);
      recognition.onerror = () => setListening(false);
      recognition.start();
    } catch {
      setListening(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.submitQuickLog(text.trim());
      setLastResult(res);
      setText("");
      await onLogged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse log");
    } finally {
      setSubmitting(false);
    }
  };

  const adjustGrams = async (log: NutritionLog, index: number, deltaGrams: number) => {
    const item = log.items[index];
    if (!item) return;
    const nextGrams = Math.max(10, Math.round(item.grams + deltaGrams));
    const updated = await api.patchNutritionItem(log.id, {
      item_patches: [{ index, grams: nextGrams }],
    });
    setLastResult((prev) =>
      prev
        ? {
            ...prev,
            created_nutrition_logs: prev.created_nutrition_logs.map((nl) =>
              nl.id === updated.id ? updated : nl
            ),
          }
        : null
    );
    await onLogged();
  };

  const toggleVerify = async (log: NutritionLog) => {
    const updated = await api.patchNutritionItem(log.id, { is_verified: !log.is_verified });
    setLastResult((prev) =>
      prev
        ? {
            ...prev,
            created_nutrition_logs: prev.created_nutrition_logs.map((nl) =>
              nl.id === updated.id ? updated : nl
            ),
          }
        : null
    );
    await onLogged();
  };

  const undoNutrition = async (logId: number) => {
    await api.deleteNutritionLog(logId);
    setLastResult((prev) =>
      prev
        ? {
            ...prev,
            created_nutrition_logs: prev.created_nutrition_logs.filter((nl) => nl.id !== logId),
          }
        : null
    );
    await onLogged();
  };

  return (
    <section className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-4 sm:p-5">
      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Zap className="h-4 w-4 text-[#0071E3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="5-sec log: 'Woke up at 6:40, ate 2 masala dosa with sambar and 1 boiled egg, did 45 min weight lifting'"
            className="w-full rounded-xl bg-[#F5F5F7] border border-transparent focus:border-[#0071E3] focus:bg-white pl-10 pr-10 py-2.5 text-sm text-[#1D1D1F] placeholder:text-[#86868B] outline-none transition"
          />
          {SpeechRec ? (
            <button
              type="button"
              onClick={handleVoice}
              title="Voice input"
              className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg transition ${
                listening ? "bg-rose-100 text-rose-600" : "text-[#6E6E73] hover:bg-black/5"
              }`}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
          ) : null}
        </div>

        <button
          type="submit"
          disabled={submitting || !text.trim()}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1D1D1F] hover:bg-[#333336] disabled:opacity-40 text-white text-sm font-medium px-5 py-2.5 transition cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          {submitting ? "Logging..." : "Quick Log"}
        </button>
      </form>

      {/* 1-click quick example chips */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="text-[12px] font-medium text-[#55625F] mr-1">Try:</span>
        {EXAMPLE_PROMPTS.map((sample) => (
          <button
            key={sample}
            type="button"
            onClick={() => setText(sample)}
            className="text-[11px] text-[#424245] bg-[#F5F5F7] hover:bg-[#E8E8ED] rounded-lg px-2.5 py-1 transition truncate max-w-[280px] cursor-pointer"
          >
            {sample}
          </button>
        ))}
      </div>

      {error && (
        <p className="mt-2 text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      {/* Zero-Modal Inline Confirmation Strip */}
      {lastResult && (
        <div className="mt-3 pt-3 border-t border-black/[0.06] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#1D1D1F]">
              <Sparkles className="h-3.5 w-3.5 text-[#0071E3]" />
              {lastResult.summary_message}
            </span>
            <button
              type="button"
              onClick={() => setLastResult(null)}
              className="text-[#86868B] hover:text-[#1D1D1F]"
            >
              Dismiss
            </button>
          </div>

          {lastResult.created_nutrition_logs.map((nl) => (
            <div
              key={nl.id}
              className="rounded-xl bg-[#FBFBFD] border border-black/[0.06] p-3 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold capitalize text-[#1D1D1F]">
                  {nl.meal_type} · {Math.round(nl.total_kcal)} kcal · {nl.protein_g.toFixed(1)}g P
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleVerify(nl)}
                    className={`inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                      nl.is_verified
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-white text-[#424245] border-black/10 hover:bg-[#F5F5F7]"
                    }`}
                  >
                    <Check className="h-3 w-3" />
                    {nl.is_verified ? "Verified" : "Verify"}
                  </button>
                  <button
                    type="button"
                    onClick={() => undoNutrition(nl.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 px-2 py-1 rounded-lg transition cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    Undo
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {nl.items.map((item, idx) => (
                  <div
                    key={`${item.matched_name}-${idx}`}
                    className="flex items-center gap-2 rounded-lg bg-white border border-black/[0.07] px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-medium text-[#1D1D1F]">{item.matched_name}</span>
                    <span
                      className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md ${
                        item.confidence_label === "Database Match"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {item.confidence_label}
                    </span>
                    <span className="text-[#6E6E73] tabular-nums">
                      {Math.round(item.grams)}g · {Math.round(item.kcal)} kcal
                    </span>
                    <div className="flex items-center gap-1 ml-1">
                      <button
                        type="button"
                        onClick={() => adjustGrams(nl, idx, -25)}
                        className="px-1.5 py-0.5 rounded bg-[#F5F5F7] hover:bg-[#E8E8ED] text-[#1D1D1F] cursor-pointer"
                      >
                        -25g
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustGrams(nl, idx, 25)}
                        className="px-1.5 py-0.5 rounded bg-[#F5F5F7] hover:bg-[#E8E8ED] text-[#1D1D1F] cursor-pointer"
                      >
                        +25g
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
