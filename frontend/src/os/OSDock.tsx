import { BrainCircuit, Flame, Orbit, Sun, Timer, Waypoints } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type OSAppId = "today" | "timeline" | "fuel" | "future" | "studio" | "zen";

export interface OSApp {
  id: OSAppId;
  label: string;
  hint: string;
  icon: LucideIcon;
  accent: string;
}

export const OS_APPS: OSApp[] = [
  { id: "today", label: "Today", hint: "Daylight cockpit · bento home", icon: Sun, accent: "#B77A1E" },
  { id: "timeline", label: "Timeline", hint: "24h life stream · inspect & re-tag", icon: Waypoints, accent: "#4F7A5F" },
  { id: "fuel", label: "Energy & Fuel", hint: "Nutrition, burn studio & TDEE", icon: Flame, accent: "#C05B4D" },
  { id: "future", label: "Future Mirror", hint: "90-day trajectory simulator", icon: Orbit, accent: "#4F5BD5" },
  { id: "studio", label: "Agent Studio", hint: "Collectors, rules, skills & memory", icon: BrainCircuit, accent: "#334155" },
  { id: "zen", label: "Zen Focus", hint: "Fullscreen deep work · brown noise", icon: Timer, accent: "#4F7A5F" },
];

interface Props {
  active: OSAppId;
  onSelect: (id: OSAppId) => void;
  badge: number;
}

export function OSDock({ active, onSelect, badge }: Props) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center pb-3 sm:pb-4">
      <nav
        aria-label="My-Day OS applications"
        className="glass pointer-events-auto flex items-end gap-1 rounded-[20px] p-1.5 shadow-[var(--elev-3)]"
      >
        {OS_APPS.map((app) => {
          const Icon = app.icon;
          const isActive = active === app.id;
          return (
            <button
              key={app.id}
              type="button"
              onClick={() => onSelect(app.id)}
              aria-label={`${app.label} — ${app.hint}`}
              aria-current={isActive ? "page" : undefined}
              title={`${app.label} · ${app.hint}`}
              className="group relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-[13px] transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1.5 focus-visible:-translate-y-1.5 active:translate-y-0 sm:h-11 sm:w-11"
              style={{
                background: isActive ? "rgba(15,23,42,0.055)" : "transparent",
              }}
            >
              <Icon
                className="h-[19px] w-[19px] transition-colors"
                style={{ color: isActive ? app.accent : "#64748B" }}
                strokeWidth={1.9}
              />

              {app.id === "studio" && badge > 0 && (
                <span className="mono absolute right-1 top-1 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-[#C05B4D] px-1 text-[9px] font-semibold leading-none text-white">
                  {badge > 9 ? "9+" : badge}
                </span>
              )}

              <span
                className={`absolute bottom-[3px] h-1 w-1 rounded-full transition-opacity ${
                  isActive ? "opacity-100" : "opacity-0"
                }`}
                style={{ background: app.accent }}
              />

              <span className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-[var(--hairline)] bg-white px-2 py-1 text-[11px] font-medium text-[#0F172A] opacity-0 shadow-[var(--elev-2)] transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                {app.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
