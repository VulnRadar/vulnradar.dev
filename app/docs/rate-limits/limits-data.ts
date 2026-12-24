import { RATE_LIMIT_DEFAULTS } from "@/lib/config/constants";
import { apiPath } from "@/lib/api/api-path";
import { DAILY_LIMIT_MESSAGE } from "@/lib/scanner/failure-messages";

/**
 * What /docs/rate-limits prints, kept out of the page so a test can hold it
 * against the code that enforces it. Every number comes from the same table the
 * limiters read; only the wording and the "keyed on" column are written here.
 */

export type NamedLimit = keyof typeof RATE_LIMIT_DEFAULTS;

export interface NamedLimitRow {
  /** An action in words, or a method and path for a call the public API owns. */
  action: string;
  limit: NamedLimit;
  keyedOn: string;
}

export const NAMED_LIMIT_ROWS: NamedLimitRow[] = [
  { action: "Sign in", limit: "login", keyedOn: "IP" },
  { action: "Sign up", limit: "signup", keyedOn: "IP" },
  {
    action: "Sign up, per email address",
    limit: "signupEmail",
    keyedOn: "Email address",
  },
  {
    action: "Forgot password, reset password, resend the verification email",
    limit: "forgotPassword",
    keyedOn: "IP",
  },
  {
    action: "Forgot password, per email address",
    limit: "forgotPasswordEmail",
    keyedOn: "Email address",
  },
  {
    action: "Check a two-factor code",
    limit: "twoFactorVerify",
    keyedOn: "User and IP, and the user alone",
  },
  {
    // Borrowed numbers: these routes call the sign-in limiter's settings with
    // their own bucket each, so tightening sign-in tightens all of them.
    action:
      "Change a password or email, set up or turn off two-factor, regenerate backup codes, link a sign-in provider, delete the account, create an API key",
    limit: "login",
    keyedOn: "User and IP, one bucket per action",
  },
  {
    action: "Re-enter the admin password before a sensitive admin change",
    limit: "adminReauth",
    keyedOn: "User and IP",
  },
  {
    action: "Confirm a billing verification code",
    limit: "billingVerify",
    keyedOn: "User",
  },
  {
    action: "Send or accept a team invite",
    limit: "teamInvite",
    keyedOn: "User",
  },
  { action: "Add a domain", limit: "domainAdd", keyedOn: "User" },
  { action: "Verify a domain", limit: "domainVerify", keyedOn: "User" },
  {
    action: "Open a support ticket",
    limit: "supportTicketCreate",
    keyedOn: "User",
  },
  {
    action: "Close or reopen a support ticket",
    limit: "supportTicketStatus",
    keyedOn: "User",
  },
  {
    action: "Send the contact form (no account needed)",
    limit: "contactForm",
    keyedOn: "IP",
  },
  {
    action: "Start a browser session",
    limit: "browserSession",
    keyedOn: "User",
  },
  {
    action: "Add or remove a scan tag",
    limit: "scanTags",
    keyedOn: "User",
  },
  {
    action:
      "Start a scan from the web app, crawl, authenticated scan, discover URLs or subdomains, refresh DNS, ports or a screenshot",
    limit: "scan",
    keyedOn: "User, one bucket per action",
  },
  {
    action: `POST ${apiPath("/scan/bulk")}`,
    limit: "bulkScan",
    keyedOn: "User",
  },
  {
    action: `GET ${apiPath("/scan/reputation")}`,
    limit: "reputation",
    keyedOn: "User",
  },
  {
    action: `POST ${apiPath("/scan/verify")} and ${apiPath("/scan/verify-batch")} (one shared bucket)`,
    limit: "aiVerify",
    keyedOn: "User",
  },
  {
    action: `POST ${apiPath("/history/{id}/summary")}, and translating a support ticket`,
    limit: "aiSummary",
    keyedOn: "User",
  },
  {
    action: "AI chat, its conversations and feedback",
    limit: "aiChat",
    keyedOn: "User, or IP when signed out",
  },
  {
    action: `GET ${apiPath("/auth/me")} with an API key`,
    limit: "authMe",
    keyedOn: "API key",
  },
  {
    action: "The public directory, a host report and a host trend",
    limit: "publicScans",
    keyedOn: "IP",
  },
  {
    action: `GET ${apiPath("/finding-types")} and GET ${apiPath("/billing/plan-limits")}`,
    limit: "publicScans",
    keyedOn: "IP, each in a bucket of its own",
  },
  {
    action:
      "Export a report, list assets, reply to a support ticket, update a profile",
    limit: "api",
    keyedOn: "User, one bucket per action",
  },
];

