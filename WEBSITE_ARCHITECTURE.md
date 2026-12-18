# WEBSITE_ARCHITECTURE.md — My-Day privacy-first website (branch `website`)

Status: **Phase 0 plan — awaiting approval. No code changed yet.**
Base: `c8032ca` on `main` (`website` branched clean from it; `backend/` and `mobile/` untouched).

## 1. Scope

Turn `frontend/` into a static, zero-server personal Life OS and public website:

- `/` landing page, `/privacy` privacy architecture page, `/os` the existing Web OS.
- Self-hosted fonts, strict CSP/security headers, zero external requests.
- Deterministic TypeScript ports of the Python engines, proven against golden fixtures generated from `backend/engines/`.
- Browser-local IndexedDB vault with Demo Sandbox / Personal Vault / Local Desktop Bridge modes, Export / Import / Panic Wipe.
- Preserve every Phase 4 Web OS feature (Dynamic Island, Dock, 6 apps, Circadian theme, Ctrl+K, Future Mirror, Agent Studio, Zen Focus).

## 2. Routes & app shell

No router dependency. A small `frontend/src/router.tsx` (~70 lines) uses the History API:

- `navigate(path)`, `<Link to>`, `<Route path>`; listens to `popstate`; scrolls to top on route change.
- Routes: `/` → `site/LandingPage`, `/privacy` → `site/PrivacyPage`, `/os` → existing `App` shell (moved to `os/OsShell.tsx`, `App.tsx` becomes the route host). Unknown path → redirect `/`.
- `/os?mode=sandbox|vault` sets the initial data mode, then the query is stripped with `history.replaceState`. CTAs on `/` link to `/os?mode=sandbox` ("Open Interactive Demo OS") and `/os?mode=vault` ("Start My Personal Vault (Local Only)").
- SPA fallback so direct refresh works on `/`, `/privacy`, `/os`:
  - `vite preview` already falls back to `index.html` (Vite `appType: 'spa'`).
  - `frontend/vercel.json`: `rewrites` sending `/(.*)` to the built SPA entry file (`index.html`) plus `headers`.
  - `frontend/netlify.toml`: `[[redirects]]` from `/*` to the built SPA entry file with `status = 200` plus `[[headers]]`.
- `index.html` gets final SEO/OpenGraph/Twitter meta, `theme-color`, and a self-hosted SVG favicon (`frontend/public/favicon.svg`, no external URLs). Remove the three `fonts.googleapis.com` / `fonts.gstatic.com` links (`frontend/index.html:12-18`).
- OS gets a subtle back-link to `/` and `/privacy` in the Top Bar / Vault menu.

## 3. Data modes & API facade

Today `api/client.ts` exposes one `ApiSurface` (`typeof liveApi`, 30 methods) and switches between `liveApi` and `sandboxApi` via `apiMode: "live" | "sandbox"` (`client.ts:322-347`). Every OS view talks only to `api`, so the website adds one implementation and changes no view contract.

- `ApiMode = "live" | "sandbox" | "vault"`; `vaultApi` (Stage 2) implements the same `ApiSurface` over IndexedDB + the TS engines.
- Mode switcher in Top Bar and Vault panel: **Demo Sandbox** (`sandboxApi`, 14-day synthetic data, reset anytime) · **My Personal Vault** (`vaultApi`, persistent, zero login, empty state with onboarding) · **Local Desktop Bridge** (`liveApi` at `http://127.0.0.1:8000` with `X-MyDay-Token`).
- Mode resolution on load:
  - `/os?mode=…` wins; otherwise persisted choice in `localStorage["myday_web_mode"]`; otherwise `sandbox` for `/os` demo entry, `vault` if the user already has vault data.
  - **No same-origin `/api/v1/health/ping` probe on the static site.** It would 404 on every page load (a failed network request + endless "Local backend unreachable" banner). `useMode` probes only when the page itself is served by the FastAPI backend (`location.port === "8000"` on `127.0.0.1`/`localhost`) or when the user explicitly selects Local Desktop Bridge.
  - Bridge probe: `GET http://127.0.0.1:8000/api/v1/health/ping`, 1.1 s timeout, manual retry, errors held in component state (no `console.error`, no repeated polling when offline). Token read from `VITE_MYDAY_SYNC_TOKEN` or `localStorage["myday_sync_token"]` (existing helpers).
  - CSP `connect-src` already permits `http://127.0.0.1:8000` and `http://localhost:8000`.
