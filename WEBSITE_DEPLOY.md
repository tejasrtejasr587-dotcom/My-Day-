# WEBSITE_DEPLOY.md — deploying the My-Day website

The `website` branch builds a fully static site in `frontend/dist` (Vite, no
backend). Any static host works; the repo ships ready configs for Vercel
(`frontend/vercel.json`) and Netlify (`frontend/netlify.toml`), both setting the
strict Content-Security-Policy and security headers the privacy promise relies on.

## What the headers guarantee

`connect-src 'self' http://127.0.0.1:8000 http://localhost:8000` means the
browser itself blocks every third-party network call — data cannot leave the
device even if a future bug tried. Keep this directive intact in any host you
choose. Also set: `X-Content-Type-Options: nosniff`, `Referrer-Policy:
no-referrer`, `Permissions-Policy` denying camera/mic/geolocation, and
`Strict-Transport-Security` (the host usually adds HSTS).

Important: the same-origin `/api/v1/*` path does **not** exist on the static
site. The OS detects this (see `frontend/src/os/useMode.ts`) and starts in Web
Sandbox Mode; the Local Desktop Bridge at `127.0.0.1:8000` is opt-in.

## Vercel

1. Connect the repo, or run `npx vercel --prod` from `frontend/`.
2. Framework preset: Vite. Build command `npm run build`, output `dist`
   (already in `vercel.json`).
3. SPA fallback and headers come from `vercel.json` — verify with
   `curl -sI https://<your-domain>/privacy | grep -i content-security`.

## Netlify

1. `npx netlify deploy --prod --dir=dist` from `frontend/`, or connect the repo
   with base `frontend`, build `npm run build`, publish `dist`.
2. Headers come from `netlify.toml`, including the `/privacy` and `/os` SPA
   fallback to `/index.html`.

## Self-host (nginx / any static server)

```
npm ci && npm run build
# serve frontend/dist with the headers from netlify.toml translated to
# `add_header Content-Security-Policy "..." always;` etc.
# SPA fallback: try_files $uri /index.html;
```

## Pre-flight checks (run before promoting a deploy)

```
cd frontend && npx tsc --noEmit && npm run build
python3 -m pytest -q            # repo root; backend suite (40 tests)
```

Then in a browser: load `/`, `/privacy` and `/os` directly (refresh included) —
all three must render with zero console errors, zero failed requests and no
horizontal overflow at 390 px and 1280 px.

## Custom domain

Point your registrar at the host per its DNS instructions. No server-side
secrets are needed; the site holds none by design.
