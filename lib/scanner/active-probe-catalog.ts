/**
 * The opt-in active probes, modeled as an independent selection group
 * (id / label / description) the same way service probes are, rather than as
 * new `Category` taxonomy values. Every probe still emits findings under
 * the single `active-probes` category and stays behind the same opt-in +
 * verified-domain-ownership gate -- this module only splits the SELECTION so
 * a caller can ask for one probe without triggering the others.
 *
 * Pure data + string helpers, no server imports, so both the scan form
 * (client) and the scan engine / API routes (server) share one source of
 * truth for the probe ids, their descriptions, and how a selection is encoded
 * inside the `scanners` array.
 *
 * Wire format: each selected probe rides in the existing `scanners` array as
 * `active-probes:<id>` (e.g. "active-probes:xss"). The bare, un-suffixed
 * `active-probes` is retained as a LEGACY umbrella meaning the original nine, so
 * that scans, bookmarked URLs, and API clients created before this split, which
 * only ever sent `active-probes`, keep running what they agreed to.
 */

/** The category id every active-probe finding is filed under, and the legacy
 *  umbrella selector that means the original nine. */
export const ACTIVE_PROBES_CATEGORY = "active-probes";

export type ActiveProbeId =
  | "xss"
  | "sqli"
  | "ssti"
  | "command-injection"
  | "open-redirect"
  | "graphql"
  | "cors"
  | "http-methods"
  | "x-forwarded-host"
  | "path-traversal"
  | "sqli-boolean"
  | "sqli-time"
  | "crlf-injection"
  | "xss-parameter"
  | "json-body"
  | "api-methods"
  | "graphql-depth";

export interface ActiveProbeOption {
  id: ActiveProbeId;
  /** Short name for the toggle row. */
  label: string;
  /** One line, factual, describing what the probe sends and what it flags. */
  description: string;
}

/**
 * The ceiling on what active probing here can prove, stated plainly, for the
 * surfaces that render the probe list (the scan-options panel and
 * app/checks/category/active-probes).
 *
 * Every probe below decides from the responses to its own requests. There is
 * no out-of-band interaction server in this codebase, so blind SSRF, blind XXE,
 * out-of-band command injection and stored XSS are not merely unimplemented,
 * they are undetectable by construction. Someone who reads "active probing" as ZAP-equivalent coverage will otherwise conclude
 * the scanner missed something it never looked for. Saying so is the honest
 * position for a scanner whose pitch is determinism, and it is cheaper and
 * more useful than operating an OAST server. ref: AUDIT-014#comp-11
 */
export const ACTIVE_PROBE_LIMITS_NOTE =
  "These probes confirm only what the responses themselves prove. They do not attempt out-of-band detection, so a blind flaw whose only evidence arrives on a separate channel is out of scope.";

/** Rendered in the scan-options panel, in run order. Descriptions say what
 *  each probe actually submits to the target and what it looks for. */
export const ACTIVE_PROBE_OPTIONS: readonly ActiveProbeOption[] = [
  {
    id: "xss",
    label: "Reflected XSS canary",
    description:
      "Submits a unique canary through discovered form fields and flags any that reflect it unescaped into the HTML.",
  },
  {
    id: "sqli",
    label: "Error-based SQL injection",
    description:
      "Submits an unescaped quote through form fields and flags database error messages that surface in the response.",
  },
  {
    id: "ssti",
    label: "Template injection (SSTI)",
    description:
      "Submits a tagged arithmetic expression in common template syntax and flags responses that return the computed result.",
  },
  {
    id: "command-injection",
    label: "OS command injection",
    description:
      "Submits a shell metacharacter plus a tagged expression and flags responses that return the shell-computed result.",
  },
  {
    id: "open-redirect",
    label: "Confirmed open redirect",
    description:
      "Sets a page's own redirect parameter to an external canary URL and flags a 3xx that forwards to it.",
  },
  {
    id: "graphql",
    label: "GraphQL introspection",
    description:
      "Sends an introspection query to common GraphQL endpoints and flags any that return the full schema.",
  },
  {
    id: "cors",
    label: "Active CORS reflection",
    description:
      "Sends a spoofed Origin header and flags an endpoint that reflects it into Access-Control-Allow-Origin, worse still with credentials.",
  },
  {
    id: "http-methods",
    label: "Dangerous HTTP methods",
    description:
      "Sends OPTIONS and TRACE requests and flags risky HTTP methods the server still accepts.",
  },
  {
    id: "x-forwarded-host",
    label: "X-Forwarded-Host injection",
    description:
      "Sends a spoofed X-Forwarded-Host header and flags responses that reflect it into links or redirects.",
  },
  {
    id: "path-traversal",
    label: "Path traversal",
    description:
      "Asks parameters that name a file for a known system file and flags one only when that file's contents come back.",
  },
  {
    id: "sqli-boolean",
    label: "Blind SQL injection",
    description:
      "Adds a true and then a false comparison to page parameters, twice each, and flags one whose page changes only when the comparison is false.",
  },
  {
    id: "sqli-time",
    label: "Blind SQL injection by timing",
    description:
      "Asks the database to pause for up to two seconds through page parameters and flags one whose waiting time follows, five times in a row.",
  },
  {
    id: "crlf-injection",
    label: "Header injection (CRLF)",
    description:
      "Adds a line break and a test header to page parameters and flags one whose test header comes back as a real response header.",
  },
  {
    id: "xss-parameter",
    label: "XSS in page parameters",
    description:
      "Puts a random word in page parameters and, wherever it is printed, checks whether a value can break out of that spot and become part of the page.",
  },
  {
    id: "json-body",
    label: "Injection in JSON requests",
    description:
      "Finds the JSON requests the site's own scripts send and puts test text in their fields: up to 5 messages to each, 10 requests a page. Flags database errors and text that comes back computed.",
  },
];

