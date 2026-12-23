# /15dage Landing Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/15dage` landing route selling the paid 15-day pass (BRP subscription product 859) as a single-product flow with a one-per-customer guard, by generalizing the existing /99kr firstclimb guard to be route-config-driven.

**Architecture:** All work is in the shipped vanilla-JS app (`app.js`, `styles.css`, `_redirects`) — NOT the React tree. The firstclimb guard block (app.js ~1161–1534) becomes a generic "landing guard" whose blocking labels and modal copy come from the active `LANDING_ROUTE_CONFIG` entry. `/99kr` keeps byte-identical behavior via its own guard config. A new auto-select path handles subscription products (firstclimb's is value-card-only).

**Tech Stack:** Vanilla JS (`app.js`, ~24k lines, global `state`), hand-written CSS, Cloudflare Pages `_redirects`, BRP API3.

**Spec:** `docs/superpowers/specs/2026-12-08-15daypass-landing-design.md` (approved).

## Global Constraints

- There is NO automated test runner. Verification = `npm run build` (vite parses app.js; build failure = syntax error) + grep assertions + manual browser checks on `npm run dev` (port 5173). `npm run lint` is known-broken — do not use it as a gate.
- Debug logging: use `devLog`/`devWarn` (gated on `window.DEBUG_LOGS`), or keep existing `console.log` calls as-is when only renaming around them. Do not add new bare `console.log`.
- HTML into DOM goes through `sanitizeHTML` (already true for the modal — keep it).
- Danish-first; every new i18n key is added to ALL THREE dictionaries (da, en, de) in app.js.
- /99kr non-regression is the contract: guard semantics (block only on positive evidence; API errors allow through), modal copy, GTM events (NO new `select_item` on /99kr), consent copy, confirmation variant must be unchanged.
- The ~18 `isFirstClimbRoute()` call sites that are firstclimb UX (consent terms key, invite share URL, tooltip, test-mode mock, `isFirstClimbPurchase` dual-fire, confirmation rendering at the `isFirstClimbFlow` site) are NOT re-gated. Only the sites named in Task 3 and Task 5 change.
- Commit after every task on branch `feat/15dage-landing`. Commit messages end with `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`.
- Line numbers in this plan are from commit 3cdf35d and WILL drift — always locate edits by the quoted anchor strings, not line numbers.
- BRP prerequisite (manual, not code): product label `15_day_259` created and assigned to product 859 only. Until it exists, /15dage's product list is empty and the flow falls back to step 2 — that fallback is expected and correct.

---

### Task 1: Route plumbing (config, noindex, redirects, CSS)

**Files:**
- Modify: `app.js` (LANDING_ROUTE_CONFIG ~line 595, NON_INDEXABLE_PATHS ~line 617)
- Modify: `_redirects`
- Modify: `styles.css` (~line 2684)

**Interfaces:**
- Produces: route config entries with two NEW optional keys consumed by later tasks:
  - `guard: { blockingLabels: string[], i18nPrefix: string }` (Tasks 2–4)
  - `autoSelect: true` (Task 5)
  - `'/15dage'` entry with `componentName: 'Landing15DayPass'`, `labelKey: '15_day_259'`.

- [ ] **Step 1: Extend LANDING_ROUTE_CONFIG**

In `app.js`, find `const LANDING_ROUTE_CONFIG = Object.freeze({`. Replace the `'/99kr'` entry and add `'/15dage'` after it:

```js
  '/99kr': Object.freeze({
    componentName: 'LandingFirstClimb',
    labelKey: 'firstclimb',
    mode: 'single',
    autoSelect: true,
    guard: Object.freeze({
      // Canonical blocking label is `Første Gang` (BRP admin); legacy
      // `firstclimb` kept defensively. Matched NFC-normalized + lowercased.
      blockingLabels: Object.freeze(['første gang', 'firstclimb']),
      i18nPrefix: 'firstclimb.existingCustomer',
    }),
  }),
  '/15dage': Object.freeze({
    componentName: 'Landing15DayPass',
    labelKey: '15_day_259',
    mode: 'single',
    autoSelect: true,
    guard: Object.freeze({
      // One per customer: any product carrying this BRP label consumes
      // the allowance (today: subscription product 859 only).
      blockingLabels: Object.freeze(['15_day_259']),
      i18nPrefix: 'landing15day.existingCustomer',
    }),
  }),
```

- [ ] **Step 2: Add /15dage to NON_INDEXABLE_PATHS**

In the `NON_INDEXABLE_PATHS` set (directly below LANDING_ROUTE_CONFIG), add `'/15dage',` after `'/99kr',`.

- [ ] **Step 3: Add _redirects entries**

Append to `_redirects` (same pattern as /black-week):

```
# 15-day pass landing (same trailing-slash + 200 rewrite pattern as reset-password)
/15dage    /15dage/   308
/15dage/   /index.html    200
```

- [ ] **Step 4: Add the route CSS**

In `styles.css`, find the selector list ending `html[data-landing-route="LandingBlackWeek"] .category-item[data-category="blackweek"] {` and add one selector to the same rule:

```css
html[data-landing-route="LandingFirstMonthFree"] .category-item[data-category="campaign"],
html[data-landing-route="LandingFreeTrial"] .category-item[data-category="freetrial"],
html[data-landing-route="LandingFirstClimb"] .category-item[data-category="firstclimb"],
html[data-landing-route="Landing15DayPass"] .category-item[data-category="15daypass"],
html[data-landing-route="LandingBlackWeek"] .category-item[data-category="blackweek"] {
    display: block;
}
```

- [ ] **Step 5: Verify**

Run: `npm run build` — expect success.
Run: `npm run dev`, open `https://localhost:5173/15dage` (or http). Expect: signup chrome loads, `<html data-landing-route="Landing15DayPass">` set (inspect DOM), console shows `[Landing Route] Active config: Landing15DayPass 15_day_259` with `window.DEBUG_LOGS = true`. After choosing a gym, step 2 shows only the Prøveperiode category (empty if the BRP label doesn't exist yet — acceptable here).
Also open `/99kr` — unchanged behavior (extra config keys are inert until later tasks).

- [ ] **Step 6: Commit**

```bash
git add app.js styles.css _redirects
git commit -m "Add /15dage landing route plumbing (config, noindex, redirects, CSS)"
```

---

### Task 2: Config-driven blocking labels

**Files:**
- Modify: `app.js` — the guard block between `const FIRSTCLIMB_BLOCKING_LABELS` (~1161) and `function getFirstclimbCatalogProductId` (~1251), plus `isFirstClimbRoute` (~1067).

**Interfaces:**
- Consumes: `guard.blockingLabels` from Task 1's route config.
- Produces (used by Tasks 3–5):
  - `getActiveLandingRouteConfig(): object|null`
  - `getActiveLandingGuard(): {blockingLabels, i18nPrefix}|null`
  - `isGuardedLandingRoute(): boolean`
  - `isAutoSelectLandingRoute(): boolean`
  - `productHasActiveBlockingLabel(product): boolean` (replaces `productHasFirstclimbBlockingLabel`)
  - `normalizeGuardLabelName(value): string` (replaces `normalizeFirstclimbLabelName`)

- [ ] **Step 1: Add route helpers and refactor isFirstClimbRoute**

Find `function isFirstClimbRoute() {` and replace the function with:

```js
function getActiveLandingRouteConfig() {
  return (typeof state !== 'undefined' && state?.landingRouteConfig) || resolveLandingRouteConfig();
}

function getActiveLandingGuard() {
  return getActiveLandingRouteConfig()?.guard || null;
}

// True when the active landing route declares a one-per-customer guard.
function isGuardedLandingRoute() {
  return Boolean(getActiveLandingGuard());
}

// True when the active landing route skips the product step (gym → cart).
function isAutoSelectLandingRoute() {
  return Boolean(getActiveLandingRouteConfig()?.autoSelect);
}

function isFirstClimbRoute() {
  return getActiveLandingRouteConfig()?.componentName === 'LandingFirstClimb';
}
```

- [ ] **Step 2: Replace the hardcoded label list**

Find the block from the comment `// firstclimb is a one-per-customer offer. Every user — new or existing —` through the end of `function productHasFirstclimbBlockingLabel(product) { ... }`. Replace `const FIRSTCLIMB_BLOCKING_LABELS = Object.freeze([...])` and the two functions with:

```js
// One-per-customer landing guard. A customer is disqualified if they have
// ever held a product carrying one of the active route's blocking labels
// (guard.blockingLabels in LANDING_ROUTE_CONFIG, assigned in BRP admin).
// Stored lowercase + whitespace-collapsed; matched with the same normalization.
function normalizeGuardLabelName(value) {
  // NFC-normalize so single-codepoint "ø" (U+00F8) and decomposed
  // "o + combining stroke" (U+006F U+0338) compare equal — BRP sometimes
  // returns the decomposed form.
  return String(value || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getActiveBlockingLabels() {
  const labels = getActiveLandingGuard()?.blockingLabels || [];
  return labels.map(normalizeGuardLabelName);
}

function productHasActiveBlockingLabel(product) {
  const blockingLabels = getActiveBlockingLabels();
  if (blockingLabels.length === 0) return false;
  const labels = Array.isArray(product?.productLabels) ? product.productLabels : [];
  const matched = labels.find((label) => {
    const name = normalizeGuardLabelName(label?.name);
    return blockingLabels.includes(name);
  });
  if (matched) {
    console.log('[landing guard] product label matched blocking list:', {
      productId: product?.id,
      productName: product?.name,
      matchedLabel: matched?.name,
      allLabels: labels.map((l) => l?.name),
    });
  } else if (labels.length > 0) {
    // Help diagnose mismatches when a product *does* carry labels but none
    // are recognised — e.g. encoding drift, unexpected spelling, etc.
    console.log('[landing guard] product carries labels but none are blocking:', {
      productId: product?.id,
      productName: product?.name,
      labels: labels.map((l) => ({ name: l?.name, normalized: normalizeGuardLabelName(l?.name) })),
      blockingList: blockingLabels,
    });
  }
  return Boolean(matched);
}
```

(The `console.log` calls mirror the existing guard's diagnostics 1:1 — keep them `console.log`, they were already that.)

- [ ] **Step 3: Repoint every old-name reference**

Run: `grep -n "productHasFirstclimbBlockingLabel\|normalizeFirstclimbLabelName\|FIRSTCLIMB_BLOCKING_LABELS" app.js`

Expected remaining references (all to fix):
- `customerProfileHasFirstclimbBlockingLabel` body (uses `productHasFirstclimbBlockingLabel`) — near `function customerProfileHasFirstclimbBlockingLabel`
- the `.some((product) => productHasFirstclimbBlockingLabel(product))` line (~1289)
- two uses inside `collectFirstclimbCustomerProductIds` (~1357) and `customerHasFirstclimbBlockingHistory` (~1434)
- `orderHasFirstclimbBlockingProduct` (used by `isFirstClimbPurchase`) — grep for it
- comment mentions at ~12567 and ~14615 (`see FIRSTCLIMB_BLOCKING_LABELS`)

Replace every call `productHasFirstclimbBlockingLabel(` → `productHasActiveBlockingLabel(`, `normalizeFirstclimbLabelName(` → `normalizeGuardLabelName(`, and update the two comments to say `see guard.blockingLabels in LANDING_ROUTE_CONFIG`.

**CAUTION — `orderHasFirstclimbBlockingProduct` / `isFirstClimbPurchase`:** these feed the `purchase_99kr` dual-fire GTM event. They now use `productHasActiveBlockingLabel`, which on /99kr resolves the same labels as before (identical behavior) and on other routes was never reached via `isFirstClimbPurchase`'s earlier `isFirstClimbRoute()` short-circuits. No further change.

- [ ] **Step 4: Verify**

Run: `grep -cn "FIRSTCLIMB_BLOCKING_LABELS\|productHasFirstclimbBlockingLabel\|normalizeFirstclimbLabelName" app.js`
Expected: 0 matches.
Run: `npm run build` — expect success.
Browser: on `/99kr` with DEBUG_LOGS, log in with any account that has purchase history → console shows `[landing guard]` label-diagnostic lines (same shape as the old `[firstclimb]` ones).

- [ ] **Step 5: Commit**

```bash
git add app.js
git commit -m "Landing guard: blocking labels come from route config"
```

---

### Task 3: Guard function renames + call-site re-gating

**Files:**
- Modify: `app.js` — guard functions (~1199–1490), `state` declaration (~7672), `init()` (~9271), login handler (~12568), saveAccount (~14614, ~14850), checkout (~22022, ~22420, ~22448, ~22511).

**Interfaces:**
- Consumes: `isGuardedLandingRoute()`, `getActiveLandingGuard()` from Task 2.
- Produces (used by Tasks 4–5):
  - `runLandingGuard(source): Promise<{blocked: boolean, skipped?: boolean}>`
  - `awaitLandingGuard(): Promise<{blocked: boolean}>`
  - `state.landingGuardPromise`
  - internal renames: `collectLandingGuardCustomerProductIds`, `customerHasLandingBlockingHistory`, `getLandingCatalogProductId`, `resolveProductForLandingGuardCheck`, `_landingGuardAuthFetch`, `refreshAuthenticatedCustomerForLandingGuard`, `landingGuardCustomerRefreshPromise`, `customerProfileHasBlockingLabel`, `collectGuardProductIdsFromCustomerProfile`.

- [ ] **Step 1: Mechanical renames inside the guard block**

Apply these exact renames throughout `app.js` (each old name has NO other meaning in the file — verify with grep before replacing):

| Old | New |
|---|---|
| `_firstclimbAuthFetch` | `_landingGuardAuthFetch` |
| `customerProfileHasFirstclimbBlockingLabel` | `customerProfileHasBlockingLabel` |
| `collectFirstclimbProductIdsFromCustomerProfile` | `collectGuardProductIdsFromCustomerProfile` |
| `getFirstclimbCatalogProductId` | `getLandingCatalogProductId` |
| `firstclimbGuardCustomerRefreshPromise` | `landingGuardCustomerRefreshPromise` |
| `refreshAuthenticatedCustomerForFirstclimbGuard` | `refreshAuthenticatedCustomerForLandingGuard` |
| `collectFirstclimbCustomerProductIds` | `collectLandingGuardCustomerProductIds` |
| `resolveProductForFirstclimbCheck` | `resolveProductForLandingGuardCheck` |
| `customerHasFirstclimbBlockingHistory` | `customerHasLandingBlockingHistory` |
| `runFirstclimbGuard` | `runLandingGuard` |
| `awaitFirstclimbGuard` | `awaitLandingGuard` |
| `state.firstclimbGuardPromise` | `state.landingGuardPromise` |

`customerProfileExposesPurchaseHistory` and `customerProfileHasValueCardHistory` are already generic — leave them.

- [ ] **Step 2: Re-gate the guard entry points**

In `runLandingGuard` (old `runFirstclimbGuard`), change the first line:

```js
  if (!isGuardedLandingRoute()) return { blocked: false };
```

In `awaitLandingGuard` (old `awaitFirstclimbGuard`):

```js
async function awaitLandingGuard() {
  if (!isGuardedLandingRoute() || !state.landingGuardPromise) return { blocked: false };
  return state.landingGuardPromise;
}
```

In the `state` object literal, the property line (~7672) becomes:

```js
  landingGuardPromise: null, // Resolves when a guarded landing route's eligibility check completes (blocks navigation until done)
```

- [ ] **Step 3: Re-gate init()**

In `init()`, find the block starting with the comment `// firstclimb: block navigation/checkout until eligibility is verified` and the condition `if (state.landingRouteConfig?.componentName === 'LandingFirstClimb') {`. Replace condition and body reference (comment wording update included):

```js
  // Guarded landing routes (/99kr, /15dage): block navigation/checkout until
  // eligibility is verified for authenticated arrivals. Non-authenticated users
  // get a no-op promise; checkout re-runs the guard once a customer id exists.
  if (state.landingRouteConfig?.guard) {
    // Skip only the *automatic* eligibility check when this load is a
    // payment-return / success render: the customer now owns the product they
    // just bought, so an auto-run guard would false-block them on the
    // confirmation page. The real checkout-time guards still run on normal
    // loads, so this does not open a URL-param bypass of checkout eligibility.
    state.landingGuardPromise = (isUserAuthenticated() && !state.isPaymentReturnFlow)
      ? runLandingGuard('init')
      : Promise.resolve({ blocked: false });
  }
```

(The separate `if (... === 'LandingFirstClimb') { document.body.classList.add('firstclimb-flow') }` block right after stays exactly as-is — the body class is firstclimb styling, not guard logic.)

- [ ] **Step 4: Re-gate the seven identity-point call sites**

At each site below, change ONLY the gate `if (isFirstClimbRoute())` → `if (isGuardedLandingRoute())` (the inner `runLandingGuard(...)` call was renamed in Step 1). Locate by the quoted source string:

1. Login handler — `const guard = await runLandingGuard('login');` (comment above it mentions /99kr; update comment to `// Guarded landing routes: inspect product history — block only if they've held a product carrying a blocking label (guard.blockingLabels).`)
2. saveAccount pre-check — `runLandingGuard('saveAccount-preCheck')`
3. saveAccount duplicate-email — `runLandingGuard('saveAccount-duplicateEmail')`
4. Checkout entry — the block containing `await awaitLandingGuard();` and `runLandingGuard('checkout-pre')`
5. Checkout post-create — `runLandingGuard('checkout-post-create')`
6. Checkout duplicate-email — `runLandingGuard('checkout-duplicateEmail')`
7. Checkout pre-order — `runLandingGuard('checkout-pre-order')` (update its comment `// /99kr: final guard...` → `// Guarded landing routes: final guard once customer id is known — blocks order creation.`)

Do NOT touch any other `isFirstClimbRoute()` site in this task.

- [ ] **Step 5: Verify**

Run: `grep -cn "runFirstclimbGuard\|awaitFirstclimbGuard\|firstclimbGuardPromise" app.js`
Expected: 0 matches.
Run: `grep -n "runLandingGuard(" app.js` — expected exactly 8 call sites (init + the seven above) plus the function definition.
Run: `npm run build` — expect success.
Browser sanity on `/99kr`: load logged-out → no guard network calls; the flow works to the form step. On `/` (main flow): log in → NO guard runs (no `[landing guard]` history fetches), because `isGuardedLandingRoute()` is false there.

- [ ] **Step 6: Commit**

```bash
git add app.js
git commit -m "Landing guard: rename firstclimb guard generics, gate on route guard config"
```

---

### Task 4: Blocked modal per-route copy + i18n keys

**Files:**
- Modify: `app.js` — `blockFirstClimbExistingCustomer` (~1663) and its one caller inside `runLandingGuard`; i18n dictionaries (da ~9937, en ~10349, de ~10470).

**Interfaces:**
- Consumes: `getActiveLandingGuard().i18nPrefix` (Task 2), `runLandingGuard` (Task 3).
- Produces: `blockLandingExistingCustomer({ email, source })`; i18n keys `landing15day.existingCustomer.{block,title,body,cta}`.

- [ ] **Step 1: Generalize the modal function**

Rename `blockFirstClimbExistingCustomer` → `blockLandingExistingCustomer` (one definition + one call inside `runLandingGuard`). Replace its copy-resolution lines (`const title = ...`, `const baseBody = ...`, `const ctaLabel = ...`) with prefix-driven lookups; everything else in the function (checkout-button disabling, modal DOM with id `firstclimbBlockerModal` and `firstclimb-modal-*` classes, `sanitizeHTML`, close handlers) stays byte-identical — the id/classes are styling hooks shared by both flows:

```js
  const prefix = getActiveLandingGuard()?.i18nPrefix || 'firstclimb.existingCustomer';
  const title = (typeof t === 'function' && t(`${prefix}.title`))
    || 'This offer is for new climbers only';
  const baseBody = (typeof t === 'function' && t(`${prefix}.body`))
    || 'We already have a profile linked to your email {email}. You can still climb — pick one of our other products.';
```

and

```js
  const ctaLabel = (typeof t === 'function' && t(`${prefix}.cta`))
    || 'See other entry options';
```

- [ ] **Step 2: Add the i18n keys**

In the **da** dictionary, directly after the `'firstclimb.existingCustomer.cta'` line, add:

```js
    'landing15day.existingCustomer.block': 'Du har allerede brugt din prøveperiode.',
    'landing15day.existingCustomer.title': 'Du har allerede brugt din prøveperiode',
    'landing15day.existingCustomer.body': 'Prøveperioden (Første 15 Dage) kan kun købes én gang pr. konto, og {email} har allerede brugt den. Du er stadig velkommen til at klatre — vælg et af vores andre produkter.',
    'landing15day.existingCustomer.cta': 'Se andre adgangsmuligheder',
```

In the **en** dictionary, after its `'firstclimb.existingCustomer.cta'` line:

```js
    'landing15day.existingCustomer.block': "You've already used your 15-day pass.",
    'landing15day.existingCustomer.title': "You've already used your 15-day pass",
    'landing15day.existingCustomer.body': "The 15-day trial pass (Første 15 Dage) is a one-per-customer offer, and {email} has already used it. You're still welcome to climb — pick one of our other products.",
    'landing15day.existingCustomer.cta': 'See other entry options',
```

In the **de** dictionary, after its `'firstclimb.existingCustomer.cta'` line:

```js
    'landing15day.existingCustomer.block': 'Du hast deinen 15-Tage-Pass bereits genutzt.',
    'landing15day.existingCustomer.title': 'Du hast deinen 15-Tage-Pass bereits genutzt',
    'landing15day.existingCustomer.body': 'Der 15-Tage-Pass (Første 15 Dage) kann nur einmal pro Konto gekauft werden, und {email} hat ihn bereits genutzt. Du kannst trotzdem klettern — wähle eines unserer anderen Produkte.',
    'landing15day.existingCustomer.cta': 'Andere Zugangsoptionen ansehen',
```

- [ ] **Step 3: Verify**

Run: `grep -cn "blockFirstClimbExistingCustomer" app.js` — expected 0.
Run: `grep -c "landing15day.existingCustomer" app.js` — expected 12 (4 keys × 3 dictionaries).
Run: `npm run build` — expect success.
Browser: in the console on `/99kr`, run `blockLandingExistingCustomer({ email: 'x@y.dk' })` → modal shows the FIRSTCLIMB copy (99 kr day-ticket text). Then on `/15dage` run the same → modal shows the 15-day-pass copy. Close button works on both.

- [ ] **Step 4: Commit**

```bash
git add app.js
git commit -m "Landing guard: blocked-modal copy from route i18n prefix, add /15dage strings"
```

---

### Task 5: Single-product auto-select for subscriptions + step indicator

**Files:**
- Modify: `app.js` — `advanceFirstClimbFromGym` (~1495), its call site (~28535), step-indicator Access-hiding (~9204), step-index mapping (~29218).

**Interfaces:**
- Consumes: `awaitLandingGuard()` (Task 3), `isAutoSelectLandingRoute()` (Task 2), `trackSelectItemEvent({product, productId, category, type})` (existing, ~15815).
- Produces: `advanceSingleProductLandingFromGym()` replacing `advanceFirstClimbFromGym()`.

- [ ] **Step 1: Generalize the advance function**

Replace `advanceFirstClimbFromGym` entirely with:

```js
// Single-product landing flows (/99kr, /15dage). Once the gym is chosen we
// have everything we need to skip the product-selection step and drop the
// user straight into the form/checkout step with the product already selected.
async function advanceSingleProductLandingFromGym() {
  const guard = await awaitLandingGuard();
  if (guard.blocked) return;

  if (state.selectedBusinessUnit && !productsLoadPromise) {
    loadProductsFromAPI();
  }
  try { await productsLoadPromise; } catch (_) {}

  const product = (state.landingMatchedProducts || [])[0];
  if (!product) {
    devWarn('[Landing Route] single-product auto-select aborted — no matched product');
    state.currentStep = 2;
    showStep(2);
    updateStepIndicator();
    updateNavigationButtons();
    updateMainSubtitle();
    return;
  }

  // Same discriminator the catalog uses: subscriptions have priceWithInterval.
  const isSubscription = product?.priceWithInterval?.price?.amount !== undefined;
  if (isSubscription) {
    // /15dage: mirror exactly what clicking the 15daypass plan card sets
    // (handlePlanSelection: category '15daypass' → isMembership → 'membership').
    const planId = `15daypass-${product.id}`;
    state.membershipPlanId = planId;
    state.selectedProductId = product.id;
    state.selectedProductType = 'membership';
    // select_item fires for the subscription flow only — /99kr tracking is
    // intentionally unchanged (it never emitted select_item on auto-select).
    trackSelectItemEvent({
      product,
      productId: product.id,
      category: '15daypass',
      type: 'membership',
    });
  } else {
    const planId = `punch-${product.id}`;
    state.membershipPlanId = planId;
    state.selectedProductId = product.id;
    state.selectedProductType = 'punch-card';
    state.valueCardQuantities.set(planId, 1);
  }

  // Form/checkout step (addons step 3 is always skipped in this codebase).
  state.currentStep = 4;
  showStep(4);
  updateStepIndicator();
  updateNavigationButtons();
  updateMainSubtitle();
  try { updateCartSummary(); } catch (_) {}
  scrollToTop();
  setTimeout(() => scrollToTop(), 200);

  // Black Week: offer the coffee upsell on top of the form step.
  // Continue/skip both re-assert step 4, leaving the selected card intact.
  maybeShowBlackWeekBoostUpsell();
}
```

NOTE: the spec says `selectedProductType: '15daypass'`, but the real click path (`handlePlanSelection`) sets `'membership'` for the 15daypass category and the rest of the codebase checks `selectedProductType === '15daypass' || membershipPlanId.startsWith('15daypass-')`. Mirroring the click path (`'membership'` + `15daypass-` plan id) is the correct reading of the spec's intent ("mirror existing category behavior"); this deviation is intentional.

- [ ] **Step 2: Re-gate the gym-advance call site**

Find (in the step-navigation code, ~28534):

```js
    if (isFirstClimbRoute()) {
      advanceFirstClimbFromGym();
      return;
    }
```

Replace with (and update the comment above it from `/99kr (LandingFirstClimb): single-product flow...` to `// Single-product landing flows (/99kr, /15dage): skip step 2 entirely — auto-select the product and jump straight to the form/checkout step.`):

```js
    if (isAutoSelectLandingRoute()) {
      advanceSingleProductLandingFromGym();
      return;
    }
```

- [ ] **Step 3: Re-gate the step indicator (two sites)**

Site A (~9204): in the block with comment `// 1b) /99kr (firstclimb): the Access step is skipped, so hide it in the indicator too.`, change `if (isFirstClimbRoute()) {` → `if (isAutoSelectLandingRoute()) {` and update the comment to `// 1b) Single-product landing flows: the Access step is skipped, so hide it in the indicator too.`

Site B (~29218): in the step-index mapping, change `const firstClimbFlow = isFirstClimbRoute();` → `const singleProductFlow = isAutoSelectLandingRoute();` and rename its two uses in the same if/else chain (`!firstClimbFlow` → `!singleProductFlow`, `firstClimbFlow ? 1 : 2` → `singleProductFlow ? 1 : 2`). Update the comment line `// /99kr flow: Access is hidden...` to `// Single-product landing flows (/99kr, /15dage): Access is hidden, so Step 1 → 0 (Home Gym), Step 4 → 1 (Send)`.

- [ ] **Step 4: Verify**

Run: `grep -cn "advanceFirstClimbFromGym" app.js` — expected 0.
Run: `npm run build` — expect success.
Read `TRACKING.md` (repo rule before tracking changes) and confirm `select_item` via `trackSelectItemEvent` matches the documented Data Layer contract — it is the same helper every other selection uses, so no GTM container change is needed.
Browser on `/99kr`: pick a gym → lands on form step with the 99 kr ticket in the cart, step indicator shows Home Gym → Send, NO `select_item` in `window.dataLayer`.
Browser on `/15dage`: pick a gym → if the BRP label exists, lands on form step with 259 kr product in cart and `select_item` present in `window.dataLayer`; if the label does not exist yet, falls back to step 2 with the devWarn (expected until BRP config lands).

- [ ] **Step 5: Commit**

```bash
git add app.js
git commit -m "Generalize single-product landing auto-select; /15dage subscription path with select_item"
```

---

### Task 6: Full manual verification + preview deploy

**Files:** none (verification only; fixes loop back into the task that owns them).

- [ ] **Step 1: Build + grep audit**

```bash
npm run build
grep -cn "FirstclimbGuard\|firstclimbGuardPromise\|FIRSTCLIMB_BLOCKING_LABELS\|advanceFirstClimbFromGym\|blockFirstClimbExistingCustomer" app.js   # expect 0
grep -n "isFirstClimbRoute()" app.js   # expect ONLY the UX sites: consent terms, invite URL, tooltip, test-mode mock, isFirstClimbPurchase, confirmation rendering, firstclimb-flow body class, cart/terms variants — NO guard or step-skip sites
```

- [ ] **Step 2: /99kr regression (localhost, except payment)**

With DEBUG_LOGS on:
1. Fresh visit → gym → form step, 99 kr in cart, indicator Home Gym → Send. No `select_item` in dataLayer.
2. Log in as a customer with a prior firstclimb purchase → blocked modal with the ORIGINAL 99 kr copy, logged out after block.
3. Log in as a customer without firstclimb history → allowed through.
4. Guard console logs read `[landing guard]` but fire ONLY on /99kr (and /15dage), never on `/`.

- [ ] **Step 3: /15dage checks (localhost, except payment)**

Requires the BRP `15_day_259` label on product 859:
1. Fresh visit → gym → form step, 259 kr in cart, `select_item` in dataLayer, activation-date picker present (category-driven).
2. Log in as a customer who has held product 859 → blocked modal with 15-day-pass copy (da + en via language switcher).
3. Log in as a customer with only a free-trial (`15daypassfree`) history → NOT blocked.
4. `/` main flow still shows the full catalog; back/forward between `/` and `/15dage` toggles the collapsed category list.

- [ ] **Step 4: Preview deploy + payment**

Payment links do not work on localhost (CORS). Deploy the branch and test there:

```bash
npm run build
npx wrangler pages deploy ./dist --branch feat/15dage-landing
```

On the pages.dev URL: /15dage happy path through payment chooser — **259 kr shown (not 0 kr) in both desktop modal and mobile bottom sheet** — complete a test payment if a test card/MobilePay flow is sanctioned, confirmation page shows the 15-day-pass copy ("Dit prøvepas" eyebrow). Also verify `/15dage` direct load works on Pages (trailing-slash redirect chain) and the page carries noindex.

- [ ] **Step 5: Commit any fixes, then hand off for PR**

Fixes discovered here belong to the task that owns the code; re-run that task's verify step after fixing. When green, the branch is ready for PR (do not open one without the user's go-ahead).