- BYOK guard: if a user enters a personal LLM endpoint/key on the web, the key lives only in `sessionStorage["myday_byok_key"]` (cleared on tab close), is always displayed masked (`••••last4`), and shows the banner "Only aggregated summaries are sent — never raw titles". **This launch makes no third-party LLM calls from the static site** (strict CSP blocks them); the panel explains that LLM polish/chat is available only through Local Desktop Bridge. Spotlight and `/os` commands run on the offline `aiCommandEngine`.

## 4. Browser vault — IndexedDB (`frontend/src/storage/vaultDb.ts`)

Zero-dependency typed wrapper (`storage/idb.ts`, ~90 lines: open/upgrade, `tx`, `getAll`, `put`, `delete`, `clear`, `count`). DB name `myday-vault`, version 1.

| Store | keyPath | Indexes | Contents |
|---|---|---|---|
| `user_profile` | `id` (`"default"`) | — | `UserProfile` (weight/height/age/sex/timezone/bedtime) |
| `life_events` | `id` (auto) | `by_date`, `by_category` | `LifeEvent` rows (timeline, sleep, focus, routines) |
| `nutrition_logs` | `id` (auto) | `by_date` | `NutritionLog` + items + confidence |
| `weight_logs` | `id` (auto) | `by_date` | `WeightLog` (raw + EWMA trend) |
| `goals` | `id` (auto) | — | Goal targets (weight, kcal, focus) |
| `config_files` | `name` | — | `USER.md`, `MEMORY.md`, `RULES.yaml`, and each skill `SKILL.md` |
| `agent_approvals` | `id` (auto) | `by_status` | L2 approvals (pending/approved/rejected) |
| `agent_audit_log` | `id` (auto) | `by_created` | Redacted audit entries |
| `meta` | `key` | — | `schema_version`, `seeded_at`, `settings`, `mode` |

- `vaultDb.exportVault()` → versioned JSON envelope `{ schema: "myday-vault", version: 1, exported_at, data: { store: rows[] } }`.
- `importVault(json)` validates envelope schema/version and each row's required fields (pure validator, unit-tested), rejects mismatches with a readable error, and writes only after full validation (validate everything first, then write; no partial import).
- `panicWipe()` (behind a confirmation modal) deletes the IndexedDB database, clears `localStorage` and `sessionStorage`, and resets in-memory state. Confirmation copy: "Delete every My-Day record in this browser?"
- `storageFootprint()` returns `navigator.storage.estimate()` usage plus per-store row counts for the Zero-Network Proof badge and the Privacy page "Inspect Local Storage Usage".
- Data derivation: dashboard HUD, energy breakdown, correlations and projections in `vaultApi` are computed from stored rows with the TS engines (not stored precomputed), so edits to meals/weights/events immediately update numbers.

## 5. Deterministic engines & Python parity

Bundled data (copied verbatim from `data/`): `frontend/src/data/food_db.json` (165 entries), `frontend/src/data/met_compendium_2024.json` (44 entries). A `scripts/check_website_data_sync.py` (read-only, outside `backend/`) asserts the copies equal the `data/` originals.

