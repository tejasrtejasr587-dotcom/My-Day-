import { navigate } from "../router";

interface Props {
  route: string;
}

const LINKS: { path: "/" | "/privacy" | "/os"; label: string }[] = [
  { path: "/", label: "Home" },
  { path: "/privacy", label: "Privacy" },
  { path: "/os", label: "Open the OS" },
];

/** Shared top chrome for the static site pages (not the OS shell). */
export function SiteHeader({ route }: Props) {
  return (
    <header
      style={{
        display: "flex",
        alignItems: "center",
        gap: 16,
        padding: "16px 20px",
        maxWidth: 1080,
        margin: "0 auto",
        width: "100%",
      }}
    >
      <a
        href="/"
        onClick={(e) => {
          e.preventDefault();
          navigate("/");
        }}
        style={{ display: "inline-flex", alignItems: "center", gap: 8, textDecoration: "none", color: "inherit" }}
      >
        <img src="/favicon.svg" alt="" width={26} height={26} />
        <strong style={{ fontSize: 17 }}>My-Day</strong>
      </a>
      <nav aria-label="Site" style={{ marginLeft: "auto", display: "flex", gap: 14, alignItems: "center" }}>
        {LINKS.map((l) => (
          <a
            key={l.path}
            href={l.path}
            onClick={(e) => {
              e.preventDefault();
              navigate(l.path);
            }}
            aria-current={route === l.path ? "page" : undefined}
            style={{
              textDecoration: "none",
              color: route === l.path ? "var(--ink, #20282B)" : "var(--muted, #55625F)",
              fontWeight: route === l.path ? 600 : 400,
              fontSize: 14,
            }}
          >
            {l.label}
          </a>
        ))}
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer
      style={{
        maxWidth: 1080,
        margin: "0 auto",
        padding: "28px 20px 40px",
        fontSize: 13,
        color: "var(--muted, #55625F)",
        display: "flex",
        flexWrap: "wrap",
        gap: 12,
      }}
    >
      <span>My-Day — a personal OS for energy, focus and trajectory.</span>
      <a
        href="/privacy"
        onClick={(e) => {
          e.preventDefault();
          navigate("/privacy");
        }}
        style={{ color: "var(--ink-soft, #3C4A4F)" }}
      >
        Privacy
      </a>
      <span aria-hidden>·</span>
      <span>No accounts. No tracking. Data stays in your browser.</span>
    </footer>
  );
}
