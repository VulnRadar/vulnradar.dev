/**
 * Browser-driven form login.
 *
 * A plain `fetch` of a login page only ever sees the server-rendered HTML:
 * a React/Vue login form that the client renders after the page loads is
 * invisible to it. This module opens a real, ephemeral BrowserBase session,
 * navigates to the login page, waits for it to reach a stable loaded state
 * (the `load` event, then a quiet-network settle window so a client-side
 * fetch-then-render pattern gets a chance to finish too), and only then
 * looks for a login form.
 *
 * The browser's job stops there. It never types into or submits the form
 * itself: instead, the rendered HTML is handed to the same
 * `findLoginFormCandidates` tokenizer the plain-HTTP path already used, and
 * the login is submitted as a normal HTTP POST through `safeFetch`, carrying
 * forward any cookies the browser picked up while rendering the page (a
 * challenge-clearance cookie, a session-priming cookie set by client JS,
 * etc). This keeps the actual credential submission, CSRF handling, and
 * post-submit verification on the same well-tested code path
 * `verifySession`/`looksStillSignedOut` already implement, and keeps the
 * browser session itself short-lived: it exists only long enough to render
 * one page and read its cookies, then it is torn down.
 *
 * Ambiguity is never guessed through. If the rendered page holds more than
 * one distinct login-shaped form, or a bot-mitigation challenge page instead
 * of the real site, this fails with a specific, honest reason rather than
 * picking one and hoping.
 */

import {
  createBrowserSession,
  endBrowserSession,
  openCdpPageSession,
  type CdpConnection,
} from "@/lib/browserbase/client";
import {
  checkBrowserbaseQuota,
  recordBrowserbaseSeconds,
} from "@/lib/billing/browserbase-usage";
import {
  acquireConcurrencySlot,
  releaseConcurrencySlot,
} from "@/lib/browserbase/concurrency-queue";
import { getUserPlan } from "@/lib/rate-limiting/daily-limits";
import { logError } from "@/lib/logging/log";
import {
  CONFIG_SCAN_AUTH_BROWSER_MAX_HTML_CHARS,
  CONFIG_SCAN_AUTH_BROWSER_MAX_WAIT_MS,
  CONFIG_SCAN_AUTH_BROWSER_NAV_TIMEOUT_MS,
  CONFIG_SCAN_AUTH_BROWSER_SESSION_TIMEOUT_SECONDS,
  CONFIG_SCAN_AUTH_BROWSER_SETTLE_MS,
  CONFIG_SCAN_AUTH_MAX_LOGIN_BODY_BYTES,
  CONFIG_SCAN_AUTH_MAX_COOKIE_AGE_SECONDS,
} from "@/lib/config/config-values";
import { getSettings } from "@/lib/config/runtime-config";
import { isIP } from "node:net";
import { safeFetch, validateScanTarget } from "@/lib/scanner/safe-fetch";
import { SCANNER_UA_AUTHENTICATED } from "@/lib/scanner/user-agent";
import { extractMetaCsrfToken, findLoginFormCandidates } from "./form-parser";
import {
  hostnameOf,
  looksStillSignedOut,
  readCappedBody,
  sameOrigin,
} from "./login";
import { ScanSession } from "./scan-session";
import type { BrowserCookie } from "./cookie-jar";
import type { EphemeralFormAuth } from "./types";
import type { EstablishSessionResult } from "./login";
import { CHALLENGE_TITLE_MARKERS } from "../bot-challenge";

/**
 * The SCAN_AUTH_BROWSER_* + MAX_LOGIN_BODY_BYTES registry settings this
 * module needs, bundled into one object so the call chain
 * (establishBrowserFormSession -> runLoginOverCdp -> navigateAndWaitForLoad
 * / readRenderedPage) threads a single parameter instead of six. Defaults
 * to the compiled constants so runLoginOverCdp stays directly callable from
 * tests (see tests/lib/scanner/auth/browser-login.test.ts) without needing
 * to resolve settings; the real entry point, establishBrowserFormSession,
 * resolves the live admin-configured values via getSettings() and passes
 * them down explicitly.
 */
export interface BrowserAuthTimings {
  navTimeoutMs: number;
  settleMs: number;
  maxWaitMs: number;
  sessionTimeoutSeconds: number;
  maxHtmlChars: number;
  maxLoginBodyBytes: number;
  maxCookieAgeSeconds: number;
}

