import type { ErrorCode } from "@/lib/api/error-codes";

/**
 * What the registry in lib/api/error-codes.ts does not say: whether a client
 * may retry, which routes raise the code, and what to do about it. The record
 * is typed over the registry's own keys, so adding a code there without a row
 * here is a type error, and the errors page cannot list a code it cannot
 * advise on.
 */
export type Retry = "no" | "after" | "backoff";

export interface ErrorGuide {
  /** "after" waits for Retry-After; "backoff" retries on a growing delay. */
  retry: Retry;
  /** Where it comes from, in words that stay true when a route moves. */
  where: string;
  action: string;
}

export const ERROR_GUIDE: Record<ErrorCode, ErrorGuide> = {
  INVALID_REQUEST: {
    retry: "no",
    where: "Any route that reads a body or a query",
    action:
      "Fix the request. Each problem is listed in details, so read it instead of guessing.",
  },
  INVALID_ID: {
    retry: "no",
    where: "Routes with a scan id in the path",
    action: "Send the 32 character hex id the scan call returned.",
  },
  UNAUTHENTICATED: {
    retry: "no",
    where: "Any route, before it runs",
    action: "Send an Authorization: Bearer header with an API key.",
  },
  INVALID_API_KEY: {
    retry: "no",
    where: "Any route that takes a key",
    action:
      "Check the key is current, not revoked, and used from the address it is bound to. Make a new one if it was rotated.",
  },
  FORBIDDEN: {
    retry: "no",
    where: "Any route",
    action:
      "The account may not do this. Retrying with the same credentials gives the same answer.",
  },
  SCOPE_MISSING: {
    retry: "no",
    where: "Routes that need a scope",
    action:
      "Create a key with the scope the operation names, or add the scope to the key.",
  },
  TERMS_ACCEPTANCE_REQUIRED: {
    retry: "no",
    where: "Any route that takes a key",
    action: "Sign in to the web app and accept the current terms once.",
  },
  CSRF_REJECTED: {
    retry: "no",
    where: "Writes made with a session cookie, before the route runs",
    action:
      "Send the request from the page that owns the session, or use a key. A script calling with a key and no Origin header is not checked.",
  },
  BLOCKED: {
    retry: "no",
    where: "Scan creation",
    action:
      "The target is not allowed. details.reason says why, and details.reasonCode names the kind of rule: BLOCKED_BY_OWNER, BLOCKED_BY_ADMIN, NOT_ON_ALLOWLIST or RULES_UNAVAILABLE. Do not retry the same target, except after RULES_UNAVAILABLE, which clears on its own. A refused row of a bulk scan carries the same reasonCode beside its code.",
  },
  DOMAIN_NOT_VERIFIED: {
    retry: "no",
    where: "Scans that ask for active probes or a port scan",
    action:
      "Verify the domain on the Attack surface page, or drop the option that needs it.",
  },
  CRAWL_PAGE_LIMIT: {
    retry: "no",
    where: "Crawl scans",
    action: "Ask for fewer pages, or move to a plan that allows more.",
  },
  AUTH_FAILED: {
    retry: "no",
    where: "Authenticated scans",
    action:
      "The login did not work with the details given. Test them in a browser, then send corrected ones.",
  },
  UPGRADE_REQUIRED: {
    retry: "no",
    where: "Registered; no v4 route returns it yet",
    action: "Move to a plan that has it, or leave it out.",
  },
  BROWSER_QUOTA_EXHAUSTED: {
    retry: "no",
    where: "Registered; no v4 route returns it yet",
    action: "Wait for next month, or buy more minutes.",
  },
  NOT_FOUND: {
    retry: "no",
    where: "Any unknown path or resource",
    action: "Check the path and the id.",
  },
  SCAN_NOT_FOUND: {
    retry: "no",
    where: "Routes that read, change or cancel one scan",
    action:
      "The id is wrong, or the scan belongs to another account. The two look the same on purpose.",
  },
  NOT_IN_V4: {
    retry: "no",
    where: "A path under /api/v4 that v4 does not have",
    action:
      "Dashboard routes are not part of the API. Check the path against the API reference.",
  },
  UNSUPPORTED_API_VERSION: {
    retry: "no",
    where: "A version segment this instance does not serve",
    action:
      "Use a version the instance serves. GET /api/version lists them in api.supported.",
  },
  METHOD_NOT_ALLOWED: {
    retry: "no",
    where: "Any route",
    action: "The path exists for another HTTP method.",
  },
  CONFLICT: {
    retry: "no",
    where: "Routes that change a resource",
    action:
      "Read the resource again, then send the change against what is there.",
  },
  SCAN_NOT_CANCELLABLE: {
    retry: "no",
    where: "Cancelling a scan",
    action: "The scan already finished. Read its result instead.",
  },
  API_VERSION_SUNSET: {
    retry: "no",
    where: "Retired versions, when the operator turned the switch on",
    action: "Move the client to the current version.",
  },
  PAYLOAD_TOO_LARGE: {
    retry: "no",
    where: "Any route that takes a body, before it runs",
    action: "Send a smaller body.",
  },
  DAILY_LIMIT: {
    retry: "after",
    where: "Scan creation: single, crawl, bulk and authenticated",
    action:
      "The plan's scans for the day are used. Wait until the reset in details.resetsAt, which is 00:00 UTC, or upgrade.",
  },
  API_QUOTA_EXCEEDED: {
    retry: "after",
    where: "Routes that spend the key's request budget",
    action:
      "The key's 24 hour budget is used. Wait for Retry-After, or spread calls across keys.",
  },
  CONCURRENT_SCAN_LIMIT: {
    retry: "after",
    where: "Scan creation",
    action:
      "Too many of your scans are running. Poll the running ones and start the next when one finishes.",
  },
  TARGET_RATE_LIMIT: {
    retry: "after",
    where: "Scan creation",
    action:
      "This domain was scanned too often in the last hour, by anyone. Wait, or verify the domain to lift it.",
  },
  BULK_RATE_LIMIT: {
    retry: "after",
    where: "Bulk scan",
    action: "Too many batches in an hour. Send fewer, larger batches.",
  },
  RATE_LIMITED: {
    retry: "after",
    where: "Routes with a burst limit",
    action: "Slow down and wait for Retry-After.",
  },
  INTERNAL_ERROR: {
    retry: "backoff",
    where: "Any route",
    action:
      "Retry a few times on a growing delay. If it keeps failing, report the requestId.",
  },
  SERVICE_PAUSED: {
    retry: "after",
    where: "Scan creation, and every route during maintenance",
    action: "An operator paused the service. Wait for Retry-After.",
  },
  SERVICE_UNAVAILABLE: {
    retry: "backoff",
    where: "Routes that need a dependency that is down",
    action: "Retry on a growing delay, and honour Retry-After when it is sent.",
  },
};

export const RETRY_LABEL: Record<Retry, string> = {
  no: "No",
  after: "Yes, after Retry-After",
  backoff: "Yes, with backoff",
};
