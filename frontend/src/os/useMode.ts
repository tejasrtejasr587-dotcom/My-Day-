import { useCallback, useEffect, useRef, useState } from "react";
import { setApiMode, type ApiMode } from "../api/client";

const PROBE_TIMEOUT_MS = 1100;

/**
 * Decides whether the OS runs against the real local FastAPI + SQLite (`live`) or the
 * deterministic in-memory showcase (`sandbox`). Re-probes on window focus so starting
 * uvicorn while the tab is open flips the OS back to live without a reload.
 */
export function useMode() {
  const [mode, setMode] = useState<ApiMode>("live");
  const [checking, setChecking] = useState(true);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const inFlight = useRef(false);

  const probe = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch("/api/v1/health/ping", {
        signal: controller.signal,
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as { status?: string };
      if (payload.status !== "ok") throw new Error("unexpected ping payload");
      setApiMode("live");
      setMode("live");
    } catch {
      setApiMode("sandbox");
      setMode("sandbox");
    } finally {
      window.clearTimeout(timer);
      inFlight.current = false;
      setChecking(false);
      setLastCheckedAt(Date.now());
    }
  }, []);

  useEffect(() => {
    void probe();
    const onFocus = () => void probe();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [probe]);

  return { mode, checking, lastCheckedAt, recheck: probe };
}