const DEFAULT_TIMINGS: BrowserAuthTimings = {
  navTimeoutMs: CONFIG_SCAN_AUTH_BROWSER_NAV_TIMEOUT_MS,
  settleMs: CONFIG_SCAN_AUTH_BROWSER_SETTLE_MS,
  maxWaitMs: CONFIG_SCAN_AUTH_BROWSER_MAX_WAIT_MS,
  sessionTimeoutSeconds: CONFIG_SCAN_AUTH_BROWSER_SESSION_TIMEOUT_SECONDS,
  maxHtmlChars: CONFIG_SCAN_AUTH_BROWSER_MAX_HTML_CHARS,
  maxLoginBodyBytes: CONFIG_SCAN_AUTH_MAX_LOGIN_BODY_BYTES,
  maxCookieAgeSeconds: CONFIG_SCAN_AUTH_MAX_COOKIE_AGE_SECONDS,
};

async function resolveBrowserAuthTimings(): Promise<BrowserAuthTimings> {
  const settings = await getSettings([
    "SCAN_AUTH_BROWSER_NAV_TIMEOUT_MS",
    "SCAN_AUTH_BROWSER_SETTLE_MS",
    "SCAN_AUTH_BROWSER_MAX_WAIT_MS",
    "SCAN_AUTH_BROWSER_SESSION_TIMEOUT_SECONDS",
    "SCAN_AUTH_BROWSER_MAX_HTML_CHARS",
    "SCAN_AUTH_MAX_LOGIN_BODY_BYTES",
    "SCAN_AUTH_MAX_COOKIE_AGE_SECONDS",
  ] as const);
  // `??` fallback: a resolver that returns an incomplete/empty snapshot
  // (e.g. a lenient test double) must fall back to the same compiled
  // constants the resolver itself uses when the database and env are both
  // empty, not to `undefined` -- an unfallback'd undefined here turns into
  // NaN deadlines a few frames down (Date.now() + undefined), which makes
  // every wait loop below exit on its very first check.
  return {
    navTimeoutMs:
      settings.SCAN_AUTH_BROWSER_NAV_TIMEOUT_MS ??
      CONFIG_SCAN_AUTH_BROWSER_NAV_TIMEOUT_MS,
    settleMs:
      settings.SCAN_AUTH_BROWSER_SETTLE_MS ??
      CONFIG_SCAN_AUTH_BROWSER_SETTLE_MS,
    maxWaitMs:
      settings.SCAN_AUTH_BROWSER_MAX_WAIT_MS ??
      CONFIG_SCAN_AUTH_BROWSER_MAX_WAIT_MS,
    sessionTimeoutSeconds:
      settings.SCAN_AUTH_BROWSER_SESSION_TIMEOUT_SECONDS ??
      CONFIG_SCAN_AUTH_BROWSER_SESSION_TIMEOUT_SECONDS,
    maxHtmlChars:
      settings.SCAN_AUTH_BROWSER_MAX_HTML_CHARS ??
      CONFIG_SCAN_AUTH_BROWSER_MAX_HTML_CHARS,
    maxLoginBodyBytes:
      settings.SCAN_AUTH_MAX_LOGIN_BODY_BYTES ??
      CONFIG_SCAN_AUTH_MAX_LOGIN_BODY_BYTES,
    maxCookieAgeSeconds:
      settings.SCAN_AUTH_MAX_COOKIE_AGE_SECONDS ??
      CONFIG_SCAN_AUTH_MAX_COOKIE_AGE_SECONDS,
  };
}

function fail(reason: string): EstablishSessionResult {
  return { ok: false, reason };
}

const CHALLENGE_BODY_MARKERS = [
  /cf-chl/i,
  /cf_chl_opt/i,
  /challenge-platform/i,
  /enable javascript and cookies to continue/i,
  /cf-browser-verification/i,
];

// cf-turnstile is Cloudflare's own recommended class name for a site
// EMBEDDING Turnstile on its own form (this app does exactly that on
// signup -- see components/auth/signup-form.tsx) -- it is not, by itself,
// evidence the scanner is being challenged/blocked. Treated the same as
// g-recaptcha/hcaptcha below: only a blocking challenge when paired with a
// human-facing "verify you are human" style prompt, not on its own. Without
// this, any login page whose bundle merely references Turnstile (even
// unused, e.g. via a shared chunk with the signup form) false-positives as
// "blocked by Cloudflare".
const CAPTCHA_WIDGET_MARKERS = [
  /g-recaptcha/i,
  /grecaptcha/i,
  /hcaptcha/i,
  /cf-turnstile/i,
];
const CAPTCHA_PROMPT_MARKERS =
  /verify you are human|prove you are human|i'?m not a robot|complete the captcha/i;

