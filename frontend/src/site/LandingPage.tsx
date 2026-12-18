import { useMemo, useState } from "react";
import {
  ArrowRight,
  BatteryCharging,
  Eye,
  Lock,
  Rocket,
  ServerOff,
  Smartphone,
  Timer,
  TrendingUp,
} from "lucide-react";
import { navigate } from "../router";
import { parseSandboxText } from "../sandbox/api";
import { SiteFooter, SiteHeader } from "./SiteChrome";

const FEATURES = [
  {
    icon: Timer,
    title: "5-second quick-log",
    body: "Type “chicken bowl 450g, gym 45 min, woke 7:10” in one line. The parser turns it into meals, workouts and wake time — no forms, no hunting through menus.",
  },
  {
    icon: BatteryCharging,
    title: "Energy balance you can read",
    body: "Calories in, burn from steps and workouts, and your sleep debt, computed locally every time you log. Rest days and training days are weighted the way a coach would.",
  },
  {
    icon: TrendingUp,
    title: "A future mirror",
    body: "Pick a goal — cut, maintain, bulk — and the trajectory engine projects where your weight trend actually lands, with the date you cross the line.",
  },
  {
    icon: Rocket,
    title: "An agent that asks first",
    body: "Briefings, focus sessions and rules run on deterministic engines. Anything consequential shows up as an approval card — nothing happens without your tap.",
  },
  {
    icon: Smartphone,
    title: "Phone companion",
    body: "The same logs, a matching Flutter/Kotlin companion for quick capture on the go, and a local bridge to your desktop when you want the full studio.",
  },
  {
    icon: Eye,
    title: "Zero-network proof",
    body: "The vault badge shows your live storage footprint. Open DevTools and watch: logging writes to IndexedDB and the network tab stays silent.",
  },
];

const SAMPLE_LOG = "chicken bowl 450g, gym 45 min, woke 7:10";

