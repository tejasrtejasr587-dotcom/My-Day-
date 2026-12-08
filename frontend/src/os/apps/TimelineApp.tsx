import { useMemo, useState } from "react";
import {
  BedDouble,
  Dumbbell,
  GraduationCap,
  Laptop,
  Minus,
  Plus,
  Smartphone,
  Tag,
  Trash2,
  Utensils,
  X,
} from "lucide-react";
import { api } from "../../api/client";
import { UnifiedTimeline } from "../../components/UnifiedTimeline";
import type { CategoryType, DashboardResponse, LifeEvent } from "../../types/chronos";

const ROWS: { id: CategoryType; label: string; color: string; icon: typeof Laptop }[] = [
  { id: "deep_work", label: "Deep work", color: "#4F7A5F", icon: Laptop },
  { id: "college", label: "College", color: "#4F5BD5", icon: GraduationCap },
  { id: "distraction", label: "Distraction", color: "#C05B4D", icon: Smartphone },
  { id: "meal", label: "Meals", color: "#B77A1E", icon: Utensils },
  { id: "workout", label: "Workout", color: "#C77B3A", icon: Dumbbell },
  { id: "sleep", label: "Sleep", color: "#6B7280", icon: BedDouble },
  { id: "routine", label: "Routine", color: "#94A3B8", icon: Tag },
];

function minutesOfDay(iso: string, tz: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(iso));
    const hh = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    const mm = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    return hh * 60 + mm;
  } catch {
    return Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
  }
}

function clock(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}

