# Phase 4 — UI/OS Upgrade Plan (My-Day → AI-Native "Web OS")

> Phase 0 audit written **before** any source modification, after inspecting `frontend/**`, `backend/**`, `tests/**`, `config.templates/**` at commit `38d828e`.
> Goal: turn the existing light-mode dashboard into a browser operating system with a Dynamic Island, Ctrl+K Generative UI Spotlight, Future Mirror, and Zen Focus — **without breaking the deterministic FastAPI engines or local SQLite/`./config/` storage.**

---

## 1. What is preserved and how it is elevated

### 1.1 Backend API surface (kept bit-for-bit compatible)

| Existing endpoint | Status in Phase 4 | Elevation |
| :--- | :--- | :--- |
| `GET /api/v1/health` | Unchanged | New lightweight `GET /api/v1/health/ping` added beside it for mode detection (no DB work, < 5 ms) |
| `GET/PUT /api/v1/profile` | Unchanged | Edited only from the Top Right settings sheet |
| `GET /api/v1/dashboard` | Unchanged response model | Now feeds 6 OS apps from one fetch; `DashboardResponse` remains the single source of truth |
| `POST /api/v1/quick-log` | Unchanged | Reachable from the Today canvas bar **and** the Spotlight `/log` card |
| `PATCH /api/v1/nutrition/{id}`, `DELETE /api/v1/nutrition/{id}`, `DELETE /api/v1/events/{id}` | Unchanged | Inline gram stepper + block re-tag/delete inside Energy & Timeline apps |
| `POST /api/v1/weights`, `POST /api/v1/goals` | Unchanged | EWMA/TDEE curve in Energy & Fuel |
| `POST /api/v1/ingest/mobile`, `POST /api/v1/telemetry/sync` | Unchanged | Collector switches in Agent Studio |
| `GET /api/v1/analytics/correlations`, `POST /api/v1/simulator/project` | Unchanged | Future Mirror slider → same deterministic `project_trajectory()` |
| `GET /api/v1/foods/search` | Unchanged | Macro/portion editor swap picker |
| `/api/v1/collectors*`, `/api/v1/privacy`, `/api/v1/agent/*`, `/api/v1/studio/*` | Unchanged | Agent Studio app (6th dock app) |

**New (additive only):**

- `GET /api/v1/health/ping` → `{status, mode, version}` — cheap probe for the Live/Sandbox switch.
- `POST /api/v1/ai/command` → `{intent, message, ui_card_type, card_payload, citations, parser_mode}` — structured Generative UI routing through the existing deterministic engines.
- `POST /api/v1/focus/sessions` → logs a completed Zen Focus block into `life_events` (`category="deep_work"`) and recomputes that day's energy.

### 1.2 Frontend views (kept, re-homed inside the OS)

| Existing component | New home (as built) |
| :--- | :--- |
| `DaylightHudStrip` | Superseded by the new Daylight Arc hero in Today (file retained; its HUD/brief data flows through the Island and Today cards) |
| `QuickLogBar` | Today canvas rail **and** Energy & Fuel (unchanged 5-second flow) |
| `UnifiedTimeline` | Timeline app → vertical inspector lane (delete/re-tag/meal-kcal badges preserved) |
| `EnergyBalancePanel` | Superseded by the new Bio-Energy ring + burn breakdown (same `EnergyBurnLog` fields, file retained) |
| `SimulatorView` | Superseded visually by Future Mirror (same `POST /simulator/project` contract + correlations strip, file retained) |
| `AgentStudioView` | Agent Studio app (collectors/privacy/brain/rules/skills untouched) |
| `InboxBriefingView` | Agent Studio → Inbox tab + L2 approvals surfaced in the Dynamic Island |
| `ProfileSettingsModal` | Top-right profile sheet |

All eight keep their exact prop interfaces, so no backend or domain logic is re-implemented in the shell.

### 1.3 Untouched invariants

DPR math (`energy_engine`), Net MET/EAT, NEAT step-overlap guard, TEF coupling, EWMA (α=0.15), Adaptive TDEE blend, merged wall-clock focus metrics, `zoneinfo` day bounds, WAL/busy_timeout, Privacy Gate, L1/L2/L3 Gatekeeper, `./config/` file-first bootstrap. **No engine file is edited.**

---

## 2. Top 5 UI/UX & performance pitfalls (and the exact fix)

### Pitfall 1 — Dead screen when the backend is offline

`App.tsx` sets an error banner and keeps `dashboard === null`, so the entire app is a permanent "Loading…" panel. A public showcase URL (or a laptop with the API not started) shows nothing at all.
**Fix:** `useMode()` probes `/api/v1/health/ping` with an `AbortController` (900 ms timeout, one retry). On failure the app switches to **Interactive Sandbox Mode**: a deterministic 14-day in-memory dataset behind the *same* `api` interface (facade in `api/client.ts`). A status pill reads `Local Sync Active` (sage) vs `Web Sandbox Mode` (indigo). Every widget, slider, quick-log, approval and AI card mutates the in-memory store, so nothing is inert. Detection is re-run on window focus, so starting `uvicorn` later flips the OS to live without a reload.

### Pitfall 2 — Layout jank / scroll jump on every mutation