/** Attempts and window in minutes, read from the shipped defaults. */
export function limitNumbers(name: NamedLimit): {
  attempts: number;
  minutes: number;
} {
  const { maxAttempts, windowSeconds } = RATE_LIMIT_DEFAULTS[name];
  return { attempts: maxAttempts, minutes: windowSeconds / 60 };
}

/**
 * Scans of one registrable domain per hour, across every account. The constant
 * lives unexported in lib/rate-limiting/target-limits.ts; a test reads it from
 * the source and fails when the two drift.
 */
export const TARGET_LIMIT = { attempts: 120, minutes: 60 } as const;

export interface BudgetRow {
  call: string;
  /** What the call takes from the account's daily scans. */
  scans: string;
  /** What it takes from the key's request budget, when a Bearer key makes it. */
  requests: string;
}

/** Which calls spend which of the two daily counters. */
export const BUDGET_ROWS: BudgetRow[] = [
  { call: `POST ${apiPath("/scan")}`, scans: "1", requests: "1" },
  {
    call: `POST ${apiPath("/scan/crawl")}`,
    scans: "1 per page scanned",
    requests: "1",
  },
  {
    call: `POST ${apiPath("/scan/authenticated")}`,
    scans: "1",
    requests: "1",
  },
  {
    call: `POST ${apiPath("/scan/bulk")}`,
    scans: "1 per URL",
    requests: "1 per URL",
  },
  {
    call: `GET ${apiPath("/history")}, GET, PATCH and DELETE ${apiPath("/history/{id}")}, GET ${apiPath("/history/{id}/report")}`,
    scans: "0",
    requests: "1",
  },
  {
    call: `GET and DELETE ${apiPath("/scan/status/{id}")}`,
    scans: "0",
    requests: "0",
  },
  {
    call: "Discovery, AI verify, AI summary, reputation, finding types",
    scans: "0",
    requests: "0",
  },
];

