import { useEffect, useState } from "react";

export type SiteRoute = "/" | "/privacy" | "/os";

function normalize(pathname: string): SiteRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/privacy") return "/privacy";
  if (path === "/os") return "/os";
  return "/";
}

/** Minimal history router — three real paths, SPA fallback handled by the host. */
export function useRoute(): SiteRoute {
  const [route, setRoute] = useState<SiteRoute>(() =>
    typeof window === "undefined" ? "/" : normalize(window.location.pathname)
  );

  useEffect(() => {
    const onPop = () => setRoute(normalize(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return route;
}

export function navigate(path: SiteRoute): void {
  if (window.location.pathname.replace(/\/+$/, "") === path) return;
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo(0, 0);
}
