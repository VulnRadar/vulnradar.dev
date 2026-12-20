// URLs that other people hold, and therefore the only API paths this codebase
// may spell out by hand. Each one is registered or stored outside our
// control: an OAuth redirect URI in a provider console, a Stripe webhook
// endpoint, the List-Unsubscribe header of mail already delivered, a health
// probe in somebody's compose file, an avatar URL saved in the database, a
// badge pasted into a README. They are written once here and every place that
// emits or checks one reads this file.
//
// None of them carries an API version. Until 4.0 most of them sat under
// /api/v3, which tied an address somebody else holds to the lifetime of one
// API version; they moved in 4.0 so that no later version can force the same
// move again. tests/lib/api/frozen-paths.test.ts ties every entry to a row of
// PERMALINKS in route-registry.ts.
//
// Imports nothing: middleware, client-constants, the email and upload helpers
// and the OAuth routes all use it, and the first of those compiles to the edge.

export const FROZEN = {
  /** Readiness for load balancers and container health checks: 200 or 503. */
  HEALTH: "/api/health/ready",
  STRIPE_WEBHOOK: "/api/webhooks/stripe",
  UNSUBSCRIBE: "/api/account/unsubscribe",
  DISCORD_CALLBACK: "/api/auth/discord/callback",
  OAUTH_CALLBACK: (provider: string) => `/api/auth/oauth/${provider}/callback`,
  STAFF_OIDC_CALLBACK: "/api/auth/staff-oidc/callback",
  WHOAMI_IP: "/api/whoami-ip",
  AVATAR: (userId: number | string) => `/api/avatar/${userId}`,
  BADGE: "/api/badge",
  VERSION: "/api/version",
  SECURITY_TXT: "/api/security-txt",
  /** API versions and client releases, for installed clients. */
  API_HEALTH: "/api/health",
} as const;

// Where the moved entries above lived until 4.0. Outside systems still hold
// these, so each keeps answering, served by the same handler, until API v3
// retires; then they retire with it. V3_PERMALINKS in route-registry.ts is the
// routing side of this list. OPENAPI is the one with no unversioned home: the
// v3 document retires with v3, and /api/v4/openapi.json replaces it.
export const V3_ADDRESSES = {
  HEALTH: "/api/v3/health",
  STRIPE_WEBHOOK: "/api/v3/webhooks/stripe",
  UNSUBSCRIBE: "/api/v3/account/unsubscribe",
  DISCORD_CALLBACK: "/api/v3/auth/discord/callback",
  OAUTH_CALLBACK: (provider: string) =>
    `/api/v3/auth/oauth/${provider}/callback`,
  STAFF_OIDC_CALLBACK: "/api/v3/auth/staff-oidc/callback",
  WHOAMI_IP: "/api/v3/whoami-ip",
  AVATAR: (userId: number | string) => `/api/v3/avatar/${userId}`,
  BADGE: "/api/v3/badge",
  OPENAPI: "/api/v3/openapi.json",
} as const;
