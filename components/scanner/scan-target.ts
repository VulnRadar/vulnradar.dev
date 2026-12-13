import type { Category } from "@/lib/scanner/types";
import {
  ACTIVE_PROBE_IDS,
  activeProbeScanner,
  type ActiveProbeId,
} from "@/lib/scanner/active-probe-catalog";

export interface CheckFamily {
  id: Category;
  label: string;
  shortLabel: string;
  /** Small subheading the popover groups this row under. Consecutive
   *  entries sharing a group render one heading, not one per row. */
  group: string;
  /** Categories that are auto-disabled when URL is plain HTTP */
  requiresTls?: boolean;
}

export const CHECK_FAMILIES: readonly CheckFamily[] = [
  {
    id: "headers",
    label: "Security headers",
    shortLabel: "Headers",
    group: "Transport",
  },
  {
    id: "ssl",
    label: "SSL certificate",
    shortLabel: "SSL",
    group: "Transport",
    requiresTls: true,
  },
  {
    id: "tls",
    label: "TLS details",
    shortLabel: "TLS",
    group: "Transport",
    requiresTls: true,
  },
  {
    id: "cookies",
    label: "Cookie security",
    shortLabel: "Cookies",
    group: "Transport",
  },
  {
    id: "content",
    label: "Content analysis",
    shortLabel: "Content",
    group: "Content & config",
  },
  {
    id: "information-disclosure",
    label: "Info disclosure",
    shortLabel: "Info",
    group: "Content & config",
  },
  {
    id: "configuration",
    label: "Configuration",
    shortLabel: "Config",
    group: "Content & config",
  },
  { id: "dns", label: "DNS records", shortLabel: "DNS", group: "Network" },
  {
    id: "email",
    label: "Email security",
    shortLabel: "Email",
    group: "Network",
  },
  { id: "api", label: "API surface", shortLabel: "API", group: "Network" },
  {
    id: "code",
    label: "Code (SAST)",
    shortLabel: "Code",
    group: "Code & supply chain",
  },
  {
    id: "secrets-extended",
    label: "Secrets",
    shortLabel: "Secrets",
    group: "Code & supply chain",
  },
  {
    id: "vibe-code",
    label: "AI code patterns",
    shortLabel: "AI code",
    group: "Code & supply chain",
  },
  {
    id: "client-side",
    label: "Client-side JS security",
    shortLabel: "Client-side",
    group: "Code & supply chain",
  },
  {
    id: "supply-chain",
    label: "Supply chain artifacts",
    shortLabel: "Supply chain",
    group: "Code & supply chain",
  },
  {
    id: "host-validation",
    label: "Host validation checks",
    shortLabel: "Host validation",
    group: "Code & supply chain",
  },
  {
    id: "reputation",
    label: "Threat reputation",
    shortLabel: "Reputation",
    group: "Network",
  },
];

const DOMAIN_REGEX =
  /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*(\.[a-zA-Z]{2,})?(:\d+)?(\/.*)?$/;

const IPV4_REGEX =
  /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d)(?::\d+)?(?:\/.*)?$/;

/** Drops any scheme, web or not. For judging what the person typed. */
export function stripScheme(input: string): string {
  return input
    .trim()
    .replace(/^(?:https?|wss?|ftps?|sftp):\/\//i, "")
    .replace(/\/+$/, "");
}

/**
 * The target as it is sent. Only a scheme the scanner does not speak is
 * dropped: an explicit http:// or https:// is the person saying which one they
 * mean, and stripping it scanned every plain-HTTP target as https while the
 * form's own note claimed the TLS checks had been skipped.
 */
export function normalizeTarget(input: string): string {
  return input
    .trim()
    .replace(/^(?:wss?|ftps?|sftp):\/\//i, "")
    .replace(/\/+$/, "");
}

/** The URL the crawl discovery call starts from: the scheme the person chose,
 *  https when they typed none. Prefixing blindly gave `https://http://host`. */
export function discoverUrl(target: string): string {
  return /^https?:\/\//i.test(target) ? target : `https://${target}`;
}

export function looksLikeDomain(input: string): boolean {
  if (!input) return false;
  const cleaned = stripScheme(input);
  if (!cleaned) return false;
  if (!cleaned.includes(".")) return false;
  return DOMAIN_REGEX.test(cleaned);
}

export function looksLikeIp(input: string): boolean {
  if (!input) return false;
  const cleaned = stripScheme(input);
  return IPV4_REGEX.test(cleaned);
}

/**
 * Inspect the URL and decide which check families are auto-disabled.
 *
 *   http://example.com     -> no TLS, no SSL
 *   example.com (no scheme) -> assume https -> all on
 *   raw IPv4                -> no HTTP checks (DNS/email only)
 */
export function autoDisableFamilies(rawUrl: string): Set<Category> {
  const disabled = new Set<Category>();
  if (/^http:\/\//i.test(rawUrl.trim())) {
    disabled.add("ssl");
    disabled.add("tls");
  }
  if (looksLikeIp(rawUrl)) {
    // Raw IPs: web checks (headers, ssl, tls, cookies, content, info,
    // configuration, code, secrets, api) all need a hostname + HTTP
    // context. Leave dns + email as best-effort.
    disabled.add("headers");
    disabled.add("ssl");
    disabled.add("tls");
    disabled.add("cookies");
    disabled.add("content");
    disabled.add("information-disclosure");
    disabled.add("configuration");
    disabled.add("code");
    disabled.add("secrets-extended");
    disabled.add("api");
  }
  return disabled;
}

export function isProbeOnlyTarget(rawUrl: string): boolean {
  return looksLikeIp(rawUrl);
}

/**
 * What a submit sends for the target and the check selection: the target with
 * its web scheme kept, and the `scanners` list (omitted when everything
 * default is on and no active probe was picked, because omitting it is how the
 * server knows to run every default category).
 */
export function buildScanSelection(input: {
  rawUrl: string;
  enabledFamilies: ReadonlySet<Category>;
  selectedActiveProbes: ReadonlySet<ActiveProbeId>;
}): { url: string; scanners: string[] | undefined } {
  const autoDisabled = autoDisableFamilies(input.rawUrl);
  const familyList = CHECK_FAMILIES.map((f) => f.id).filter(
    (id) => input.enabledFamilies.has(id) && !autoDisabled.has(id),
  );
  // Each selected active probe rides in `scanners` as its own
  // `active-probes:<id>` selector, so the engine runs exactly the probes
  // picked (see lib/scanner/active-probe-catalog.ts). These are opt-in and
  // never implied by an omitted filter.
  const activeProbeSelectors = ACTIVE_PROBE_IDS.filter((id) =>
    input.selectedActiveProbes.has(id),
  ).map(activeProbeScanner);
  // Omitting `scanners` means "run every default category" server-side (see
  // async-checks.ts's buildBranches), which never includes any active
  // probe. So the filter can only be omitted when every family is enabled
  // AND no active probe is selected -- any active-probe pick needs an
  // explicit list to tell the server to run it.
  const scanners =
    activeProbeSelectors.length === 0 &&
    familyList.length === CHECK_FAMILIES.length
      ? undefined
      : [...familyList, ...activeProbeSelectors];
  return { url: normalizeTarget(input.rawUrl), scanners };
}
