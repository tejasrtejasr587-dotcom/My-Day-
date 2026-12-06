import { useState } from "react";
import {
  BedDouble,
  Clock,
  Dumbbell,
  GraduationCap,
  Laptop,
  Smartphone,
  Trash2,
  Utensils,
} from "lucide-react";
import { api } from "../api/client";
import type { CategoryType, LifeEvent } from "../types/chronos";

interface Props {
  events: LifeEvent[];
  timezone: string;
  onUpdated: () => Promise<void>;
}

const CATEGORY_STYLE: Record<
  CategoryType,
  { badge: string; dot: string; label: string }
> = {
  deep_work: {
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
    dot: "bg-emerald-600",
    label: "Deep Work",
  },
  college: {
    badge: "bg-blue-50 text-[#0071E3] border-blue-200/80",
    dot: "bg-[#0071E3]",
    label: "College",
  },
  workout: {
    badge: "bg-orange-50 text-orange-700 border-orange-200/80",
    dot: "bg-orange-500",
    label: "Workout",
  },
  meal: {
    badge: "bg-amber-50 text-amber-800 border-amber-200/80",
    dot: "bg-amber-500",
    label: "Meal",
  },
  sleep: {
    badge: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
    dot: "bg-indigo-500",
    label: "Sleep",
  },
  distraction: {
    badge: "bg-rose-50 text-rose-700 border-rose-200/80",
    dot: "bg-rose-500",
    label: "Distraction",
  },
  routine: {
    badge: "bg-slate-100 text-slate-700 border-slate-200",
    dot: "bg-slate-500",
    label: "Routine",
  },
};

function formatLocalTime(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: tz,
    }).format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}

function formatDuration(sec: number): string {
  if (sec < 60) return "";
  const mins = Math.round(sec / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function CategoryIcon({ category, source }: { category: CategoryType; source: string }) {
  if (category === "meal") return <Utensils className="h-3.5 w-3.5" />;
  if (category === "workout") return <Dumbbell className="h-3.5 w-3.5" />;
  if (category === "sleep") return <BedDouble className="h-3.5 w-3.5" />;
  if (category === "college") return <GraduationCap className="h-3.5 w-3.5" />;
  if (source === "android") return <Smartphone className="h-3.5 w-3.5" />;
  if (source === "laptop") return <Laptop className="h-3.5 w-3.5" />;
  return <Clock className="h-3.5 w-3.5" />;
}

export function UnifiedTimeline({ events, timezone, onUpdated }: Props) {
  const [filter, setFilter] = useState<string>("all");

  const visibleEvents = events.filter((ev) =>
    filter === "all" ? true : ev.category === filter
  );

  const handleDelete = async (id: number) => {
    await api.deleteEvent(id);
    await onUpdated();
  };

  return (
    <div className="rounded-2xl bg-white border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-semibold text-[#1D1D1F]">Unified 24-Hour Timeline</h2>
          <p className="text-xs text-[#6E6E73]">
            Chronological stream merging laptop windows, Android usage, meals, workouts & sleep
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "all", label: "All" },
            { id: "deep_work", label: "Deep Work" },
            { id: "meal", label: "Meals" },
            { id: "workout", label: "Workouts" },
            { id: "distraction", label: "Distractions" },
            { id: "sleep", label: "Sleep" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`text-xs px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                filter === tab.id
                  ? "bg-[#1D1D1F] text-white"
                  : "bg-[#F5F5F7] text-[#424245] hover:bg-[#E8E8ED]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {visibleEvents.length === 0 ? (
        <div className="py-10 text-center text-sm text-[#86868B]">
          No events recorded for this filter yet. Use the 5-Second Quick-Log bar above or sync telemetry.
        </div>
      ) : (
        <div className="relative pl-5 space-y-2.5 before:content-[''] before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-black/[0.08]">
          {visibleEvents.map((ev) => {
            const style = CATEGORY_STYLE[ev.category] || CATEGORY_STYLE.routine;
            const durText = formatDuration(ev.duration_sec);
            const mealKcal =
              ev.category === "meal" && typeof ev.metadata.total_kcal === "number"
                ? Math.round(ev.metadata.total_kcal)
                : null;
            const workoutKcal =
              ev.category === "workout" && typeof ev.metadata.net_kcal === "number"
                ? Math.round(ev.metadata.net_kcal)
                : null;

            return (
              <div
                key={ev.id}
                className="relative group flex items-start justify-between gap-3 rounded-xl bg-[#FBFBFD] hover:bg-[#F5F5F7] border border-black/[0.05] px-3.5 py-2.5 transition"
              >
                <span
                  className={`absolute -left-[17px] top-4 h-2.5 w-2.5 rounded-full ring-4 ring-white ${style.dot}`}
                />

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-[#6E6E73] tabular-nums">
                      {formatLocalTime(ev.start_time, timezone)}
                      {durText ? ` · ${durText}` : ""}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md border ${style.badge}`}
                    >
                      <CategoryIcon category={ev.category} source={ev.source} />
                      {style.label}
                    </span>
                    <span className="text-[10px] uppercase tracking-wider text-[#86868B]">
                      {ev.source.replace("_", " ")}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-medium text-[#1D1D1F] truncate">{ev.label}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {mealKcal !== null && (
                    <span className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-lg tabular-nums">
                      +{mealKcal} kcal
                    </span>
                  )}
                  {workoutKcal !== null && (
                    <span className="text-xs font-semibold text-orange-700 bg-orange-50 border border-orange-200/80 px-2 py-0.5 rounded-lg tabular-nums">
                      -{workoutKcal} net kcal
                    </span>
                  )}
                  {ev.source === "quick_log" && (
                    <button
                      type="button"
                      onClick={() => handleDelete(ev.id)}
                      title="Delete event"
                      className="opacity-0 group-hover:opacity-100 p-1 rounded-lg text-[#86868B] hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
