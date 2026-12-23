import posthog from 'posthog-js';

const posthogKey = import.meta.env.VITE_POSTHOG_KEY;
const posthogHost = import.meta.env.VITE_POSTHOG_HOST;
const isConfigured = Boolean(posthogKey && posthogHost);

/** True only while PostHog runs: configured, consented to, and not on the reset page. */
export let isPostHogEnabled = false;

let initialised = false;
const startListeners = [];

/** Runs the callback each time PostHog starts, now included if it already runs. */
export function onPostHogStart(callback) {
  startListeners.push(callback);
  // Later, so the importing module has finished loading.
  if (isPostHogEnabled) setTimeout(callback);
}

// The reset link carries a token that can set a new password.
function isPasswordResetPage() {
  return /^\/reset-?password\/?$/i.test(window.location.pathname);
}

function hasStatisticsConsent() {
  return window.Cookiebot?.consent?.statistics === true;
}

function withoutTokens(value) {
  if (typeof value === 'string') return value.replace(/([?&]token=)[^&#\s]+/gi, '$1removed');
  if (Array.isArray(value)) return value.map(withoutTokens);
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutTokens(item)]));
  }
  return value;
}

function syncWithConsent() {
  const allowed = isConfigured && hasStatisticsConsent() && !isPasswordResetPage();
  if (allowed === isPostHogEnabled) return;

  if (!allowed) {
    isPostHogEnabled = false;
    // In this order: reset() also clears a stored opt-out.
    posthog.reset();
    posthog.opt_out_capturing();
    return;
  }

  isPostHogEnabled = true;
  if (!initialised) {
    initialised = true;
    posthog.init(posthogKey, {
      api_host: posthogHost,
      capture_pageview: 'history_change',
      // Unused here, and these requests bypass before_send with the full address and referrer.
      advanced_disable_flags: true,
      // Buttons show children's names and ages. The app sends its own named events instead.
      autocapture: false,
      capture_dead_clicks: false,
      session_recording: { maskAllInputs: true, maskTextSelector: '*' },
      before_send: (event) => (event && isPostHogEnabled ? withoutTokens(event) : null),
      logs: {
        serviceName: 'boulders-signup-web',
        environment: import.meta.env.MODE,
      },
      capture_exceptions: {
        capture_unhandled_errors: true,
        capture_unhandled_rejections: true,
        capture_console_errors: false,
      },
    });
  }
  // An earlier withdrawal is remembered across visits.
  if (posthog.has_opted_out_capturing()) posthog.opt_in_capturing();
  startListeners.forEach((callback) => callback());
}

if (isConfigured) {
  ['CookiebotOnConsentReady', 'CookiebotOnAccept', 'CookiebotOnDecline']
    .forEach((name) => window.addEventListener(name, syncWithConsent));
  syncWithConsent();
} else if (import.meta.env.DEV) {
  const missingVariable = posthogKey ? 'VITE_POSTHOG_HOST' : 'VITE_POSTHOG_KEY';
  console.warn(
    `[posthog] ${missingVariable} is not set, so analytics stay off until it is configured.`
  );
}

export default posthog;