/** Live, vault-free parse of one quick-log line, rendered as ledger rows. */
function HeroQuickLog() {
  const [text, setText] = useState(SAMPLE_LOG);
  const [committed, setCommitted] = useState(SAMPLE_LOG);

  const parsed = useMemo(() => parseSandboxText(committed), [committed]);

  const rows: { label: string; value: string }[] = [
    ...parsed.items.map((item) => ({
      label: `Meal · ${item.foodId.replace(/_/g, " ")}`,
      value: `${item.qty} × serving`,
    })),
    ...parsed.workouts.map((w) => ({
      label: `Workout · ${w.label}`,
      value: `${w.net_kcal} kcal burned`,
    })),
  ];
  if (parsed.wakeHHMM) rows.push({ label: "Wake time", value: parsed.wakeHHMM });
  if (parsed.weightKg !== null) rows.push({ label: "Weigh-in", value: `${parsed.weightKg} kg` });

  return (
    <div
      aria-label="Live quick-log demo"
      style={{
        background: "#FFFDF8",
        border: "1px solid var(--hairline)",
        borderRadius: 6,
        boxShadow: "var(--elev-2)",
        padding: 22,
        maxWidth: 560,
        margin: "36px auto 0",
        textAlign: "left",
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setCommitted(text);
        }}
        style={{ display: "flex", gap: 8 }}
      >
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Try a one-line log"
          style={{
            flex: 1,
            border: "1px solid var(--hairline-strong)",
            borderRadius: 6,
            padding: "10px 12px",
            fontSize: 14,
            fontFamily: "inherit",
            background: "var(--canvas)",
            color: "var(--ink)",
          }}
        />
        <button
          type="submit"
          style={{
            border: "1px solid var(--ledger-ink)",
            background: "var(--ledger)",
            color: "#fff",
            borderRadius: 6,
            padding: "10px 16px",
            fontSize: 13.5,
            fontWeight: 600,
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          Log it
        </button>
      </form>
      <div style={{ marginTop: 14, borderTop: "1px solid var(--hairline)" }}>
        {rows.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--muted)", padding: "12px 2px 0", margin: 0 }}>
            Nothing parsed yet — try “{SAMPLE_LOG}”.
          </p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
            <caption
              style={{
                captionSide: "top",
                textAlign: "left",
                padding: "10px 2px 6px",
                fontSize: 10.5,
                fontWeight: 600,
                letterSpacing: "0.09em",
                textTransform: "uppercase",
                color: "var(--faint)",
              }}
            >
              Parsed in your browser · nothing saved
            </caption>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label} style={{ borderBottom: "1px solid var(--hairline)" }}>
                  <td style={{ padding: "8px 2px", color: "var(--ink-soft)" }}>{row.label}</td>
                  <td style={{ padding: "8px 2px", textAlign: "right", fontVariantNumeric: "tabular-nums", color: "var(--ledger-ink)", fontWeight: 600 }}>
                    {row.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p style={{ fontSize: 12, color: "var(--faint)", margin: "10px 0 0" }}>
        The demo parses locally and saves nothing. Inside the OS, the same line writes
        straight into your vault.
      </p>
    </div>
  );
}

export function LandingPage() {
  return (
    <div style={{ minHeight: "100vh", background: "var(--canvas, #F7F4EE)", color: "var(--ink, #20282B)" }}>
      <SiteHeader route="/" />

      <main style={{ maxWidth: 1080, margin: "0 auto", padding: "40px 20px 0", width: "100%" }}>
        <section style={{ textAlign: "center", padding: "48px 0 56px" }}>
          <p
            className="eyebrow"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              margin: 0,
            }}
          >
            <Lock size={13} aria-hidden /> My-Day — a browser-local personal OS
          </p>
          <h1
            className="display"
            style={{ fontSize: "clamp(36px, 6vw, 60px)", lineHeight: 1.06, margin: "22px 0 16px" }}
          >
            Your day, written in your hands.
            <br />
            Never on our servers.
          </h1>
          <p style={{ fontSize: 18, color: "var(--ink-soft, #3C4A4F)", maxWidth: 640, margin: "0 auto", lineHeight: 1.55 }}>
            My-Day runs entirely in your browser. Every entry, brief and rule lives in a
            local IndexedDB vault you can export, move, or wipe in one click — no account,
            no sync, no telemetry.
          </p>
          <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => navigate("/os")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                background: "var(--ledger, #0E6E5C)",
                color: "#fff",
                border: "none",
                borderRadius: 6,
                padding: "13px 22px",
                fontSize: 15,
                fontWeight: 600,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              Open the OS <ArrowRight size={17} aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => navigate("/privacy")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                background: "transparent",
                color: "var(--ink, #20282B)",
                border: "1px solid var(--hairline-strong, rgba(32,40,43,0.22))",
                borderRadius: 6,
                padding: "13px 22px",
                fontSize: 15,
                fontWeight: 600,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              How privacy works
            </button>
          </div>
          <HeroQuickLog />
        </section>

        <section aria-label="What My-Day does" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16, paddingBottom: 48 }}>
          {FEATURES.map(({ icon: Icon, title, body }) => (
            <article
              key={title}
              style={{
                background: "#FFFDF8",
                border: "1px solid var(--hairline, rgba(32,40,43,0.14))",
                borderRadius: 6,
                padding: 20,
              }}
            >
              <Icon size={20} aria-hidden style={{ color: "var(--ledger, #0E6E5C)" }} />
              <h2 className="display" style={{ fontSize: 17, margin: "10px 0 6px", fontWeight: 600 }}>{title}</h2>
              <p style={{ fontSize: 14, lineHeight: 1.55, color: "var(--ink-soft, #3C4A4F)", margin: 0 }}>{body}</p>
            </article>
          ))}
        </section>

        <section
          aria-label="Privacy summary"
          style={{
            background: "#141B1D",
            color: "#F1EFE8",
            borderRadius: 6,
            padding: "36px 28px",
            marginBottom: 56,
            display: "grid",
            gap: 18,
            gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
          }}
        >
          <div>
            <ServerOff size={20} aria-hidden style={{ color: "#7FB8AA" }} />
            <h2 className="display" style={{ fontSize: 16, margin: "10px 0 4px", color: "#F1EFE8" }}>No server holds your data</h2>
            <p style={{ fontSize: 13, color: "#C8CFCB", lineHeight: 1.5, margin: 0 }}>
              The website has no database and no analytics. Your logs live in an
              IndexedDB vault inside this browser.
            </p>
          </div>
          <div>
            <Lock size={20} aria-hidden style={{ color: "#7FB8AA" }} />
            <h2 className="display" style={{ fontSize: 16, margin: "10px 0 4px", color: "#F1EFE8" }}>Browser-enforced privacy</h2>
            <p style={{ fontSize: 13, color: "#C8CFCB", lineHeight: 1.5, margin: 0 }}>
              A strict Content-Security-Policy blocks every third-party call — the
              guarantee is enforced by your browser, not our word.
            </p>
          </div>
          <div>
            <Eye size={20} aria-hidden style={{ color: "#7FB8AA" }} />
            <h2 className="display" style={{ fontSize: 16, margin: "10px 0 4px", color: "#F1EFE8" }}>Take it or erase it</h2>
            <p style={{ fontSize: 13, color: "#C8CFCB", lineHeight: 1.5, margin: 0 }}>
              Export the whole vault as one JSON file, or hit Panic Wipe and leave
              nothing behind. Both take one tap.
            </p>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