export function TimelineApp({
  dash,
  focus,
  onClearFocus,
  onChanged,
}: {
  dash: DashboardResponse;
  focus: CategoryType | null;
  onClearFocus: () => void;
  onChanged: () => void | Promise<void>;
}) {
  const [zoom, setZoom] = useState(1);
  const [dense, setDense] = useState(false);
  const [selected, setSelected] = useState<LifeEvent | null>(null);
  const tz = dash.profile.timezone;

  const blocks = useMemo(
    () =>
      dash.timeline_events.map((ev) => {
        const start = minutesOfDay(ev.start_time, tz);
        const rawEnd = minutesOfDay(ev.end_time, tz);
        const end = rawEnd <= start ? 1440 : rawEnd;
        return { ev, start, end: Math.min(1440, Math.max(start + 4, end)) };
      }),
    [dash.timeline_events, tz]
  );

  const rowHeight = dense ? 22 : 30;

  const handleRetag = async (ev: LifeEvent, category: CategoryType) => {
    await api.updateEvent(ev.id, { category });
    setSelected(null);
    await onChanged();
  };

  const handleDelete = async (id: number) => {
    await api.deleteEvent(id);
    setSelected(null);
    await onChanged();
  };

  return (
    <div className="space-y-3.5">
      <div className="os-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold tracking-tight text-[#0F172A]">24-hour life stream</h2>
            <p className="text-[11.5px] text-[#64748B]">
              Laptop windows, phone apps, meals, workouts, college blocks and sleep on one wall clock
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {focus && (
              <button
                type="button"
                onClick={onClearFocus}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#EEF4EF] px-2 py-1 text-[11px] font-medium text-[#4F7A5F]"
              >
                Focus: {focus.replace("_", " ")}
                <X className="h-3 w-3" />
              </button>
            )}
            <div className="flex items-center gap-1 rounded-lg border border-[var(--hairline)] p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(1, z - 1))}
                aria-label="Zoom out"
                className="cursor-pointer rounded-md p-1 text-[#475569] hover:bg-[#F1F5F9]"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="mono w-8 text-center text-[10.5px] text-[#64748B]">{zoom}×</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, z + 1))}
                aria-label="Zoom in"
                className="cursor-pointer rounded-md p-1 text-[#475569] hover:bg-[#F1F5F9]"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setDense((d) => !d)}
              className="cursor-pointer rounded-lg border border-[var(--hairline)] px-2 py-1 text-[11px] font-medium text-[#475569] hover:bg-[#F8FAFC]"
            >
              {dense ? "Comfortable" : "Compact"}
            </button>
          </div>
        </div>

        {/* Axis */}
        <div className="mt-3 overflow-x-auto thin-scrollbar">
          <div style={{ width: `${zoom * 100}%`, minWidth: "100%" }}>
            <div className="relative mb-1 h-4 border-b border-[var(--hairline)]">
              {Array.from({ length: 9 }, (_, i) => i * 3).map((h) => (
                <span
                  key={h}
                  className="mono absolute top-0 -translate-x-1/2 text-[9.5px] text-[#94A3B8]"
                  style={{ left: `${(h / 24) * 100}%` }}
                >
                  {String(h).padStart(2, "0")}
                </span>
              ))}
            </div>

            <div className="space-y-[3px]">
              {ROWS.map((row) => {
                const rowBlocks = blocks.filter((b) => b.ev.category === row.id);
                const dim = focus !== null && focus !== row.id;
                return (
                  <div key={row.id} className="flex items-center gap-2">
                    <div className="flex w-[86px] shrink-0 items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: row.color }} />
                      <span className="truncate text-[10.5px] font-medium text-[#475569]">{row.label}</span>
                    </div>
                    <div
                      className="relative flex-1 rounded-md bg-[#0F172A]/[0.035]"
                      style={{ height: rowHeight, opacity: dim ? 0.32 : 1, transition: "opacity 200ms ease" }}
                    >
                      {rowBlocks.map((b) => {
                        const left = (b.start / 1440) * 100;
                        const width = ((b.end - b.start) / 1440) * 100;
                        return (
                          <button
                            key={b.ev.id}
                            type="button"
                            onClick={() => setSelected(b.ev)}
                            title={`${clock(b.ev.start_time, tz)}–${clock(b.ev.end_time, tz)} · ${b.ev.label}`}
                            className="absolute top-[3px] cursor-pointer overflow-hidden rounded-[5px] px-1 text-left transition-transform hover:z-10 hover:scale-y-110"
                            style={{
                              left: `${left}%`,
                              width: `${Math.max(width, 0.35)}%`,
                              height: rowHeight - 6,
                              background: `${row.color}22`,
                              borderLeft: `2px solid ${row.color}`,
                            }}
                          >
                            <span className="block truncate text-[9.5px] font-medium leading-[1.5]" style={{ color: "#1E293B" }}>
                              {b.ev.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <p className="mt-2.5 text-[10.5px] text-[#94A3B8]">
          Zoom with ± to see sub-hour detail. Click any block to inspect, re-tag or remove it.
        </p>
      </div>

      {/* Inspector */}
      {selected && (
        <div className="os-card p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-[#0F172A]/5 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#475569]">
                  {selected.category.replace("_", " ")}
                </span>
                <span className="mono text-[11px] text-[#64748B]">
                  {clock(selected.start_time, tz)}–{clock(selected.end_time, tz)} ·{" "}
                  {Math.round(selected.duration_sec / 60)}m
                </span>
              </div>
              <p className="mt-1 truncate text-[13px] font-semibold text-[#0F172A]">{selected.label}</p>
              <p className="text-[11px] text-[#94A3B8]">
                source: {selected.source.replace("_", " ")}
                {typeof selected.metadata.met === "number" ? ` · MET ${selected.metadata.met}` : ""}
                {typeof selected.metadata.net_kcal === "number"
                  ? ` · ${Math.round(selected.metadata.net_kcal)} net kcal`
                  : ""}
                {typeof selected.metadata.total_kcal === "number"
                  ? ` · ${Math.round(selected.metadata.total_kcal)} kcal`
                  : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleDelete(selected.id)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#F3D6D1] bg-[#FBEDEB] px-2 py-1 text-[11px] font-medium text-[#C05B4D]"
              >
                <Trash2 className="h-3 w-3" /> Remove
              </button>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close inspector"
                className="cursor-pointer rounded-lg border border-[var(--hairline)] p-1 text-[#64748B]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--hairline)] pt-2.5">
            <span className="ui-label mr-1">Re-tag</span>
            {ROWS.map((r) => (
              <button
                key={r.id}
                type="button"
                disabled={r.id === selected.category}
                onClick={() => handleRetag(selected, r.id)}
                className={`cursor-pointer rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition ${
                  r.id === selected.category
                    ? "cursor-default border-transparent bg-[#0F172A]/6 text-[#94A3B8]"
                    : "border-[var(--hairline-strong)] text-[#475569] hover:bg-white"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <UnifiedTimeline
        events={dash.timeline_events}
        timezone={tz}
        onUpdated={async () => {
          await onChanged();
        }}
      />
    </div>
  );
}