| TS module (`frontend/src/engines/`) | Python source | Parity surface |
|---|---|---|
| `energyEngine.ts` | `backend/engines/energy_engine.py` | `computeBmrKcal`, `computeTefKcal`, `MetCompendium`, `computeNetEatKcal`, `computeNeatKcal`, `updateEwmaSeries`, `computeAdaptiveTdee`, `resolveDailyEnergyBurn` |
| `nutrition.ts` (helper) | `backend/engines/nutrition_matcher.py` | `NutritionDatabase.search/match`, `sumItemsMacros` |
| `quickLogParser.ts` | `backend/engines/quick_log_parser.py` | `parse_quick_log_deterministic` (meals with USDA/IFCT fuzzy match + `Database Match`/`Estimated` confidence, workouts with 2024 Net METs, sleep/wake, routines, multi-clause) |
| `trajectoryEngine.ts` | `backend/engines/trajectory_engine.py` | `compute_rolling_correlations` (Pearson/Spearman, strength labels, insufficient-data), `project_trajectory` (30/90-day, slider deltas) |
| `aiCommandEngine.ts` | `backend/engines/ai_command_router.py` | `detect_intent`, `build_rule_from_text`, offline builders for `/log`, `/simulate`, `/brief`, `/focus`, `/rule` (no LLM polish) |

Rounding and numeric parity:

- Same IEEE-754 doubles; Python `math.sqrt/exp/log` vs JS `Math.*` can differ in the last ULP, so float comparisons use `|a-b| <= 1e-9 * max(1, |a|, |b|)`. Integers, strings, enums, booleans and array order are compared exactly.
- Where Python `round()` shapes displayed values, port Python's round-half-to-even helper rather than naive `toFixed`.

Golden fixtures (committed under `frontend/src/engines/__fixtures__/`):

- Generator `scripts/generate_engine_fixtures.py` imports the existing Python engines and writes JSON; it does not modify `backend/`. Deterministic inputs only (fixed dates, fixed profile, seeded synthetic days).
- `energy_golden.json`: BMR grid across sex/age/weight/height; TEF (coupled to intake); net MET with `met <= 1.0` guard and multi-workout; NEAT with stride `heightCm * 0.00415`, step distance, `~0.55 * weightKg * distanceKm`, sedentary baseline, overlap guard; EWMA series (α 0.15); adaptive TDEE: <14 valid days (labelled `Approximate Burn (±10–15%)`), ≥14 days, outlier rejection `>1.5%/week`; end-to-end daily burn.
- `quick_log_golden.json`: ~30 utterance → `QuickLogParseResult` pairs spanning Indian IFCT staples (dal, roti, paneer, idli, poha…), USDA items, grams/quantities, multi-clause logs, unmatched food (`Estimated`), workouts, sleep/wake times, routines, nonsense input.
- `trajectory_golden.json`: correlation windows (7/30 days, flat, constant, short) and 30/90-day projections across several slider sets.
- `ai_command_golden.json`: intent detection, rule YAML builder, and card outputs against a frozen minimal repo snapshot object (the router helpers receive a plain data object; the snapshot is serialized from a seeded backend run or built from fixture rows).
- Each Vitest engine test loads its fixture and asserts parity per case. Fixtures are regenerated only by re-running the script, so drift from Python fails a test.

## 6. Privacy & security headers

Header set (defined here; repeated verbatim in `frontend/vercel.json`, `frontend/netlify.toml`, and the preview hook):

