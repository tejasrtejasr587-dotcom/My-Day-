# My-Day Full Repository Audit (`AUDIT_REPORT.md`)

> Stage 0 inspection of commit `38d828e` (`My-Day-`) prior to completing full-stack upgrades, Spatial Browser OS, Flutter + Kotlin Android Companion, one-click launcher, and localhost verification.

---

## 1. Feature Completeness Matrix (Stages 1–4)

| Area | Component / Requirement | Status | Audit Notes |
| :--- | :--- | :--- | :--- |
| **Stage 1** | SQLite WAL schema (`user_profile`, `life_events`, `nutrition_logs`, `energy_burn_logs`, `weight_logs`, `goals`, `agent_approvals`, `agent_audit_log`) | **PARTIAL** | All core tables exist; `life_events` uses `dedup_key` without explicit `idempotency_key` alias/migration, and needs `PATCH /api/v1/events/{id}` + `POST /api/v1/events` for Timeline editing & Zen Focus auto-logging. |
| **Stage 1** | 5-second `quick_log_parser.py` + `data/food_db.json` (IFCT 2017 + USDA) | **PARTIAL** | 126 food entries & fuzzy confidence badges implemented; `DURATION_RE` misses shorthand like `45m` (`m`/`h` without `min`/`hr`) and `"push workout"` activity aliases need explicit entry in `met_compendium_2024.json`. |
| **Stage 1** | Anti-double-counting `energy_engine.py` + `met_compendium_2024.json` | **DONE** | Mifflin-St Jeor BMR, `max(0, MET - 1.0)` Net EAT, ambulatory step-overlap NEAT subtraction, TEF, Health Connect priority, EWMA (`alpha=0.15`), and >=14-day Adaptive TDEE with outlier rejection all verified. |
| **Stage 1** | Deterministic `trajectory_engine.py` + `seed_demo_data.py` | **PARTIAL** | Rolling correlations + 30/90-day curves work; add `delta_bedtime_min` support and grounded `"Note from 90-Day Future You"` synthesis to `SimulatorResponse`. |
| **Stage 2** | `backend/collectors/` (`activitywatch`, `screenpipe`, `mobile`, `mcp_external`, Privacy Filter) | **DONE** | Modular `BaseCollector` registry with pre-DB `apply_privacy_filter` and SQLite `collector_state` persistence. |
| **Stage 2** | File-first `./config.templates/` + gitignored `./config/` | **DONE** | `USER.md`, `MEMORY.md`, `RULES.yaml`, `mcp_servers.json`, and 4 `skills/*.md` playbooks auto-bootstrap on startup. |
| **Stage 2** | Bounded Pydantic AI runtime, `gatekeeper.py`, `scheduler.py` | **DONE** | Model-agnostic factory, `UsageLimits`, `<untrusted_telemetry>` wrapping, 5-min deterministic evaluator, `L1`/`L2`/`L3` gatekeeper. |
| **Stage 2** | `backend/mcp_server.py` (`FastMCP` / `MCPServer`) | **DONE** | Exposes 4 strictly read-only tools (`get_daylight_status`, `get_energy_summary`, `query_life_events`, `get_trajectory_report`) via STDIO & Streamable HTTP. |
| **Stage 2** | `POST /api/v1/ai/command`, `GET /api/v1/health/ping`, `X-MyDay-Token` LAN auth | **MISSING** | Endpoints and token guard not yet implemented; required for Generative UI `Ctrl+K` Spotlight and Android companion auth. |
| **Stage 3** | Dual-Mode Connectivity (Live Local OS + Standalone Web Sandbox) | **MISSING** | Current React app errors if `:8000` is unreachable; needs seamless realistic 14-day in-memory sandbox fallback. |
| **Stage 3** | Spatial Browser OS Shell (`frontend/src/os/`), Dynamic Island, Circadian Theme, 6-App Bottom Dock | **MISSING** | Current UI uses a standard 4-tab layout without Dynamic Island, Circadian Adaptive Light Theme, Recharts Future Mirror, or Zen Focus Web Audio app. |
| **Stage 3** | Global `Ctrl+K` AI Spotlight (`CommandSpotlight.tsx`) with Generative UI Cards & Citations | **MISSING** | Needs slash commands (`/log`, `/simulate`, `/brief`, `/focus`, `/rule`), Web Speech voice, editable cards, and Timeline citation jump. |
| **Stage 4** | Flutter + Native Kotlin Android Companion (`mobile/`) | **MISSING** | `mobile/` directory does not exist yet; Flutter 3.47.8 SDK is installed locally. |
| **Stage 5** | One-Click Launcher (`start-myday.ps1`) & Full Verification | **MISSING** | Launcher script not yet created. |
| **Stage 6** | `.gitignore` Coverage for Mobile & Personal Artifacts | **PARTIAL** | Covers `.db*`, `.env`, `config/`, `.venv/`, `node_modules/`, `dist/`; missing `mobile/build/`, `*.apk`, `local.properties`, `*.jks`, `.dart_tool/`. |