const CLOUDFLARE_MESSAGE =
  "This site is protected by Cloudflare's bot challenge, which blocks automated login. We can't authenticate or scan behind it right now.";
const CAPTCHA_MESSAGE =
  "This site presented a CAPTCHA challenge that blocks automated login.";

/** First marker in the list that matches `text`, as its regex source -- for
 *  diagnostics only, doesn't change what counts as a match. */
function firstMatch(markers: readonly RegExp[], text: string): string | null {
  for (const re of markers) {
    if (re.test(text)) return re.source;
  }
  return null;
}

/**
 * Look for evidence the browser landed on a bot-mitigation challenge page
 * instead of the real site. Returns a user-facing reason, or null when
 * nothing suggests a challenge is in the way.
 *
 * The reason string names which specific signal fired (header, title regex,
 * body regex, or widget) -- this used to be one fixed message with no way
 * to tell which of five independent checks actually triggered it, which
 * made a real report of "this fired and I don't think it should have"
 * impossible to debug without reproducing it locally.
 */
export function detectChallenge(input: {
  title: string;
  html: string;
  status?: number;
  headers?: Record<string, string>;
}): string | null {
  const headerKeys = Object.keys(input.headers ?? {}).map((k) =>
    k.toLowerCase(),
  );
  if (headerKeys.includes("cf-mitigated")) {
    return `${CLOUDFLARE_MESSAGE} (signal: cf-mitigated response header)`;
  }

  const titleMatch = firstMatch(CHALLENGE_TITLE_MARKERS, input.title);
  if (titleMatch) {
    return `${CLOUDFLARE_MESSAGE} (signal: page title matched /${titleMatch}/)`;
  }

  const statusSuggestsChallenge = input.status === 403 || input.status === 503;
  const bodyMatch = firstMatch(CHALLENGE_BODY_MARKERS, input.html);
  if (statusSuggestsChallenge && bodyMatch) {
    return `${CLOUDFLARE_MESSAGE} (signal: HTTP ${input.status} + body matched /${bodyMatch}/)`;
  }
  // A challenge marker in the body is a strong enough signal on its own,
  // status code or not: the JS challenge page itself is always served with
  // this markup regardless of what status a proxy in front of it reports.
  if (bodyMatch) {
    return `${CLOUDFLARE_MESSAGE} (signal: body matched /${bodyMatch}/)`;
  }

  const widgetMatch = firstMatch(CAPTCHA_WIDGET_MARKERS, input.html);
  if (widgetMatch && CAPTCHA_PROMPT_MARKERS.test(input.html)) {
    return `${CAPTCHA_MESSAGE} (signal: widget /${widgetMatch}/ + human-verification prompt)`;
  }

  return null;
}

interface NetworkResponseInfo {
  url: string;
  status: number;
  headers: Record<string, string>;
}

/**
 * Navigate to `url` and wait for it to reach a stable loaded state: the
 * `load` event, then a quiet-network window so a client-rendered form
 * (fetched via XHR after `load`) gets a chance to appear too.
 *
 * Returns the responses observed (used for challenge detection against the
 * main document) and whether the page is considered settled.
 */