export interface Sample429 {
  id: string;
  title: string;
  /** What ran out, in a sentence. */
  when: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

const RESETS_AT = "2026-12-07T00:00:00.000Z";

const QUOTA_HEADERS = (limit: number, retryAfter: number) => ({
  "Retry-After": String(retryAfter),
  "X-RateLimit-Limit": String(limit),
  "X-RateLimit-Remaining": "0",
  "X-RateLimit-Used": String(limit),
  "X-RateLimit-Reset": RESETS_AT,
  "X-RateLimit-Policy": "daily",
});

/**
 * One body per way a 429 can arrive. tests/app/docs/rate-limits-claims.test.ts
 * builds each from the real response helper and compares the keys and header
 * names, so a sample here cannot describe a response the server does not send.
 */
export const SAMPLES_429: Sample429[] = [
  {
    id: "daily-limit",
    title: "The account's daily scans are used up",
    when: "A new scan was refused because the plan's scans for the day are spent. Sessions and keys both see it.",
    headers: QUOTA_HEADERS(25, 43200),
    body: {
      error: DAILY_LIMIT_MESSAGE,
      limit: 25,
      used: 25,
      remaining: 0,
      resets_at: RESETS_AT,
      code: "DAILY_LIMIT",
    },
  },
  {
    id: "api-quota",
    title: "The key's request budget is used up",
    when: "A Bearer call was refused because that key spent its requests in the last 24 hours.",
    headers: QUOTA_HEADERS(100, 3511),
    body: {
      error: `Rate limit exceeded. 100 requests per 24 hours. Resets at ${RESETS_AT}`,
      limit: 100,
      used: 100,
      remaining: 0,
      resets_at: RESETS_AT,
      code: "API_QUOTA_EXCEEDED",
    },
  },
  {
    id: "burst",
    title: "A named limit",
    when: "Too many calls to one action inside its window. Only Retry-After comes with it.",
    headers: { "Retry-After": "1840" },
    body: {
      error: "Scan rate limit reached. Please wait before scanning again.",
      code: "RATE_LIMITED",
    },
  },
  {
    id: "bulk",
    title: "The bulk limit",
    when: "The same, for bulk submissions, with its own code.",
    headers: { "Retry-After": "1840" },
    body: {
      error: "Bulk scan rate limit reached. Try again in 31 minute(s).",
      code: "BULK_RATE_LIMIT",
      statusCode: "BULK_RATE_LIMIT",
    },
  },
  {
    id: "concurrent",
    title: "Too many scans running",
    when: "The plan's concurrent scans are all busy. The wait is a fixed ten seconds, because nothing knows when a running scan will finish.",
    headers: { "Retry-After": "10" },
    body: {
      error:
        "You already have 1 scan(s) running. Wait for one to finish, or upgrade for more concurrent scans.",
      statusCode: "CONCURRENT_SCAN_LIMIT",
      code: "CONCURRENT_SCAN_LIMIT",
    },
  },
  {
    id: "target",
    title: "The target was scanned too often",
    when: "Someone, not necessarily you, scanned this domain more than the per-target limit in the last hour.",
    headers: { "Retry-After": "2210" },
    body: {
      error:
        "This target has been scanned too many times in the last hour. example.com is temporarily rate limited to protect it from scan volume. Verify ownership of the domain on the Attack surface page (/attack-surface) to scan it without this limit, or try again later.",
      statusCode: "TARGET_RATE_LIMIT",
    },
  },
];

/** The status line and headers of a sample, then a blank line and the body. */
export function renderSample(sample: Sample429): string {
  const headers = Object.entries({
    "Content-Type": "application/json",
    ...sample.headers,
  })
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");
  return `HTTP/1.1 429 Too Many Requests\n${headers}\n\n${JSON.stringify(sample.body, null, 2)}`;
}

/**
 * Retry-After is a floor, never a ceiling: wait at least that long, and give up
 * on a wait that is hours (a spent daily quota) instead of sleeping on it.
 */
export function backoffTypeScript(appUrl: string): string {
  return `const MAX_WAIT_SECONDS = 120;

async function scanWithRetry(url: string, maxRetries = 3) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch('${appUrl}${apiPath("/scan")}', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer YOUR_API_KEY',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url }),
    });

    if (res.ok) return res.json();
    if (res.status !== 429 && res.status !== 503) {
      throw new Error(\`HTTP \${res.status}: \${await res.text()}\`);
    }
    if (attempt === maxRetries) break;

    // Wait at least what the server says, plus a little jitter.
    const header = Number(res.headers.get('Retry-After'));
    const seconds = Number.isFinite(header) && header > 0 ? header : 2 ** attempt;
    if (seconds > MAX_WAIT_SECONDS) {
      throw new Error(\`Limit reached. Try again in \${seconds}s.\`);
    }
    await new Promise((r) => setTimeout(r, (seconds + Math.random()) * 1000));
  }
  throw new Error('Rate limit retries exceeded');
}`;
}

export function backoffPython(appUrl: string): string {
  return `import random
import time

import requests

MAX_WAIT_SECONDS = 120

def scan_with_retry(url, max_retries=3):
    for attempt in range(max_retries + 1):
        res = requests.post(
            '${appUrl}${apiPath("/scan")}',
            headers={'Authorization': 'Bearer YOUR_API_KEY'},
            json={'url': url},
        )
        if res.ok:
            return res.json()
        if res.status_code not in (429, 503):
            res.raise_for_status()
        if attempt == max_retries:
            break

        # Wait at least what the server says, plus a little jitter.
        try:
            seconds = int(res.headers['Retry-After'])
        except (KeyError, ValueError):
            seconds = 2 ** attempt
        if seconds > MAX_WAIT_SECONDS:
            raise RuntimeError(f'Limit reached. Try again in {seconds}s.')
        time.sleep(seconds + random.random())
    raise RuntimeError('Rate limit retries exceeded')`;
}
