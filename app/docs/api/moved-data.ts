import type { UiPathKey } from "@/lib/docs/ui-paths";

/**
 * The endpoints this page had a card for before 4.0.0 that the web app owns.
 * Each keeps its old anchor id, so a bookmark to /docs/api#post-keys lands on
 * its own line under "Moved to internal, unsupported" instead of on nothing.
 * The list is deleted with the internal aliases, which are the last place the
 * old v3 paths answer.
 */
export interface MovedRow {
  /** The id the card had. */
  id: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  /** The path the card showed, under the old base. */
  path: string;
  /** Where the same thing is done in the app, as a path in the docs' UI table. */
  where: UiPathKey | null;
}

export const MOVED_ROWS: readonly MovedRow[] = [
  {
    id: "post-browser-sessions",
    method: "POST",
    path: "/browser/sessions",
    where: null,
  },
  {
    id: "get-browser-sessions",
    method: "GET",
    path: "/browser/sessions",
    where: null,
  },
  {
    id: "get-browser-sessions-logs",
    method: "GET",
    path: "/browser/sessions/logs",
    where: null,
  },
  {
    id: "delete-browser-sessions",
    method: "DELETE",
    path: "/browser/sessions",
    where: null,
  },
  {
    id: "get-keys",
    method: "GET",
    path: "/keys",
    where: "profile.developer.apiKeys",
  },
  {
    id: "post-keys",
    method: "POST",
    path: "/keys",
    where: "profile.developer.apiKeys",
  },
  {
    id: "post-keys-rotate",
    method: "POST",
    path: "/keys/{id}/rotate",
    where: "profile.developer.apiKeys",
  },
  {
    id: "post-keys-revoke",
    method: "POST",
    path: "/keys/{id}/revoke",
    where: "profile.developer.apiKeys",
  },
  {
    id: "post-keys-reset-binding",
    method: "POST",
    path: "/keys/{id}/reset-binding",
    where: "profile.developer.apiKeys",
  },
  {
    id: "get-domains",
    method: "GET",
    path: "/domains",
    where: "profile.developer.domains",
  },
  {
    id: "post-domains",
    method: "POST",
    path: "/domains",
    where: "profile.developer.domains",
  },
  {
    id: "post-domains-verify",
    method: "POST",
    path: "/domains/{id}/verify",
    where: "profile.developer.domains",
  },
  {
    id: "delete-domains",
    method: "DELETE",
    path: "/domains",
    where: "profile.developer.domains",
  },
  {
    id: "patch-domains-id",
    method: "PATCH",
    path: "/domains/{id}",
    where: "profile.developer.domains",
  },
  {
    id: "get-webhooks",
    method: "GET",
    path: "/webhooks",
    where: "profile.developer.webhooks",
  },
  {
    id: "post-webhooks",
    method: "POST",
    path: "/webhooks",
    where: "profile.developer.webhooks",
  },
  {
    id: "patch-webhooks",
    method: "PATCH",
    path: "/webhooks",
    where: "profile.developer.webhooks",
  },
  {
    id: "patch-webhooks-id",
    method: "PATCH",
    path: "/webhooks/{id}",
    where: "profile.developer.webhooks",
  },
  {
    id: "post-webhooks-rotate-secret",
    method: "POST",
    path: "/webhooks/{id}/rotate-secret",
    where: "profile.developer.webhooks",
  },
  {
    id: "get-webhooks-deliveries",
    method: "GET",
    path: "/webhooks/{id}/deliveries",
    where: "profile.developer.webhooks",
  },
  {
    id: "delete-webhooks",
    method: "DELETE",
    path: "/webhooks",
    where: "profile.developer.webhooks",
  },
];

/** The status codes the reference spells out, for the table under the cards. */
export interface StatusRow {
  status: string;
  meaning: string;
  detail: string;
}

export const STATUS_ROWS: readonly StatusRow[] = [
  {
    status: "400",
    meaning: "Bad request",
    detail:
      "Unreadable JSON, a missing or invalid field (INVALID_REQUEST), or a scan id in the path that is not 32 hex characters (INVALID_ID). details names each problem.",
  },
  {
    status: "401",
    meaning: "Unauthorized",
    detail:
      "A call with no credential is a JSON 401 with the code UNAUTHENTICATED, never a redirect to the login page. The scheme name is case-insensitive, so bearer works as well as Bearer. A key that is unknown, revoked, expired or bound to another address is INVALID_API_KEY: a bound key used from the wrong network is a 401, not a 403. Every 401 carries WWW-Authenticate.",
  },
  {
    status: "403",
    meaning: "Forbidden",
    detail:
      "The key is fine and the call is not allowed: a scope it lacks (SCOPE_MISSING), terms to accept in the app (TERMS_ACCEPTANCE_REQUIRED), a target on the blocklist (BLOCKED), a domain you have not verified (DOMAIN_NOT_VERIFIED), more crawl pages than your plan allows (CRAWL_PAGE_LIMIT), or a request from a browser page that failed the cross-site check (CSRF_REJECTED).",
  },
  {
    status: "404",
    meaning: "Not found",
    detail:
      "SCAN_NOT_FOUND for a scan that does not exist or is not yours. The two answers are the same on purpose.",
  },
  {
    status: "409",
    meaning: "Conflict",
    detail:
      "Cancelling a scan that already finished (SCAN_NOT_CANCELLABLE), exporting one that has not completed, or an AI provider key that cannot be read.",
  },
  {
    status: "413",
    meaning: "Payload too large",
    detail:
      "The body is bigger than the route accepts (PAYLOAD_TOO_LARGE). Send a smaller one, such as fewer URLs in a bulk request.",
  },
  {
    status: "422",
    meaning: "Unprocessable",
    detail:
      "A login that failed or could not be confirmed (AUTH_FAILED), or a demo scan target that could not be fetched.",
  },
  {
    status: "429",
    meaning: "Too many requests",
    detail:
      "A limit was reached, and code says which. Reads are limited too, not only scans: a spent request budget answers history, status and reputation reads with a 429. Every 429 carries Retry-After, so wait that long. DAILY_LIMIT clears at 00:00 UTC, so retrying it in a loop only adds noise.",
  },
  {
    status: "500",
    meaning: "Internal error",
    detail:
      "INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.",
  },
  {
    status: "502",
    meaning: "Bad gateway",
    detail:
      "Something the call depends on failed: the AI provider on a summary, or the page after a successful login on an authenticated scan.",
  },
  {
    status: "503",
    meaning: "Service unavailable",
    detail:
      "SERVICE_PAUSED when an operator paused the service or switched scanning off, and SERVICE_UNAVAILABLE when a dependency is down. Both always carry Retry-After in whole seconds, so wait that long before retrying.",
  },
  {
    status: "504",
    meaning: "Gateway timeout",
    detail:
      "Not sent by the API. A proxy or load balancer in front of it gave up waiting, most often on the slow AI calls (POST /scan/verify and POST /scan/verify-batch). Raise the client timeout, and do not assume the work failed.",
  },
];