Every quick-log, gram edit or approval calls `loadDashboard()`, which swaps the whole `dashboard` object, unmounting and re-measuring the timeline; scroll position and hover state jump.
**Fix:** stale-while-revalidate. Keep the previous payload mounted, render a 2 px top progress hairline instead of a skeleton, memoise day rows with `React.memo` + stable `event.id` keys, and reserve heights (`min-h-[...]`, `contain: layout paint`) so refetch cannot shift layout. Only `transform`/`opacity` are animated — never `height`, `top` or `width` (Framer Motion `layout` is used *only* for the Island, which is a single small element).

### Pitfall 3 — `backdrop-filter` GPU tax on integrated graphics

The current sticky header already uses `backdrop-blur-md` across the full viewport width; a naive "glass OS" pass (glass cards, glass dock, glass modals, glass tooltips) would force the compositor to re-blur the scrolling page every frame and drop to ~30 fps at 1080p on Iris Xe / UHD 620.
**Fix:** exactly **two** translucent surfaces — the Dynamic Island pill and the floating dock (both small, `will-change` off, `backdrop-filter: blur(18px) saturate(140%)`). Everything else uses opaque `#FFFFFF` + hairline `1px solid rgba(15,23,42,0.08)` + layered shadows. A `@media (prefers-reduced-transparency: reduce)` and `backdrop-filter` feature query fall back to solid fills. Zero WebGL, zero canvas particles, zero large blurs.

### Pitfall 4 — Horizontal overflow at 1366×768 / 1280×720

`grid-cols-12` with `gap-6` plus fixed-width chart SVGs (`h-60`, 640×230 viewBox), a 4-column studio tab bar and a 6-item labelled dock overflow the viewport on small laptops (and the fixed dock collides with the last row).
**Fix:** shell root `overflow-x: clip`; bento uses `repeat(auto-fit, minmax(260px, 1fr))` with `min-w-0` on every grid child; Recharts wrapped in `ResponsiveContainer` with explicit pixel heights and `debounce={0}`; dock switches to icon-only with accessible tooltips below 1400 px and reserves `pb-[92px]` content padding; type scale via `clamp()`; charts/tables never set a hard `min-width` above their column. Verified at 1366×768 and 1280×720.

### Pitfall 5 — Chat hallucination / raw markdown walls in the AI surface

`/agent/chat` returns free-form LLM text; an LLM-authored Spotlight would invent calorie/weight numbers, and a markdown wall breaks the OS feel.
**Fix:** the server computes every figure deterministically (repository → engines) and returns **typed UI cards** (`meal_activity`, `trajectory_delta`, `briefing`, `focus_launch`, `rule_diff`) plus `citations[]` pointing at real timeline blocks. If `llm_api_key` is set, the LLM may only rephrase the supplied JSON (same guard pattern as `brief_narrator`); on any exception or missing key it falls back to the deterministic template. Unknown intent returns a deterministic help card. The frontend never computes physiology and never renders raw LLM markdown.

### Secondary risks addressed in passing

- Framer Motion/`recharts` bundle weight → both are lazy-loaded per app, so the Today shell stays small.
- Web Audio noise generator must not autoplay → created only after a user click, stopped on unmount, gain node ramped to avoid clicks.
- Sandbox must not leak into live mode → one module-level mode flag, set by the probe, cleared on failure; no `localStorage` write of fake data.

---

## 3. Target architecture

```text
frontend/src/
├── api/client.ts            # facade: live fetch | sandbox impl (same surface)
├── sandbox/dataset.ts       # deterministic 14-day behavioural dataset
├── sandbox/api.ts           # in-memory mutations (quick-log, patch, approvals…)
├── os/
│   ├── useMode.ts           # Live Local vs Web Sandbox probe
│   ├── useCircadianTheme.ts # morning/midday/evening/late-night canvas + override
│   ├── TopBar.tsx           # emblem, workspace, circadian badge, Dynamic Island, clock
│   ├── OSDock.tsx           # floating glass dock, 6 apps, badges, tooltips
│   └── apps/
│       ├── TodayApp.tsx     # Daylight arc, screen-time split, bio-energy ring
│       ├── TimelineApp.tsx  # zoomable 24h stream + inspector
│       ├── FuelApp.tsx      # meals, macros, stacked burn, EWMA vs TDEE
│       ├── FutureMirrorApp.tsx
│       ├── StudioApp.tsx
│       └── ZenFocus.tsx     # fullscreen timer + brown noise + session logging
└── ai/CommandSpotlight.tsx  # Ctrl+K, voice, slash routing, generative cards
```

Backend additions stay additive: `backend/engines/ai_command_router.py`, new schemas, three routes, one new test module.

---

## 4. Performance budget

| Budget | Target |
| :--- | :--- |
| Blurred layers | 2 (Island + dock) |
| Animated properties | `transform`, `opacity` only (Island `layout` size animation excepted) |
| JS animation loop | 1 (`requestAnimationFrame` clock), paused when tab hidden |
| Chart rows | ≤ 96 points (downsampled) |
| Cold route JS | Today shell eager; Future Mirror / Studio lazy |
| Reduced motion | `prefers-reduced-motion` disables springs, breathing dot, arc draw |

---

## 5. Verification gate

1. `pytest` — existing suites + new `tests/test_ai_command.py` (ping, all 5 intents, offline fallback, focus logging, citations present).
2. `npm run typecheck` (`tsc --noEmit`) and `npm run build` in `frontend/` — zero errors.
3. `.gitignore` still excludes `*.db`, `.env`, `node_modules/`, `dist/`, `config/` (covers `USER.md` / `MEMORY.md`).
4. Commit once with the requested message and push to `origin/main`.