/**
 * The API quality report's two active items (lib/scanner/api-quality). They
 * write no finding, only answers for the report, so they are not rows in the
 * scan form's probe list: a scan names them as active-probes:<id>, and the
 * server proof (lib/domains/target-proof.ts) holds them like every probe
 * above.
 */
export const API_QUALITY_PROBE_OPTIONS: readonly ActiveProbeOption[] = [
  {
    id: "api-methods",
    label: "API methods",
    description:
      "On an API, sends one OPTIONS request with a made-up Origin and one TRACE request, and reports the Allow header and whether TRACE echoes the request back.",
  },
  {
    id: "graphql-depth",
    label: "GraphQL query depth",
    description:
      "On a GraphQL API, sends one query nested 12 levels deep with made-up field names, and reports whether the server refuses it for its depth or cost.",
  },
];

/** What the bare `active-probes` selector has always meant. Frozen: a probe
 *  added later must not start on a schedule or a script that never named it. */
export const LEGACY_UMBRELLA_PROBE_IDS: readonly ActiveProbeId[] = [
  "xss",
  "sqli",
  "ssti",
  "command-injection",
  "open-redirect",
  "graphql",
  "cors",
  "http-methods",
  "x-forwarded-host",
];

export const ACTIVE_PROBE_IDS: readonly ActiveProbeId[] = [
  ...ACTIVE_PROBE_OPTIONS,
  ...API_QUALITY_PROBE_OPTIONS,
].map((o) => o.id);

const ACTIVE_PROBE_ID_SET: ReadonlySet<string> = new Set(ACTIVE_PROBE_IDS);

/** The token this probe rides in the `scanners` array as, e.g.
 *  "active-probes:xss". */
export function activeProbeScanner(id: ActiveProbeId): string {
  return `${ACTIVE_PROBES_CATEGORY}:${id}`;
}

/** True for either the legacy umbrella `active-probes` or any per-probe
 *  `active-probes:<id>` selector. Used by the domain-ownership gate so a
 *  request naming any active probe is held to the same verified-domain rule. */
export function isActiveProbeSelector(scanner: string): boolean {
  if (scanner === ACTIVE_PROBES_CATEGORY) return true;
  if (!scanner.startsWith(`${ACTIVE_PROBES_CATEGORY}:`)) return false;
  return ACTIVE_PROBE_ID_SET.has(
    scanner.slice(ACTIVE_PROBES_CATEGORY.length + 1),
  );
}

/** True when a `scanners` array requests active probing in any form: the
 *  legacy umbrella, or one or more per-probe selectors. */
export function requestsActiveProbing(
  scanners: readonly string[] | null | undefined,
): boolean {
  return !!scanners?.some(isActiveProbeSelector);
}

/**
 * Which of the probes a `scanners` array asks for, in canonical run
 * order. The legacy bare `active-probes` selector (old persisted scans, old
 * bookmarked URLs, older API/extension clients) expands to those nine; a
 * caller that lists explicit `active-probes:<id>` selectors gets exactly
 * those. Returns an empty array when nothing active was requested.
 */
export function resolveSelectedActiveProbes(
  scanners: readonly string[] | null | undefined,
): ActiveProbeId[] {
  if (!scanners || scanners.length === 0) return [];
  // The bare token keeps the nine it was consented with: a probe added later
  // runs only when it is named.
  const umbrella = scanners.includes(ACTIVE_PROBES_CATEGORY);
  const selected = new Set(scanners);
  return ACTIVE_PROBE_IDS.filter(
    (id) =>
      (umbrella && LEGACY_UMBRELLA_PROBE_IDS.includes(id)) ||
      selected.has(activeProbeScanner(id)),
  );
}

/**
 * The probes the active-probes branch runs for a `scanners` array: what it
 * names, less the API quality report's two, which answer that pass instead.
 * The branch and the progress list both plan from this, so naming only those
 * two plans no step that runs nothing.
 */
export function branchProbeIds(
  scanners: readonly string[] | null | undefined,
): ActiveProbeId[] {
  return resolveSelectedActiveProbes(scanners).filter(
    (id) => !API_QUALITY_PROBE_OPTIONS.some((o) => o.id === id),
  );
}

/** Parse a comma-separated `active_probes=` URL param into valid ids. */
export function parseActiveProbeIds(
  raw: string | null | undefined,
): ActiveProbeId[] {
  if (!raw) return [];
  const present = new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  return ACTIVE_PROBE_IDS.filter((id) => present.has(id));
}

/** Serialize selected ids back to a `active_probes=` URL param value, in
 *  canonical order, or null when none are selected. */
export function serializeActiveProbeIds(
  ids: Iterable<ActiveProbeId>,
): string | null {
  const set = new Set(ids);
  const ordered = ACTIVE_PROBE_IDS.filter((id) => set.has(id));
  return ordered.length > 0 ? ordered.join(",") : null;
}
