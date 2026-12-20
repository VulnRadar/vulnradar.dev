/**
 * What a scan runs, and which findings mean nothing, for each kind of target
 * (lib/scanner/target-type.ts).
 *
 * A JSON API is never rendered by a browser, so a missing Content-Security-
 * Policy, framing header or Permissions-Policy on it is not a weakness; it was
 * graded as one. An API profile skips the categories that read HTML and
 * scripts and marks the browser-only checks not applicable. Those findings
 * are moved into result_meta.notApplicable with the reason, never deleted:
 * the list stays visible, and a person who knows better can change the type
 * and have them count again without a new scan.
 *
 * Only a high-confidence classification, or a type the person chose, changes
 * anything. A medium or low one runs the full website profile.
 *
 * The table is keyed by check id, the way finding-tier.ts is.
 * tests/lib/scanner/scan-profile.test.ts fails on an id no scan can emit and
 * on an id that is both marked not applicable and in a keep list.
 */

import { confidenceLabel, type ConfidenceLabel } from "./confidence";
import { extractCheckId } from "./check-id";
import { CLASS_BASE } from "./evidence-class";
import {
  ALL_CATEGORIES,
  type Category,
  type NotApplicableFinding,
  type ScanTarget,
  type TargetClassification,
  type TargetType,
  type Vulnerability,
} from "./types";

export interface ScanProfile {
  /** Categories this profile does not run. */
  skipCategories: readonly Category[];
  /** Check ids whose findings are moved out of the score, with the reason. */
  notApplicableIds: ReadonlyMap<string, string>;
  /** What the result says about how it was graded, when it ran less. */
  note?: string;
}

const NOT_A_PAGE = "so a browser never renders it as a page";

type Group = readonly [reason: string, ids: readonly string[]];

/**
 * The checks that only describe a page a browser renders, grouped by why.
 * The reason is completed with what the response was ("This response is
 * JSON, so a browser never renders it as a page: ...").
 */
