/**
 * Auth callback normalizer (hash-router conflict, 2026-09-26).
 *
 * Gotrue appends auth tokens as a SECOND '#'-fragment when the email
 * redirect target is a hash route: …/#/reset-password#access_token=… —
 * supabase-js cannot parse the nested fragment (its URL parser reads
 * '/reset-password#access_token' as one key) and its initialize() can
 * fail on the malformed callback, which poisons initializePromise and
 * hangs every later auth call.
 *
 * This module MUST be imported before anything constructs the Supabase
 * client (import order in main.tsx does this): it rewrites the URL to
 * the clean route synchronously and parks the auth params in
 * sessionStorage; the target page (e.g. ResetPassword) establishes the
 * session from them.
 */
(function normalizeNestedAuthHash() {
  try {
    const raw = window.location.hash;
    if (!raw || raw.indexOf("#", 1) === -1) return;
    const splitAt = raw.indexOf("#", 1);
    const route = raw.slice(0, splitAt);
    const authParams = raw.slice(splitAt + 1);
    if (!/[&=]/.test(authParams)) return;
    if (!/access_token=|error_code=|error_description=/.test(authParams)) return;
    sessionStorage.setItem("cb:auth-callback-params", authParams);
    sessionStorage.setItem("cb:auth-callback-route", route.replace(/^#\/?/, ""));
    sessionStorage.setItem("cb:auth-callback-at", String(Date.now()));
    // Same-document hash rewrite: the router renders the clean route and
    // no reload is needed (module evaluation continues synchronously).
    window.location.replace(window.location.pathname + window.location.search + route);
  } catch { /* never block app boot on the normalizer */ }
})();

export {};