---

## 2. Top 5 Technical Risks & Concrete Fixes

1. **Mobile `idempotency_key` vs. `life_events.dedup_key` Schema Divergence & Missing LAN Auth**
   - *Risk:* Android companion payloads send deterministic SHA-256 `idempotency_key` strings and `X-MyDay-Token` headers over LAN, whereas `life_events` currently names the column `dedup_key` and `POST /api/v1/ingest/mobile` lacks token verification.
   - *Fix:* Add `idempotency_key TEXT` with a `UNIQUE` index on `life_events` (non-destructively migrated via `ALTER TABLE` if absent, mirrored with `dedup_key`), accept `idempotency_key` on `MobileUsageEvent` / `MobileHealthConnectPayload`, and enforce constant-time `X-MyDay-Token` verification via `MYDAY_SYNC_TOKEN` when configured in `.env`.

2. **Quick-Log Shorthand Parsing Failure (`"45m push workout"`)**
   - *Risk:* `DURATION_RE` requires `min|mins|hr|hrs`, causing `"45m push workout"` to skip workout detection and fall through to meal matching.
   - *Fix:* Extend `DURATION_RE` to match compact `m` / `h` suffixes (`45m`, `1.5h`) safely with word boundaries, and add `"push workout"`, `"pull workout"`, `"leg workout"`, `"ppl"` aliases to `data/met_compendium_2024.json`.

3. **SQLite WAL Contention Across Background Collectors, Scheduler & External FastMCP**
   - *Risk:* Long-running HTTP/LLM calls holding `db.get_async_lock()` stall Quick-Log or mobile batches; external STDIO `mcp_server.py` processes cannot see FastAPI's in-process lock.
   - *Fix:* Maintain strict zero-IO-under-lock in `CollectorRegistry` and `AgentRuntime`, and enforce `PRAGMA query_only=ON; PRAGMA busy_timeout=5000;` across all `mcp_server.py` queries (`read_only=True`).

4. **Prompt Injection from Untrusted Desktop Window Titles & Screenpipe OCR**
   - *Risk:* Adversarial browser titles or OCR frames could try overriding `RULES.yaml` autonomy or mutating `MEMORY.md`.
   - *Fix:* Enforce pre-DB `PrivacyFilterConfig`, wrap all raw telemetry inside `<untrusted_telemetry>` with closing-tag stripping, and gate every mutating tool inside `AutonomyGatekeeper` against `SKILL.md` `allowed_tools` + `RULES.yaml` authority levels.

5. **Frontend Offline Failure & Missing `Ctrl+K` / Zen Focus / Future Mirror Interactivity**
   - *Risk:* Opening the Vite app without FastAPI running shows a dead error banner; users lack Timeline inline event editing, Recharts 30/90-day trajectory visualization, and browser-native focus audio.
   - *Fix:* Build a stateful Dual-Mode API/Sandbox client (`frontend/src/sandbox/sandboxStore.ts` + auto-ping on `GET /api/v1/health/ping`), Spatial OS shell (`frontend/src/os/`), Recharts Future Mirror, Web Audio brown-noise/rain Zen Focus app, and `Ctrl+K` Generative UI Spotlight.