export const BROWSER_ONLY_GROUPS: readonly Group[] = [
  [
    "a Content-Security-Policy only governs a page a browser renders.",
    [
      "async-csp-nonce-is-reused-across-responses",
      "csp-allows-http-sources",
      "csp-base-uri-missing",
      "csp-data-uri-allowed",
      "csp-form-action-missing",
      "csp-frame-ancestors-missing",
      "csp-frame-src-missing",
      "csp-framework-required",
      "csp-incompatible-directives",
      "csp-missing",
      "csp-no-default-src",
      "csp-no-upgrade-insecure",
      "csp-object-src-missing",
      "csp-object-src-unsafe",
      "csp-report-only",
      "csp-report-uri-deprecated",
      "csp-script-src-self-only",
      "csp-too-long",
      "csp-unsafe-eval-detected",
      "csp-unsafe-hashes",
      "csp-unsafe-inline-script",
      "csp-wildcard-source",
      "csp-script-src-open-registration-host",
      "csp-script-src-jsonp-or-angularjs-host",
      "csp-self-script-src-with-same-origin-jsonp",
      "csp-nonce-policy-without-base-uri",
      "csp-form-action-missing-on-password-form",
      "csp-strict-dynamic-without-nonce-or-hash",
      "csp-directive-repeated-second-ignored",
      "csp-keyword-written-without-quotes",
      "csp-unrecognized-directive-name",
      "csp-report-only-directive-ignored",
      "csp-report-only-in-meta-tag",
      "csp-trusted-types-allow-duplicates",
      "csp-script-src-elem-weaker-than-script-src",
      "csp-script-src-attr-unsafe-inline",
      "csp-report-uri-over-http",
      "csp-meta-policy-after-script",
      "page-csp-frame-ancestors-wildcard",
      "page-csp-http-source-on-https-page",
      "page-csp-nonce-low-entropy",
      "page-csp-object-src-unrestricted",
      "page-csp-script-src-bypass-host",
      "page-csp-unsafe-eval-effective",
      "page-csp-unsafe-inline-effective",
      "page-csp-wildcard-host-source",
      "page-meta-csp-directive-ignored",
      "reporting-api-endpoints-missing",
      "reporting-endpoints-insecure-url",
    ],
  ],
  [
    "only a rendered page can be framed.",
    [
      "clickjack-missing",
      "page-clickjacking-xfo-csp-contradiction",
      "page-meta-x-frame-options-ignored",
      "x-frame-options-allowall",
      "x-frame-options-invalid",
    ],
  ],
  [
    "Permissions-Policy limits browser features a page could use.",
    [
      "feature-policy-deprecated",
      "permissions-policy-accelerometer-blocked",
      "permissions-policy-ambient-light-sensor-blocked",
      "permissions-policy-attribution-reporting-blocked",
      "permissions-policy-bluetooth-blocked",
      "permissions-policy-browsing-topics-blocked",
      "permissions-policy-camera-blocked",
      "permissions-policy-clipboard-read-blocked",
      "permissions-policy-clipboard-write-blocked",
      "permissions-policy-display-capture-blocked",
      "permissions-policy-fullscreen-blocked",
      "permissions-policy-geolocation-blocked",
      "permissions-policy-gyroscope-blocked",
      "permissions-policy-interest-cohort-blocked",
      "permissions-policy-magnetometer-blocked",
      "permissions-policy-microphone-blocked",
      "permissions-policy-midi-blocked",
      "permissions-policy-missing",
      "permissions-policy-otp-credentials-blocked",
      "permissions-policy-payment-blocked",
      "permissions-policy-picture-in-picture-blocked",
      "permissions-policy-publickey-credentials-get-blocked",
      "permissions-policy-screen-wake-lock-blocked",
      "permissions-policy-serial-blocked",
      "permissions-policy-storage-access-blocked",
      "permissions-policy-unload-blocked",
      "permissions-policy-usb-blocked",
      "permissions-policy-window-management-blocked",
    ],
  ],
  [
    "Referrer-Policy decides what a page's links and requests send.",
    [
      "meta-referrer-unsafe",
      "referrer-policy-no-referrer-strict-origin-when-cross-origin",
      "referrer-policy-no-valid-token",
      "referrer-policy-unsafe",
      "referrer-policy-unsafe-in-token-list",
    ],
  ],
  [
    "cross-origin isolation applies to documents, not to an API answer.",
    [
      "coep-credentialless",
      "coep-invalid-value",
      "coep-missing",
      "coop-coep-cannot-isolate",
      "coop-invalid-value",
      "coop-missing",
      "coop-report-only-without-enforcing",
      "coop-unsafe-none",
      "cross-origin-resource-policy-report-only-missing",
      "origin-agent-cluster-invalid-value",
      "origin-agent-cluster-opted-out",
      "shared-array-buffer-not-isolated",
    ],
  ],
  [
    "Subresource Integrity covers scripts and styles a page loads.",
    [
      "page-script-missing-sri",
      "page-stylesheet-missing-sri",
      "supply-chain-sri-missing-crossorigin",
      "supply-chain-modulepreload-third-party-no-integrity",
      "supply-chain-sri-integrity-unparseable",
      "supply-chain-sri-weak-hash-algorithm",
    ],
  ],
  [
    "mixed content is a page loading a resource over HTTP.",
    [
      "mixed-protocol-content",
      "page-mixed-content-active",
      "page-mixed-content-passive",
      "ssl-link-header-http-subresource",
      "ssl-mixed-content-non-src-attribute",
    ],
  ],
  [
    "markup in an API answer is data, not a page with forms and frames.",
    [
      "autocomplete-sensitive",
      "autocomplete-username",
      "charset-meta-missing",
      "doctype-missing",
      "form-action-javascript-scheme",
      "form-action-mailto-scheme",
      "form-action-tel-scheme",
      "form-autocomplete-off",
      "form-formnovalidate-bypass",
      "form-method-get-sensitive",
      "form-target-blank",
      "iframe-allow-scripts-allow-same-origin",
      "iframe-sandbox-missing",
      "iframe-srcdoc-no-sandbox",
      "iframe-third-party-without-sandbox",
      "insecure-iframes",
      "open-form-action",
      "page-anchor-target-blank-no-noopener",
      "page-cross-origin-iframe-sensitive-path",
      "page-form-cross-origin-action",
      "page-form-password-cross-origin",
      "page-third-party-iframe-no-sandbox",
      "srcdoc-iframe",
    ],
  ],
];

/** Categories every profile runs, whatever the target is. */
export const ALWAYS_RUN_CATEGORIES: readonly Category[] = [
  "api",
  "cookies",
  "dns",
  "email",
  "information-disclosure",
  "tls",
];

/** Header checks that hold for any HTTP answer, so an API keeps them. */
export const ALWAYS_RUN_IDS: readonly string[] = [
  "access-control-allow-headers-wildcard",
  "access-control-allow-private-network-wildcard",
  "access-control-expose",
  "access-control-expose-broad",
  "access-control-max-age-long",
  "cors-credentials-wildcard",
  "cors-methods-too-permissive",
  "cors-null-origin-allowed",
  "cors-origin-reflection",
  "cors-wildcard",
  "hsts-missing",
  "hsts-no-preload",
  "nosniff-incorrect",
  "strict-transport-security-include-subdomains",
  "xcto-missing",
];

/** The categories that read a page's HTML and scripts. */
const PAGE_CATEGORIES: readonly Category[] = [
  "client-side",
  "supply-chain",
  "vibe-code",
];

