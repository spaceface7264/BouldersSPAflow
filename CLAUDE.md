# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev                # Vite dev server on :5173 (HTTPS if key.pem/cert.pem exist)
npm run build              # tsc + vite build → dist/
npm run lint               # ESLint on .ts/.tsx, max-warnings 0
npm run preview            # Preview the production build
npm run deploy             # Build → ./dist, then wrangler pages deploy (manual prod; auto-deploy off)
npm run deploy:cloudflare  # Build + wrangler deploy --assets=./dist (Workers)
```

There is no test runner configured. `PRE_MERGE_TEST_CHECKLIST.md` and `test-security.sh` / `test-xss.html` are manual checks; treat them as smoke tests, not an automated suite.

The dev server proxies API calls so the frontend can talk to BRP without CORS:
- `/api/ver3/*` → `https://boulders.brpsystems.com/apiserver`
- `/api/*` (everything else) → `https://api-join.boulders.dk`

Both proxies forward `Accept-Language` (defaulting to `da-DK`). See `vite.config.ts`.

## Architecture

This repo is **two apps coexisting in one tree** — be careful which one you are editing.

### 1. The shipped app: vanilla JS + a single HTML page

What actually runs in production:

- `index.html` — the entry point Vite builds. Contains Cookiebot, Google Consent Mode, GTM, and inline Sentry init bootstrap.
- `app.js` — ~24k lines of vanilla JS. This is the real signup flow. It owns global `state`, route handling, all step rendering, BRP API calls, cart math, coupon/discount logic, payment-link generation, and the landing-page variants.
- `styles.css` — ~10k lines of hand-written CSS (no Tailwind output despite `tailwind.config.js`).
- `utils/*.js` — ES module helpers imported by `app.js` (`apiRequest.js`, `apiConfig.js`, `format.js`, `geo.js`, `geolocation.js`, `tokenStorage.js`, `input.js`, `errors.js`, `toast.js`, `dom.js`, `date.js`, `locale.js`).
- `sanitize.js`, `gtm-utils.js`, `postal-codes-dk.js` — additional root-level modules.

Landing routes live inside `app.js` in `LANDING_ROUTE_CONFIG`: `/freetrial`, `/membership-offer`, `/99kr` (firstclimb day-ticket), `/black-week` (time-windowed), and `/15dage` (discounted 15-day pass). They are SPA routes handled by `app.js` — there is no router library. `/99kr` and `/15dage` carry a `guard` config: a one-per-customer eligibility check keyed on BRP product labels (`runLandingGuard` in `app.js`), enforced at page load, login, account creation, and checkout. `/15dage` additionally offers blocked customers a one-click swap to the standard-price pass.

Password reset is a separate early-return route, not a landing variant: `/reset-password` and `/resetPassword`. `init()` shows `#passwordResetPage` and skips the signup chrome. Forgot-password **request** is `POST /api/ver3/auth/resetpassword` with GoActive `appId` 416 (required so BRP mints a usable JWT). **Complete** is `PUT /api/ver3/customers/{id}` with `Authorization: Bearer <token>` from `?token=`. The BRP email template rewrites `$url` from `boulders.goactivebooking.com` to `join.boulders.dk`; rollback is restoring `href="$!url"`. `_redirects` must 308 the no-slash path to the trailing-slash path, then 200-rewrite `/reset-password/` to `index.html`. A 200 rewrite of `/reset-password` → `/index.html` is canonicalized to `/` and the form never shows.

### 2. The TypeScript/React scaffold (in progress, not yet the shipped flow)

A parallel React app is being built but is not what users see in production yet:

- `src/main.tsx` — React entry; mounts `app/App.tsx` (there is no `#root` element in `index.html`, so it never runs in production).
- `app/App.tsx` — the React root component.
- `features/signup/` — feature module with `components/`, `routes/`, `api/`, `schemas/`, `state/`. Uses React Hook Form + Zod + Zustand + React Query.
- `shared/` — `ui/` (Button, Card, Input, Select, Stepper), `lib/` (http, tokens), `types/`, `constants/`, `styles/tokens.css`.

When the user asks for a change to the live signup behavior, default to editing `app.js` and `index.html` unless they explicitly point at `features/` or `src/`. When working in the React tree, respect the ESLint `import/no-internal-modules` allowlist (`.eslintrc.cjs`): cross-feature imports are forbidden; go through `shared/**` or the feature's public surface.

### Backend & API proxy

All API traffic goes to BRP API3. The full OpenAPI 3.0 spec is at `docs/brp-api3-openapi.yaml` — consult it before guessing endpoint shapes.

In production (Cloudflare Pages), `functions/api-proxy/index.ts` is the CORS-validating proxy:
- Caller passes the target path in `?path=` (e.g. `/api-proxy?path=/api/ver3/services/...`).
- Origin allowlist is enforced (production domains + `*.pages.dev` + localhost dev ports). Unknown origins get 403.
- Path allowlist (`/api/*`, `/services/*`, `/ver3/*`) is defense-in-depth.
- Routing rule (do not "simplify" — backend confirmed):
  - `/api/ver3/*` → `https://boulders.brpsystems.com/apiserver/api/ver3/*` (full prefix kept)
  - `/services/*` → `https://boulders.brpsystems.com/apiserver/api/ver3/services/*`
  - `/ver3/*` → `https://boulders.brpsystems.com/apiserver/api/ver3/*`
  - everything else → `https://api-join.boulders.dk/*`
- 1 MB body cap. `Authorization` and `Accept-Language` are forwarded.

`functions/api/referrals/` holds additional Pages Functions. `vite.config.ts` has a `copyFunctionsPlugin` that copies `functions/` (and `postal-codes-dk.js`, `_headers`, `_redirects`) into `dist/` at build close — Pages then deploys them.

### Build details worth knowing

- `vite.config.ts` resolves `base` from `VITE_BASE_PATH` or `GITHUB_REPOSITORY` (for GH Pages-style hosting), defaulting to `/`.
- Sentry source-map upload runs only when `SENTRY_AUTH_TOKEN` is set at build time; `SENTRY_ORG`/`SENTRY_PROJECT`/`VITE_SENTRY_RELEASE` override defaults.
- `sourcemap: true` is on for prod builds (uploaded then deleted from `dist/assets`).
- `tsconfig.json` includes `src`, `app`, `features`, `shared` and `functions`; legacy `app.js` and `utils/*.js` are not type-checked.

## Conventions

- Production frontend is Danish-first. Default `Accept-Language` is `da-DK`; copy is bilingual via i18n in `app.js`.
- Money is half-krone–rounded; always use `formatCurrencyHalfKrone` / `formatPriceHalfKrone` / `roundToHalfKrone` from `utils/format.js` rather than ad-hoc rounding.
- HTML inserted into the DOM must go through `sanitizeHTML` from `sanitize.js`.
- Debug logging is gated on `window.DEBUG_LOGS === true`; outside that flag `console.log`/`warn` are no-ops. Use `devLog`/`devWarn` in `app.js`.
- Auth/session state is cookie-backed via `utils/tokenStorage.js` (`readLoginSessionCookie`, `writeLoginSessionCookie`, `clearLoginSessionCookie`, `hydrateFromCookie`).
- Dates sent to BRP use the user's *local* calendar date, not UTC — see `getTodayLocalDateString` in `app.js`.
- Tracking (GA4, Meta, TikTok, Google Ads) has its own handover doc: `TRACKING.md`. Read it before changing tracking code, the CSP in `_headers`, or the GTM container — it covers the Data Layer contract, which deploy target applies `_headers`, and the failure mode where a missing CSP domain silently kills a tag while GTM still reports success.