async function navigateAndWaitForLoad(
  cdp: CdpConnection,
  url: string,
  timings: BrowserAuthTimings = DEFAULT_TIMINGS,
): Promise<{
  settled: boolean;
  responses: NetworkResponseInfo[];
  /** The address the top frame's document came from, as the browser saw it. */
  documentIp: string | null;
}> {
  const responses: NetworkResponseInfo[] = [];
  // remoteIPAddress of each frame's document, by frame id. The browser does
  // its own DNS, so this is the only record of where the page really came from.
  const documentIps = new Map<string, string>();
  let loadFired = false;
  let lastActivity = Date.now();

  cdp.on("Page.loadEventFired", () => {
    loadFired = true;
  });
  cdp.on("Network.requestWillBeSent", () => {
    lastActivity = Date.now();
  });
  cdp.on("Network.responseReceived", (params) => {
    lastActivity = Date.now();
    const response = params.response as
      | {
          url?: string;
          status?: number;
          headers?: Record<string, string>;
          remoteIPAddress?: string;
        }
      | undefined;
    if (params.type === "Document" && typeof params.frameId === "string") {
      if (response?.remoteIPAddress) {
        documentIps.set(params.frameId, response.remoteIPAddress);
      } else {
        documentIps.delete(params.frameId);
      }
    }
    if (response?.url) {
      responses.push({
        url: response.url,
        status: response.status ?? 0,
        headers: response.headers ?? {},
      });
    }
  });

  const navigated = await cdp.send("Page.navigate", { url });
  const topFrameId =
    typeof navigated.frameId === "string" ? navigated.frameId : null;
  const documentIp = () =>
    topFrameId ? (documentIps.get(topFrameId) ?? null) : null;

  const deadline = Date.now() + timings.maxWaitMs;
  const navDeadline = Date.now() + timings.navTimeoutMs;

  // Wait for the load event, or give up once the nav timeout passes.
  while (!loadFired && Date.now() < navDeadline && Date.now() < deadline) {
    await sleep(100);
  }

  if (!loadFired) {
    return { settled: false, responses, documentIp: documentIp() };
  }

  // Settle: wait until the network has been quiet for the settle window,
  // capped by the overall deadline.
  while (Date.now() < deadline) {
    if (Date.now() - lastActivity >= timings.settleMs) {
      return { settled: true, responses, documentIp: documentIp() };
    }
    await sleep(100);
  }

  // Ran out of time waiting for the network to go quiet, but `load` did
  // fire, so there is a real page to inspect.
  return { settled: true, responses, documentIp: documentIp() };
}

/**
 * One spelling per address, so the browser's report and the proof compare
 * equal however each was written: IPv6 compressed and lowercased, and an
 * IPv4-mapped IPv6 address (::ffff:192.0.2.1) as the IPv4 it carries. Null for
 * anything that is not an address.
 */