- `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' http://127.0.0.1:8000 http://localhost:8000; object-src 'none'; base-uri 'self'; frame-ancestors 'none';`
- `Referrer-Policy: no-referrer`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Permissions-Policy: camera=(), geolocation=(), payment=(), microphone=(self)` — `interest-cohort=()` removed (obsolete, per decision).
- `frame-ancestors` only works in HTTP headers, so CSP is never put in a `<meta>` tag.

Where applied:

- `frontend/vercel.json`: `headers` for `/(.*)` with the same values (`X-Frame-Options: DENY` as the cross-host fallback).
- `frontend/netlify.toml`: `[[headers]] for = "/*"` with the same values.
- `frontend/vite.config.ts`: `configurePreviewServer(server)` adds the same headers to every response via `server.middlewares.use(...)` — **only** in the preview hook, never `configureServer`, so the dev server and React Refresh inline script keep working. Browser QA on `npm run preview` therefore exercises the real production CSP.
- `style-src 'unsafe-inline'` is required for framer-motion/recharts inline styles. `script-src 'self'` only; no inline scripts in `index.html`.

Web Speech honesty: `/privacy` and the Zero-Network Proof badge state that core usage and IndexedDB storage transmit **0 bytes to external servers**, and that the optional microphone Voice Quick-Log uses the browser's native Web Speech API, which may send audio to the browser vendor's speech service (e.g. Chrome → Google). The mic stays opt-in (click), never auto-starts.

## 7. Vite build, chunks, fonts

- `manualChunks` function in `build.rollupOptions.output`:
  - `react-vendor`: `react`, `react-dom`, `scheduler`
  - `recharts`: `recharts`, `victory-vendor`, `d3-*`, `internmap`, `react-smooth`, `recharts-scale`, `decimal.js*`
  - `framer-motion`: `framer-motion`, `motion-dom`, `motion-utils`
  - `lucide`: `lucide-react`
  - Everything else falls through to Vite's default splitting (lazy `FuelApp` / `FutureMirrorApp` / `StudioApp` keep their own route chunks).
  - Target: **zero `>500 kB` warnings**. If `recharts` still exceeds 500 kB after measurement, deep-import only the chart parts used or drop unused recharts entrypoints; the check is the actual build output.
- Fonts: add `@fontsource/plus-jakarta-sans`, `@fontsource/inter`, `@fontsource/jetbrains-mono`; import only the Latin subsets and weights in use (Jakarta 400/500/600/700, Inter 400/500/600, JetBrains 400/500/600) in `main.tsx`. Delete the Google Fonts links from `index.html`. Verify `frontend/dist/` has no `fonts.googleapis`/`gstatic` strings.
- Dev/preview host settings scoped: `server.host` / `preview.host` bound to `127.0.0.1` in config, plus a narrow `allowedHosts` allowlist (`localhost`, `127.0.0.1`, `.vercel.run`) only for the workspace preview — never `allowedHosts: true`, never in production `vercel.json`/`netlify.toml`.
- `frontend/vercel.json` and `frontend/netlify.toml` live **inside `frontend/` only** (Vercel Root Directory `frontend`); nothing at repo root.

## 8. Pages & WCAG AA contrast fixes

- `/` landing (`src/site/`): `LandingPage`, `SiteNav`, `Hero`, `LivePreviewBento` (CSS/SVG-only Daylight ring, Intake vs Net MET burn, Future Mirror 90-day curve, Quick-Log chip — no recharts import on `/`), `PillarGrid` (4 promises), `CompanionSection` (`.\start-myday.ps1`, ActivityWatch, Android UsageStats + Health Connect), `SiteFooter` (links `/privacy`, `/os`, GitHub repo, "No cookies. No analytics. Your life stays on your device.").
- `/privacy`: what stays in IndexedDB (per-store table), what leaves (nothing by default; loopback bridge; Web Speech caveat; BYOK rule), CSP/no-referrer/self-hosted fonts/privacy-filter/`<untrusted_telemetry>` guardrails, and action buttons Export My Data · Inspect Local Storage Usage · Wipe Browser Vault Now.
- `/os`: existing shell + mode switcher + vault controls (Zero-Network Proof badge, Export, Import, Panic Wipe, BYOK guard) surfaced in Top Bar menu, Agent Studio, and a Vault panel.
- Contrast tokens in `src/index.css`: `--muted #64748b` is 4.44:1 on `--canvas #f7f8fa` (fails AA) → `#57657a` (~5.7:1 on canvas, ~6.1:1 on white). Accent text colors that fail 4.5:1 on white/tints (`--amber #b77a1e` 3.6:1, `--coral #c05b4d` 4.3:1, `--sage #4f7a5f` 4.4:1 on sage tint) get darker text variants `--amber-ink #8a5a12`, `--coral-ink #a8443a`, `--sage-ink #3f6a50`; fills, strokes and tints keep the original hues (≥3:1 graphical contrast). `--faint #94a3b8` (2.5:1) restricted to non-text decoration. Any text using faint / slate-400 / opacity < 100% — including the flagged "Daylight"/"On pace" (`TodayApp.tsx:28,42`), the "/ Agent Studio" breadcrumb, "Late Wind-Down" — moves to the readable token.
- Verification: browser check computing rendered contrast for every visible text node at 390 px and 1280 px on `/`, `/privacy`, `/os` (each screen: 0 nodes below 4.5:1, or 3:1 for large text), alongside overflow / console / failed-request checks.

