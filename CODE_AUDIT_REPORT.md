# CODE_AUDIT_REPORT.md — My-Day @ commit `09b88bb` (2026-12-17)

Read-only line-by-line audit of `backend/`, `frontend/src/`, `mobile/`, `scripts/`,
`config.templates/`, `data/`, and root configs. **No source code was modified.**
Findings reference `file:line` and are ordered by severity.

## 1. Exact command outputs (build & test health)

| Check | Command | Result |
|---|---|---|
| Git log | `git log --oneline -n 15` | 5 commits, tip `09b88bb` (see PROJECT_MEMORY.md §9) |
| Working tree | `git status` | clean (before this report; the two report files are new/untracked) |
| Backend tests | `python -m pytest -q` | **36 passed in 9.77s** (8 files: agent+mcp, ai_command, api_integration, collectors+privacy, energy, nutrition+parser, timeline+tz, trajectory) |
| AI command router tests | `python -m pytest tests/test_ai_command.py -q` | **12 passed** |
| Frontend type check | `npx tsc --noEmit` (frontend/) | **exit 0, no errors** |
| Frontend production build | `npm run build` (frontend/) | **✓ built in 4.64s** — `dist/assets/index-DQSks6zr.js` 127.10 kB (gzip 36.69 kB); `charts_motion-hP9xm5ay.js` 716.33 kB (gzip 205.87 kB) with a >500 kB chunk warning |
| Flutter analyze / tests | `flutter analyze`, `flutter test` | **NOT RUN — Flutter SDK not installed in the audit environment** (only audit gap; see F-8) |

## 2. Findings

### MEDIUM

**F-1 · Mobile-ingest auth is opt-in and off by default — `backend/api/routes.py:268-274` — RESOLVED 2026-12-17.**
`POST /ingest/mobile` compares `X-MyDay-Token` only when `settings.myday_sync_token` is
non-empty; unset (the fresh-clone default) means any process that can reach the port can
write telemetry. Combined with `start-myday.ps1 -LanSync` (which binds beyond localhost),
that also exposes every other unauthenticated endpoint below. *Fix:* refuse LAN binds while
the token is unset, or generate a token at first run and print it.
*Resolution:* `LanAuthMiddleware` + `backend/security.py` enforce a constant-time
(`hmac.compare_digest`) `X-MyDay-Token` check on every `/api/` route except
`GET /api/v1/health/ping`; non-loopback binds (`MYDAY_BIND_HOST`, server/local/client
address) fail closed with `401` when no token is set. `start-myday.ps1 -LanSync` now requires
`MYDAY_SYNC_TOKEN`, sets `MYDAY_BIND_HOST=0.0.0.0` and passes `VITE_MYDAY_SYNC_TOKEN` to Vite.
Frontend `client.ts` sends the token from `VITE_MYDAY_SYNC_TOKEN` or `localStorage`
(`myday_sync_token`) without affecting local dev or Sandbox Mode.

**F-2 · Every non-ingest endpoint is unauthenticated — `backend/api/routes.py` (all 21 routes), `backend/api/agent_routes.py` (all routes) — RESOLVED 2026-12-17.**
Deliberate local-first single-user design, acceptable strictly on 127.0.0.1 — but the
surface includes destructive and sensitive operations: `DELETE /nutrition/{id}`,
`DELETE /events/{id}`, `PUT /studio/model` (writes the LLM API key to `./config/`),
`PUT /privacy`, approval resolution. *Fix:* gate everything but `/health*` behind the same
token when the server is not loopback-only.
*Resolution:* the global `LanAuthMiddleware` now covers both routers (GET and mutating
routes), returning `401` on missing/wrong token whenever a token is configured or the app is
LAN-exposed; `GET /api/v1/health/ping` remains open and reports `auth_required`. Covered by
`test_lan_token_auth_enforced_for_api_routes` and
`test_lan_binding_fails_closed_without_token`.

**F-3 · LLM API key round-trips to the browser — `backend/api/agent_routes.py` (`GET /studio/brain`) ↔ `frontend/src/components/AgentStudioView.tsx:55-60` — RESOLVED 2026-12-17.**
`getStudioBrain` returns `model_config` including `api_key`, which the Studio holds in React
state and re-sends on save. Any local XSS or a LAN listener (see F-1/F-2) captures the key.
*Fix:* return a masked hint (e.g. `sk-…last4`) on GET and treat the field as write-only.
*Resolution:* `GET /studio/brain` and `PUT /studio/model` return `api_key: ""`,
`has_api_key`, and `api_key_masked` (`••••last4`); empty/masked/omitted saves preserve the
stored key, `clear_api_key: true` explicitly clears it. `SecretRedactionMiddleware` and the
exception handler strip configured secrets/common key patterns from every API response and
traceback; `record_audit` redacts `agent_audit_log` writes and the inbox redacts reads.
Covered by `test_api_key_masking_and_preservation` and
`test_raw_api_keys_redacted_from_audit_log_and_errors`.

### LOW

**F-4 · 716 kB JS chunk — `frontend/` build output (`charts_motion-*.js`).**
Recharts drives the warning; Future Mirror/Fuel are already lazy views, so split recharts
into its own `manualChunks` entry or dynamic-import the two chart views to keep the shell
at ~127 kB.

