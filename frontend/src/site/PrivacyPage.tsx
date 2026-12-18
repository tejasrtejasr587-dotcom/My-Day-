import { Lock, ShieldCheck } from "lucide-react";
import { SiteFooter, SiteHeader } from "./SiteChrome";

const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "What we collect",
    body: [
      "Nothing. The public My-Day website runs no analytics, no telemetry, no error tracking and no advertising cookies. There is no account system, so there is nothing to sign into and nothing to profile.",
      "When you log your day in the OS, the records are written to an IndexedDB database inside your own browser, on your own device. We have no access to it.",
    ],
  },
  {
    title: "Where your data lives",
    body: [
      "In the “Personal Vault” mode, everything — profile, meals, events, weights, goals, agent history — stays in your browser's IndexedDB storage under the name myday-vault. It never leaves your device unless you export it yourself.",
      "The “Demo Sandbox” mode is the same storage with sample data pre-filled, so you can explore before trusting it with real logs.",
      "The “Local Desktop Bridge” mode connects to a My-Day backend you run yourself on this machine (http://127.0.0.1:8000). That backend is your own process on your own hardware; the website talks only to localhost.",
    ],
  },
  {
    title: "How the browser enforces this",
    body: [
      "Every page is served with a strict Content-Security-Policy: script-src 'self', style-src 'self', font-src 'self' and connect-src limited to the same origin plus 127.0.0.1:8000 for the optional Local Desktop Bridge. This is a hard browser rule, not a promise: no third-party script, font, pixel or API can load, and no request to any analytics host can even start.",
      "We also send Referrer-Policy: no-referrer, X-Content-Type-Options: nosniff, X-Frame-Options: DENY and a Permissions-Policy that denies camera and geolocation.",
    ],
  },
  {
    title: "About API keys (BYOK)",
    body: [
      "My-Day's deterministic features — quick-log parsing, energy balance, trajectory projections, briefs, focus sessions and rules — work fully offline with zero API keys.",
      "If you attach your own LLM endpoint (“bring your own key”), the key is kept masked in display, stored only in this browser, and sent nowhere by the website: the Content-Security-Policy blocks outbound LLM calls. Live third-party LLM features run exclusively through the Local Desktop Bridge, where the key stays on your machine.",
    ],
  },
  {
    title: "Your controls",
    body: [
      "Export — one JSON file containing every record in your vault, generated entirely in your browser.",
      "Import — restore from that file. The file is validated first; a malformed or wrong-version file is rejected without touching your data.",
      "Panic Wipe — deletes the IndexedDB vault and all stored preferences immediately, with a confirmation step. There is no copy on a server, so deleted means deleted.",
    ],
  },
  {
    title: "Changes and contact",
    body: [
      "If this policy ever changes, the change will be described on this page with its date. This page was last updated on 2026-12-17.",
      "My-Day is a self-hostable, open project: you can read the code, run the backend locally, and verify every claim on this page yourself.",
    ],
  },
];

export function PrivacyPage() {
  return (
    <div style={{ minHeight: "100vh", background: "var(--canvas, #F7F4EE)", color: "var(--ink, #20282B)" }}>
      <SiteHeader route="/privacy" />
      <main style={{ maxWidth: 760, margin: "0 auto", padding: "32px 20px 0", width: "100%" }}>
        <p className="eyebrow" style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
          <ShieldCheck size={13} aria-hidden /> No accounts. No analytics. No cloud.
        </p>
        <h1 className="display" style={{ fontSize: "clamp(32px, 5vw, 46px)", margin: "18px 0 10px" }}>
          Privacy
        </h1>
        <p style={{ fontSize: 16, color: "var(--ink-soft, #3C4A4F)", lineHeight: 1.6 }}>
          The short version: your data is stored in your browser and nowhere else.
          The long version is below, in plain language.
        </p>

        {SECTIONS.map((s) => (
          <section key={s.title} style={{ margin: "28px 0" }}>
            <h2 className="display" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 20, fontWeight: 600, margin: "0 0 8px" }}>
              <Lock size={16} aria-hidden style={{ color: "var(--ledger, #0E6E5C)" }} /> {s.title}
            </h2>
            {s.body.map((p, i) => (
              <p key={i} style={{ fontSize: 15, lineHeight: 1.65, color: "var(--ink-soft, #3C4A4F)", margin: "0 0 10px" }}>
                {p}
              </p>
            ))}
          </section>
        ))}
      </main>
      <SiteFooter />
    </div>
  );
}
