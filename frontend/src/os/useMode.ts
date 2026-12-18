/// <reference types="vite/client" />
import { useCallback, useEffect, useRef, useState } from "react";
import { setApiMode, type ApiMode } from "../api/client";

const PROBE_TIMEOUT_MS = 1100;

const BRIDGE_BASES = ["http://127.0.0.1:8000", "http://localhost:8000"];

/**
 * Decides which data surface the OS runs on.
 *
 * - Served from the local dev server (same-origin `/api` proxied by Vite): probe the
 *   backend and flip between `live` and `sandbox` automatically.
 * - Served from the static website (no same-origin API): never probe same-origin —
 *   it would 404 on every load. Start in `sandbox` (browser vault) and let the user
 *   opt into the Local Desktop Bridge, probed directly at 127.0.0.1:8000.
 */
export function useMode() {
  // Same-origin probing is a dev-server convenience only (Vite proxies /api to the
  // local backend). The preview server and the deployed static site have no same-origin
  // API — probing there would 404/500 on every load, so they start in sandbox and let
  // the user opt into the Local Desktop Bridge at 127.0.0.1:8000.
  const isStaticSite =
    typeof window !== "undefined" &&
    (!import.meta.env.DEV ||
      window.location.protocol === "https:" ||
      (!window.location.hostname.startsWith("127.") &&
        !window.location.hostname.startsWith("localhost")));

  const [mode, setMode] = useState<ApiMode>(isStaticSite ? "sandbox" : "live");
  const [bridgeOn, setBridgeOn] = useState(false);
  const [checking, setChecking] = useState(true);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const inFlight = useRef(false);

  const probe = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      if (isStaticSite && !bridgeOn) {
        setApiMode("sandbox");
        setMode("sandbox");
        return;
      }
      const base = isStaticSite ? BRIDGE_BASES[0] : "";
      const res = await fetch(`${base}/api/v1/health/ping`, {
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
  }, [bridgeOn, isStaticSite]);

  /** Manual Local Desktop Bridge toggle (static site only). */
  const enableBridge = useCallback(
    (on: boolean) => {
      setBridgeOn(on);
      if (!on) {
        setApiMode("sandbox");
        setMode("sandbox");
      }
    },
    []
  );

  useEffect(() => {
    void probe();
    const onFocus = () => void probe();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [probe]);

  return { mode, checking, lastCheckedAt, recheck: probe, bridgeOn, enableBridge, isStaticSite };
}