**F-5 · `POST /telemetry/sync` accepts a client-controlled simulator flag — `backend/api/routes.py:279-292`.**
`generate_sim_if_offline: bool = True` as a query parameter lets any caller toggle the
simulator fallback remotely; harmless locally, surprising once F-1/F-2 are exposed to LAN.
*Fix:* server-side config only.

**F-6 · Broad `except Exception` fallbacks in parsing paths — `backend/engines/quick_log_parser.py:360`, `backend/engines/time_utils.py:13`, `backend/agent/config_loader.py:152`.**
These are intentional "deterministic fallback on LLM/parse failure" guards and mostly
correct, but they also swallow real bugs (e.g. a schema change would silently degrade
parsing to the rule-based path). *Fix:* narrow to expected exception types or log at
debug level.

**F-7 · `as any` casts for SpeechRecognition — `frontend/src/components/QuickLogBar.tsx:33-40` — RESOLVED 2026-12-17.**
Two `eslint-disable no-explicit-any` casts; works in Chromium, silently absent elsewhere
(the mic button hides correctly). Low priority; a minimal local `.d.ts` would remove them.
*Resolution:* replaced with typed `SpeechRecognitionLike` / `SpeechWindow` declarations
inside `QuickLogBar.tsx`; `tsc --noEmit` clean.

**F-8 · Mobile app never verified at runtime — `mobile/` (975 L Dart, 5 Kotlin files).**
No Flutter SDK in the audit environment, so `flutter analyze`, `flutter test`
(`mobile/test/companion_test.dart`), and the Kotlin build are **unverified**.
`MainActivity.kt:140` has a `result.notImplemented()` branch (a MethodChannel path for an
unavailable capability) — expected defensive code, but it is the kind of stub the checklist
asks about. *Fix:* run the Flutter toolchain on a Windows/Android machine to close this.

### INFO (verified working, recorded as ground truth)

- Deterministic-math invariant holds: `ai_command_router.py` and `brief_narrator.py` only
  format values from engines; `runtime.py:22-29` strips then re-wraps telemetry in
  `<untrusted_telemetry>` and caps it at 2,000 chars, and the system prompt forbids treating
  it as instructions.
- Privacy-before-persistence is real: `collectors/base.py:apply_privacy_filter` honors
  pause-until, blocked apps, and keyword redaction, and `registry.py` applies it on every
  sync before persistence.
- Idempotency: duplicate `life_events.idempotency_key` raises 409 ("Duplicate event
  idempotency key") in `routes.py`.
- Timezone handling: UTC storage + profile-timezone day bucketing with midnight clipping;
  dedicated tests (`tests/test_timeline_and_tz.py`) pass.
- `.gitignore` correctly excludes `data/*.db*`, `.env`, `*.key`; `config/` (the instantiated
  copy with secrets) is ignored, only `config.templates/` is committed.
- Energy-engine math matches spec: Mifflin-St Jeor BMR, net MET (MET−1), NEAT step-overlap
  guard, TEF coupled to intake, EWMA α=0.15 trend, adaptive TDEE with outlier rejection —
  all covered by `tests/test_energy_engine.py`.
- Frontend Live/Sandbox duality: `useMode.ts` probes `/health/ping` (1.1 s timeout, one
  retry) and `sandbox/api.ts` serves the full surface in-memory — no permanent "Loading…"
  failure mode.

## 3. Prioritized fix plan (for approval — nothing changed yet)

1. **P0 — close the LAN hole (F-1, F-2): DONE 2026-12-17.** Require a non-empty sync token
   whenever the server binds non-loopback; apply the token dependency to all mutating routes.
2. **P0 — stop leaking the LLM key (F-3): DONE 2026-12-17.** Mask `api_key` in `GET /studio/brain`.
3. **P1 — mobile verification (F-8):** run `flutter analyze` + `flutter test` where the SDK
   exists; confirm the Kotlin sync worker against a live `/ingest/mobile`.
4. **P2 — bundle hygiene (F-4):** manual chunk for recharts; assert shell < 200 kB.
5. **P2 — narrow exception handling (F-6)** and remove the client-controlled simulator
   flag (F-5); optional `as any` cleanup (F-7).

## 4. Executive summary

The repository is in **notably good shape** and matches its written spec: all four phases
are present, the two hard invariants (no LLM arithmetic; privacy filter before DB writes)
are actually enforced in code, and the full verification battery that can run here passes —
**36/36 backend tests, 12/12 AI-router tests, clean `tsc`, clean production build**. The
only unverified area is the Flutter/Kotlin companion (no SDK in this environment), and the
only real risks are the deliberate local-first auth gaps (F-1/F-2/F-3), which matter the
moment `-LanSync` is used. No dead-code "phantom module" was found; the single
`notImplemented()` branch is a defensive MethodChannel path, not a missing feature.

**Update 2026-12-17:** P0 security items F-1, F-2, F-3 and polish item F-7 are resolved in
the working tree; verification now reports **40/40 backend tests**, clean `tsc`, and a clean
production build. No source code changes were made during the original audit.