## 9. Tests & verification gate (Stage 4)

New dev dependencies: `vitest`, `jsdom`, `fake-indexeddb`. Config `frontend/vitest.config.ts` (node env for engines; `jsdom` + `fake-indexeddb/auto` for vault tests) and `"test": "vitest run"` script.

- `energyEngine.test.ts`, `quickLogParser.test.ts`, `trajectoryEngine.test.ts`, `aiCommandEngine.test.ts`: golden-fixture parity + the unit cases named in the brief.
- `vaultDb.test.ts`: save/read per store, export envelope, import validation (valid round-trip, wrong schema, wrong version, malformed row), panic wipe removes DB + localStorage + sessionStorage.
- Gate commands, all on final code:
  - `cd frontend && npx tsc --noEmit` → exit 0
  - `cd frontend && npm test` → 100% pass
  - `cd frontend && npm run build` → exit 0, no chunk >500 kB
  - Zero-leak grep over `frontend/src` and `frontend/dist` for `fonts.googleapis`, `gstatic`, `gtag`, `analytics`, `mixpanel`, `posthog`, `segment`, hardcoded secrets
  - `npm run preview` browser QA on `/`, `/privacy`, `/os` at 390 px and 1280 px: no overflow, no console errors, no failed requests, CSP active; landing → `/os?mode=sandbox` and `/os?mode=vault`; vault save → reload persists; export/import; panic wipe.
- Then `WEBSITE_DEPLOY.md` (Vercel + Cloudflare Pages, `website` branch, Root Directory `frontend`, Build `npm run build`, Output `dist`) and one local commit on `website`; push left to the user until GitHub is connected.

## 10. File map

New: `frontend/src/router.tsx`, `frontend/src/site/*`, `frontend/src/storage/{idb.ts,vaultDb.ts}`, `frontend/src/engines/{energyEngine.ts,nutrition.ts,quickLogParser.ts,trajectoryEngine.ts,aiCommandEngine.ts}` + `__fixtures__/`, `frontend/src/data/{food_db.json,met_compendium_2024.json}`, `frontend/src/vault/{vaultApi.ts,VaultPanel.tsx}`, `frontend/vitest.config.ts`, `frontend/vercel.json`, `frontend/netlify.toml`, `frontend/public/favicon.svg`, `scripts/generate_engine_fixtures.py`, `scripts/check_website_data_sync.py`, `WEBSITE_ARCHITECTURE.md`, `WEBSITE_DEPLOY.md`.

Modified: `frontend/index.html`, `frontend/vite.config.ts`, `frontend/package.json`, `frontend/src/main.tsx`, `frontend/src/App.tsx` (route host; OS shell moved to `os/OsShell.tsx`), `frontend/src/api/client.ts`, `frontend/src/os/useMode.ts`, `frontend/src/os/TopBar.tsx`, `frontend/src/components/AgentStudioView.tsx`, `frontend/src/index.css`, `frontend/src/os/apps/TodayApp.tsx` and other components touched only for contrast tokens/vault wiring. Not touched: `backend/`, `mobile/`, `data/` (read-only source for copies and fixtures).

## 11. Assumptions (change any before approval)

1. BYOK on the static web is stored/guarded/masked only; actual third-party LLM calls stay disabled under strict CSP in this launch (available through Local Desktop Bridge). The banner explains the aggregated-summary rule.
2. Demo Sandbox stays in-memory via existing `sandbox/api.ts`; Personal Vault is the IndexedDB-backed mode; nothing is auto-seeded into Personal Vault (empty onboarding state, with an optional "fill with demo data" action in the Vault panel).
3. `allowedHosts` allowlist is `localhost`, `127.0.0.1`, `.vercel.run` for dev/preview only (needed for the workspace browser check).
4. Golden fixtures compare floats at `1e-9` relative tolerance; the generator script runs with the repo's Python env and is not imported by the app.
5. Existing `PROJECT_MEMORY.md` / `CODE_AUDIT_REPORT.md` are left as-is on `website`.
