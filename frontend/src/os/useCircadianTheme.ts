import { useEffect, useState } from "react";

export type CanvasPeriod = "morning" | "midday" | "evening" | "latenight";
export type ThemeMode = "auto" | "crisp" | "warm";

export const THEME_LABELS: Record<ThemeMode, string> = {
  auto: "Auto Circadian",
  crisp: "Crisp White",
  warm: "Warm Paper",
};

export const PERIOD_LABELS: Record<CanvasPeriod, string> = {
  morning: "Morning Focus",
  midday: "Peak Daylight",
  evening: "Evening Wind-Down",
  latenight: "Late Wind-Down",
};

export function periodForHour(hour: number): CanvasPeriod {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "midday";
  if (hour >= 18 && hour < 22) return "evening";
  return "latenight";
}

function localHour(date: Date = new Date()): number {
  const hh = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  }).format(date);
  return Number(hh);
}

/**
 * Applies the tint on <html data-canvas="…"> so a single CSS variable drives the canvas.
 * Updates once a minute; no per-frame work, no repaint of the subtree.
 */
export function useCircadianTheme() {
  const [themeMode, setThemeMode] = useState<ThemeMode>("auto");
  const [period, setPeriod] = useState<CanvasPeriod>(() => periodForHour(localHour()));

  useEffect(() => {
    const tick = () => setPeriod(periodForHour(localHour()));
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const canvas: CanvasPeriod | "crisp" | "warm" =
    themeMode === "auto" ? period : themeMode === "crisp" ? "crisp" : "warm";

  useEffect(() => {
    document.documentElement.setAttribute("data-canvas", canvas);
  }, [canvas]);

  return {
    period,
    periodLabel: PERIOD_LABELS[period],
    canvas,
    themeMode,
    setThemeMode,
  };
}
