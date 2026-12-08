# /15dage — 15-Day Pass landing flow with one-per-customer guard

**Date:** 2026-12-08
**Status:** Approved design, pending implementation plan

## Goal

A new landing route `/15dage` that sells the paid 15-day pass (BRP subscription
product **859**, "Prøveperiode (Første 15 Dage)", 259 kr one-time) as a
single-product flow, with a **one-per-customer eligibility guard**: a customer
who has ever held this product cannot buy it again.

## Background / constraints

- The business rule is expressed in BRP as subscription level `15_day_259`,
  but **BRP API3 does not expose subscription levels** (verified against
  `docs/brp-api3-openapi.yaml`; the only `level` fields are status severities).
  The guard therefore keys on a **dedicated BRP product label** instead, the
  same mechanism the live `/99kr` firstclimb guard uses (`Første Gang` label).
- The product is a **subscription** (one-time debit), unlike firstclimb's
  value card. It already renders in the main flow's `15daypass` category, so
  confirmation copy, activation-date picker, and pricing display exist.
- A previously held **free** 15-day pass (`15daypassfree`, /freetrial) does
  **not** block the paid pass. Only products carrying the new label block.

## BRP admin prerequisites (manual, before deploy)

1. Create product label `15_day_259`.
2. Assign it to product 859 **only** (not the free-trial product). Any future
   product that should consume the same allowance gets the same label.
3. ~~Update product 859's internal description~~ — done 2026-12-08 (previously
   said "kan bruges flere gange af samme person", contradicting the new rule).

## Design

### 1. Route plumbing

- `LANDING_ROUTE_CONFIG` gains:

  ```js
  '/15dage': {
    componentName: 'Landing15DayPass',
    labelKey: '15_day_259',          // catalog filter
    mode: 'single',
    guard: {
      blockingLabels: ['15_day_259'],
      i18nPrefix: 'landing15day.existingCustomer',
    },
  }
  ```

- `/99kr` gains the equivalent `guard` block:
  `{ blockingLabels: ['første gang', 'firstclimb'], i18nPrefix: 'firstclimb.existingCustomer' }`.
- Add `/15dage` to `NON_INDEXABLE_PATHS`.
- `_redirects`: follow the `/black-week` pattern —
  `/15dage → /15dage/ 308`, then `/15dage/ → /index.html 200`.
- `init()`: the guard kickoff gate changes from
  `componentName === 'LandingFirstClimb'` to "active route config has `guard`".

### 2. Guard generalization (refactor of live /99kr code)

Rename/parameterize the firstclimb guard block (app.js ~1161–1534) into a
route-config-driven landing guard:

| Today (firstclimb-specific)            | After (generic)                      |
|----------------------------------------|--------------------------------------|
| `FIRSTCLIMB_BLOCKING_LABELS` (const)   | `config.guard.blockingLabels`        |
| `runFirstclimbGuard(source)`           | `runLandingGuard(source)`            |
| `awaitFirstclimbGuard()`               | `awaitLandingGuard()`                |
| `customerHasFirstclimbBlockingHistory` | parameterized by blocking labels     |
| `collectFirstclimbCustomerProductIds`  | unchanged logic, generic name        |
| `blockFirstClimbExistingCustomer`      | `blockLandingExistingCustomer`, copy from `config.guard.i18nPrefix` |
| `state.firstclimbGuardPromise`         | `state.landingGuardPromise`          |

**Semantics are unchanged** (this is the contract for /99kr non-regression):

- Block only on **positive evidence** of a prior purchase carrying a blocking
  label, across three sources: subscriptions (`includeInactive=true`),
  value cards, receipts. API errors/profile gaps never block.
- NFC label-name normalization retained.
- On block: clear tokens (logout), show modal with flow-specific copy and a
  CTA to `/`, disable checkout buttons.
- Guard runs at init for authenticated arrivals, and re-runs wherever a
  customer identity appears: post-login, post-account-creation, checkout
  submit. Payment-return loads skip the automatic init run (a buyer now owns
  the product they just bought; see existing /99kr comment).

**Call-site audit is mandatory:** every reference to `runFirstclimbGuard`,
`awaitFirstclimbGuard`, and `firstclimbGuardPromise` must be enumerated in the
implementation plan and its gate switched from `isFirstClimbRoute()` to
"active route has guard config". A missed site lets a repeat customer buy a
second pass; a broken one regresses /99kr.

The ~25 other `isFirstClimbRoute()` touch points (consent terms copy, invite
share message, confirmation variant `firstclimb`, GTM variant) stay
firstclimb-only. `/15dage` must not inherit them; it uses the existing
`15daypass`-category behavior.

### 3. Single-product auto-select (new code)

`advanceFirstClimbFromGym` is value-card-specific (`punch-${id}` plan id,
`valueCardQuantities`). Generalize to one function used by both single-mode
guarded routes, detecting product kind:

- value card (firstclimb): current behavior, unchanged.
- subscription (/15dage): `membershipPlanId = membership-${id}`,
  `selectedProductType: '15daypass'`, no quantity map entry.

Flow: gym chosen → await guard → products loaded → product auto-selected →
jump to step 4 (form/checkout). No-match fallback: drop to step 2 as today.
The 15daypass activation-date picker and one-time price display are
category-driven and need no changes.

### 4. Route-scoped CSS

styles.css gets `[data-landing-route="Landing15DayPass"]` rules collapsing
the static category list to the Prøveperiode category, copying the existing
landing-route pattern — otherwise step 2 flashes the full category list
(~440ms) until products load.

### 5. Copy / i18n

New da/en keys: `landing15day.existingCustomer.title / .body / .cta`
(modal copy mirroring the firstclimb blocked modal, adapted to "you've
already used your 15-day pass"). Everything else exists under the
`15daypass` category keys.

### 6. Tracking

- `select_item` (`trackSelectItemEvent`) fires on the /15dage auto-select
  **only** — /99kr tracking stays byte-identical (it never emitted
  select_item on auto-select and must not start).
- Purchase/confirmation tracking: no changes; `15daypass` product type is
  already handled end-to-end (incl. the TikTok paid-15-day-pass path).
- Read `TRACKING.md` before touching the select_item wiring (repo rule).

## Error handling

- Guard API failures → allow through (never false-block), same as /99kr.
- No product matches the label (BRP misconfig) → existing single-mode
  fallback: step 2 with devWarn; the main catalog still works.
- Blocked at checkout → logout + modal, checkout buttons disabled.

## Testing (manual, no automated suite)

On a pages.dev preview deploy (payment links don't work on localhost):

**/15dage happy path:** land → gym → product 859 auto-selected → 259 kr in
cart and in payment chooser (not 0 kr; mobile bottom sheet + desktop) →
account creation → payment → confirmation shows 15-day-pass copy.
**/15dage guard:** log in as a customer who has held product 859 → blocked
modal at init; also blocked when logging in mid-flow and at checkout.
Free-trial-only history → not blocked.
**/99kr regression:** happy path purchase; blocked at init / login / checkout
for a prior firstclimb holder; modal copy unchanged; no new GTM events.
**Routing:** `/15dage` direct load on Pages (trailing-slash redirect chain),
noindex meta applied, back/forward between `/` and `/15dage` restores the
full catalog.

## Out of scope

- Blocking active members or free-trial alumni (pure BRP label config later).
- React tree (`features/`) — this ships in `app.js` like all live flows.
- Automated tests (none configured in repo).