export function canonicalIp(ip: string): string | null {
  const bare = ip
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  const version = isIP(bare);
  if (version === 4) return bare;
  if (version !== 6) return null;
  const host = new URL(`http://[${bare}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (!mapped) return host;
  const hi = parseInt(mapped[1], 16);
  const lo = parseInt(mapped[2], 16);
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readRenderedPage(
  cdp: CdpConnection,
  timings: BrowserAuthTimings = DEFAULT_TIMINGS,
): Promise<{ title: string; html: string } | null> {
  try {
    const result = await cdp.send("Runtime.evaluate", {
      expression: `JSON.stringify({
        title: document.title || "",
        html: document.documentElement ? document.documentElement.outerHTML.slice(0, ${timings.maxHtmlChars}) : "",
      })`,
      returnByValue: true,
    });
    const value = (result.result as { value?: unknown } | undefined)?.value;
    if (typeof value !== "string") return null;
    const parsed = JSON.parse(value) as { title: string; html: string };
    return parsed;
  } catch {
    return null;
  }
}

async function readBrowserCookies(
  cdp: CdpConnection,
  origin: string,
): Promise<BrowserCookie[]> {
  try {
    const result = await cdp.send("Network.getCookies", { urls: [origin] });
    const cookies = result.cookies as
      | Array<{
          name: string;
          value: string;
          domain: string;
          path?: string;
          secure?: boolean;
          expires?: number;
        }>
      | undefined;
    return cookies ?? [];
  } catch {
    return [];
  }
}

/**
 * Run the browser-driven login handshake and return a session seeded with
 * whatever the browser and the subsequent HTTP login POST produced, or a
 * specific, honest failure reason.
 *
 * Takes an already-open `CdpConnection` so the whole flow is testable
 * against a fake connection without touching a real WebSocket or
 * BrowserBase session — see tests/lib/scanner/auth/browser-login.test.ts.
 */
export async function runLoginOverCdp(
  cdp: CdpConnection,
  auth: EphemeralFormAuth,
  origin: string,
  /** The address that served the target proof; the page has to come from it. */
  provenIp: string,
  timings: BrowserAuthTimings = DEFAULT_TIMINGS,
): Promise<EstablishSessionResult> {
  const loginUrl = auth.loginUrl || `${origin}/login`;
  if (!sameOrigin(loginUrl, origin)) {
    return fail(`The login page must be on ${origin}.`);
  }

  const safety = await validateScanTarget(loginUrl);
  if (!safety.safe) {
    return fail(safety.reason || "The login page could not be safely reached.");
  }

  try {
    await cdp.send("Page.enable");
    await cdp.send("Network.enable");
  } catch {
    return fail("Could not prepare the browser session for navigation.");
  }

  const { settled, responses, documentIp } = await navigateAndWaitForLoad(
    cdp,
    loginUrl,
    timings,
  );
  // The browser resolved the name itself, so the proof's pin did not reach
  // it. Its own report of where the page came from has to match the proven
  // address before the page is read, let alone anything sent back to it. A
  // missing report is a refusal too.
  const expected = canonicalIp(provenIp);
  if (!expected || !documentIp || canonicalIp(documentIp) !== expected) {
    return fail(
      "The login page was served from a different address than the one that proved control.",
    );
  }
  if (!settled) {
    return fail(
      `The login page at ${loginUrl} did not finish loading within ${Math.round(
        timings.navTimeoutMs / 1000,
      )}s.`,
    );
  }

  const rendered = await readRenderedPage(cdp, timings);
  if (!rendered) {
    return fail("Could not read the rendered login page.");
  }

  const mainResponse =
    responses.find((r) => stripQuery(r.url) === stripQuery(loginUrl)) ??
    responses[0];
  const challenge = detectChallenge({
    title: rendered.title,
    html: rendered.html,
    status: mainResponse?.status,
    headers: mainResponse?.headers,
  });
  if (challenge) return fail(challenge);

  const candidates = findLoginFormCandidates(rendered.html, loginUrl, {
    configuredIdentifier: auth.usernameField,
    configuredSecret: auth.passwordField,
  });

  if (candidates.length === 0) {
    return fail(
      "No login form with a password field was found on the page, even after it fully loaded and any client-side content rendered.",
    );
  }

  const distinct = dedupeCandidates(candidates);
  if (distinct.length > 1) {
    const actions = distinct.map((c) => c.action).join(", ");
    return fail(
      `Found ${distinct.length} candidate login forms on the page and could not tell which one to use (actions: ${actions}). Set the login URL and field names to disambiguate.`,
    );
  }

  const form = distinct[0];
  if (!sameOrigin(form.action, origin)) {
    return fail(
      "The login form submits to a different host, which this scanner will not do.",
    );
  }

  const session = new ScanSession({
    origin,
    authType: "form",
    loginPath: pathnameOf(loginUrl),
    maxCookieAgeSeconds: timings.maxCookieAgeSeconds,
  });

  const browserCookies = await readBrowserCookies(cdp, origin);
  const seededNames = session.jar.seedFromBrowser(
    hostnameOf(origin),
    browserCookies,
  );
  if (seededNames.length > 0) session.adoptSessionCookies(seededNames);

  const body = new URLSearchParams();
  for (const [name, value] of Object.entries(form.hiddenFields)) {
    body.set(name, value);
  }
  body.set(form.identifierField, auth.username);
  body.set(form.secretField, auth.password);

  const headers: Record<string, string> = {
    "User-Agent": SCANNER_UA_AUTHENTICATED,
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "text/html,application/xhtml+xml",
    Referer: loginUrl,
    Origin: origin,
  };
  const metaCsrf = extractMetaCsrfToken(rendered.html);
  if (metaCsrf) headers["X-CSRF-Token"] = metaCsrf;
  const xsrfCookie = session.jar.valueOf("XSRF-TOKEN");
  if (xsrfCookie) headers["X-XSRF-TOKEN"] = safeDecode(xsrfCookie);

  const cookiesBefore = session.jar.headerFor(`${origin}/`) ?? "";

  let loginResponse: Response;
  try {
    loginResponse = await safeFetch(
      form.action,
      {
        method: form.method,
        headers,
        body: form.method === "POST" ? body.toString() : undefined,
        signal: AbortSignal.timeout(timings.navTimeoutMs),
      },
      [hostnameOf(origin)],
      session,
    );
  } catch {
    return fail("The login request could not be completed.");
  }

  if (loginResponse.status >= 400) {
    return fail(
      `The target rejected the login request with ${loginResponse.status}.`,
    );
  }

  const loginBody = await readCappedBody(
    loginResponse,
    timings.maxLoginBodyBytes,
    timings.navTimeoutMs,
  );

  const cookiesAfter = session.jar.headerFor(`${origin}/`) ?? "";
  if (cookiesAfter === cookiesBefore) {
    return fail(
      "The login did not set or change any cookie, so no session was created. Check the credentials and the field names.",
    );
  }
  session.adoptSessionCookies(session.jar.names());

  if (looksStillSignedOut(loginBody)) {
    return fail(
      "The target still showed a login form after the credentials were submitted, so the login was rejected.",
    );
  }

  return { ok: true, session };
}

/**
 * Open a BrowserBase session, run the login handshake, and always tear the
 * browser session down afterward, success or failure.
 *
 * A real BrowserBase session costs real money and the account has a hard
 * concurrency ceiling of its own, so this path is gated and metered exactly
 * like every other one that opens a browser (POST /api/v3/browser/sessions
 * and lib/scanner/page-screenshot.ts): the caller's live-browser minutes are
 * checked first, one slot is taken from the global queue (paid plans ahead
 * of free), and the seconds actually spent are billed back to `userId`. It
 * used to open a session on all three counts unmetered, which was both a
 * billing hole and a way for one account to exhaust the whole deployment's
 * BrowserBase concurrency with repeated form logins.
 *
 * The slot is released in `finally`, on every path, and the meter is charged
 * only when a session genuinely came up (`sessionId` set), so a create that
 * threw is never billed and a retry pays for its own second session rather
 * than double-charging for the first.
 */
export async function establishBrowserFormSession(
  auth: EphemeralFormAuth,
  origin: string,
  userId: number,
  /** The address that served the target proof (see runLoginOverCdp). */
  provenIp: string,
): Promise<EstablishSessionResult> {
  // Plan/meter gate before anything is reserved or opened. Same check, same
  // message, as a live viewer session's.
  try {
    const quota = await checkBrowserbaseQuota(userId);
    if (!quota.allowed) {
      return fail(
        quota.message ??
          "Your live-browser allowance is used up, so a form login cannot open a browser right now.",
      );
    }
  } catch {
    return fail("Could not check your live-browser allowance for this login.");
  }

  // Paid plans jump the concurrency queue ahead of free, the same rule the
  // interactive session route and the screenshot capture both apply.
  let priority = false;
  try {
    priority = (await getUserPlan(userId)) !== "free";
  } catch {
    /* default to non-priority */
  }

  let acquired = false;
  try {
    acquired = (await acquireConcurrencySlot(priority)).acquired;
  } catch {
    acquired = false;
  }
  if (!acquired) {
    return fail(
      "Live-browser capacity is full right now, so the login page could not be rendered. Try again in a moment.",
    );
  }

  const startedAt = Date.now();
  let sessionId: string | null = null;
  try {
    const timings = await resolveBrowserAuthTimings();
    const bbSession = await createBrowserSession({
      timeoutSeconds: timings.sessionTimeoutSeconds,
      keepAlive: false,
    });
    sessionId = bbSession.id;
    const connectUrl = bbSession.connectUrl;
    if (!connectUrl) {
      return fail("Could not open a browser session to attempt the login.");
    }

    const cdp = await openCdpPageSession(connectUrl, timings.navTimeoutMs);
    if (!cdp) {
      return fail(
        "Browser-driven login is not available on this deployment right now.",
      );
    }
    try {
      return await runLoginOverCdp(cdp, auth, origin, provenIp, timings);
    } finally {
      cdp.close();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return fail(
      `Could not start a browser session to attempt the login: ${message}`,
    );
  } finally {
    if (sessionId) {
      await endBrowserSession(sessionId);
      // Charge only for a session that actually existed on BrowserBase's
      // side. Fire-and-forget: a usage-write hiccup never fails the scan.
      const elapsedSeconds = Math.max(
        1,
        Math.round((Date.now() - startedAt) / 1000),
      );
      // Logged for the same reason the interactive route logs it: a failing
      // usage write leaves this time unmetered with nothing to say so.
      recordBrowserbaseSeconds(userId, elapsedSeconds).catch((err) =>
        logError("browserbase", "could not record login-browser usage", err, {
          userId,
          sessionId,
          elapsedSeconds,
        }),
      );
    }
    // Always release the slot taken above, on every path.
    releaseConcurrencySlot().catch(() => {});
  }
}

function dedupeCandidates<
  T extends { action: string; secretField: string; identifierField: string },
>(candidates: T[]): T[] {
  const seen = new Set<string>();
  const distinct: T[] = [];
  for (const candidate of candidates) {
    const key = `${candidate.action}::${candidate.identifierField}::${candidate.secretField}`;
    if (seen.has(key)) continue;
    seen.add(key);
    distinct.push(candidate);
  }
  return distinct;
}

function stripQuery(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function pathnameOf(url: string): string | null {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