const MAIL_DNS_RUNS: readonly Category[] = [
  "dns",
  "email",
  "reputation",
  "ssl",
  "tls",
];

function browserOnlyIds(answer: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const [why, ids] of BROWSER_ONLY_GROUPS) {
    for (const id of ids)
      map.set(id, `This response is ${answer}, ${NOT_A_PAGE}: ${why}`);
  }
  return map;
}

export const FULL_PROFILE: ScanProfile = {
  skipCategories: [],
  notApplicableIds: new Map(),
};

const PROFILES: Readonly<Partial<Record<TargetType, ScanProfile>>> = {
  "rest-api": {
    skipCategories: PAGE_CATEGORIES,
    notApplicableIds: browserOnlyIds("JSON"),
  },
  graphql: {
    skipCategories: PAGE_CATEGORIES,
    notApplicableIds: browserOnlyIds("JSON"),
  },
  "openapi-api": {
    skipCategories: PAGE_CATEGORIES,
    notApplicableIds: browserOnlyIds("JSON"),
  },
  "grpc-web": {
    skipCategories: PAGE_CATEGORIES,
    notApplicableIds: browserOnlyIds("gRPC-web"),
  },
  "mail-only": {
    skipCategories: ALL_CATEGORIES.filter((c) => !MAIL_DNS_RUNS.includes(c)),
    notApplicableIds: new Map(),
    note: "Nothing serves a website here, so this was graded on mail and DNS only.",
  },
  "dns-only": {
    skipCategories: ALL_CATEGORIES.filter((c) => !MAIL_DNS_RUNS.includes(c)),
    notApplicableIds: new Map(),
    note: "Nothing serves a website or receives mail here, so this was graded on DNS only.",
  },
  "redirect-only": {
    skipCategories: ["content", "code", "secrets-extended", ...PAGE_CATEGORIES],
    notApplicableIds: new Map(),
    note: "The address only redirects to another site, so the transport checks ran on the first answer and the content checks had no page to run on.",
  },
};

/** Whether a classification is one the scan acts on. */
function profileApplies(label: ConfidenceLabel): boolean {
  return label === "high";
}

/**
 * The profile for a type. A type the person chose counts as high: pass "high"
 * for it.
 */
export function profileFor(
  type: TargetType,
  label: ConfidenceLabel,
): ScanProfile {
  if (!profileApplies(label)) return FULL_PROFILE;
  return PROFILES[type] ?? FULL_PROFILE;
}

/** A detected classification as a scan stores it, with the profile it gets. */
export function detectedTarget(classification: TargetClassification): {
  target: ScanTarget;
  profile: ScanProfile;
} {
  const label = confidenceLabel(classification.confidence);
  const profile = profileFor(classification.type, label);
  return {
    profile,
    target: {
      ...classification,
      label,
      source: "detected",
      ...(profile.note ? { note: profile.note } : {}),
    },
  };
}

/**
 * A type a person chose, at scan time or afterwards, as a scan stores it. It
 * counts as high, and the classifier's own answer is kept beside it.
 */
export function chosenTarget(
  type: TargetType,
  detected?: { type: TargetType; confidence: number },
): { target: ScanTarget; profile: ScanProfile } {
  const profile = profileFor(type, "high");
  return {
    profile,
    target: {
      type,
      confidence: CLASS_BASE.observed,
      evidenceClass: "observed",
      label: "high",
      evidence: [
        { signal: "Chosen", detail: "Set by a person who knows the target." },
      ],
      source: "user",
      ...(detected ? { detected } : {}),
      ...(profile.note ? { note: profile.note } : {}),
    },
  };
}

/**
 * The categories a scan runs under a profile. A person who picked categories
 * keeps exactly those, and the profile then only marks findings not
 * applicable. Null means every default category, as it always has.
 */
export function effectiveScanners(
  selected: string[] | null,
  profile: ScanProfile,
): string[] | null {
  if (selected?.length) return selected;
  if (profile.skipCategories.length === 0) return selected;
  return ALL_CATEGORIES.filter((c) => !profile.skipCategories.includes(c));
}

/**
 * Splits findings into the ones that count and the ones the profile marks not
 * applicable, by check id only: a category a person picked by hand keeps its
 * findings.
 */
export function splitNotApplicable(
  findings: readonly Vulnerability[],
  profile: ScanProfile,
): { findings: Vulnerability[]; notApplicable: NotApplicableFinding[] } {
  const kept: Vulnerability[] = [];
  const notApplicable: NotApplicableFinding[] = [];
  for (const finding of findings) {
    const reason = profile.notApplicableIds.get(extractCheckId(finding.id));
    if (reason) notApplicable.push({ finding, reason });
    else kept.push(finding);
  }
  return { findings: kept, notApplicable };
}
