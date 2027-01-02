import { describe, it, expect } from "vitest";
import {
  dedupeFindings,
  checkIdOf,
  LEGACY_DEDUPE_GROUPS,
} from "@/lib/scanner/dedupe";
import type { Vulnerability } from "@/lib/scanner/types";
import { pack } from "@/lib/scanner/packs/csp-depth";
import { pack as jsRuntime } from "@/lib/scanner/packs/js-runtime";
import { METHOD_CONFIDENCE } from "@/lib/scanner/check-types";
import { allCheckDefs } from "@/lib/scanner/registry";
import { pageCheckGroups, pageChecks } from "@/lib/scanner/checks/page-checks";
import { ASYNC_CHECKS } from "@/lib/scanner/async-check-catalog";

function finding(
  checkId: string,
  overrides: Partial<Vulnerability> = {},
): Vulnerability {
  return {
    id: `${checkId}--abc123`,
    title: checkId,
    severity: "low",
    category: "headers",
    description: "d",
    evidence: "e",
    riskImpact: "r",
    explanation: "x",
    fixSteps: ["s"],
    codeExamples: [],
    confidence: 70,
    ...overrides,
  };
}

/** Collapse a set of check ids the way a scan does, with both group tables. */
function collapse(ids: string[], overrides: Partial<Vulnerability> = {}) {
  return dedupeFindings(
    ids.map((id) => finding(id, overrides)),
    pageCheckGroups,
  );
}

describe("twin checks that report one fact are collapsed", () => {
  it("reports one disclosed server header once, whichever checks saw it", () => {
    const ids = [
      "server-header-disclosure",
      "server-version-detailed",
      "server-info",
      "version-disclosure",
      "x-powered-by-exposed",
      "x-aspnet-version-exposed",
    ];
    const { findings, merged } = collapse(ids);
    expect(findings).toHaveLength(1);
    expect(merged).toBe(ids.length - 1);
    expect(findings[0].alsoReportedBy).toHaveLength(ids.length - 1);
  });

  it("does not fold the headers that disclose something else into it", () => {
    const { findings } = collapse([
      "server-header-disclosure",
      "via-header-exposed",
      "x-runtime-exposed",
    ]);
    expect(findings).toHaveLength(3);
  });

  it("reports a PHPSESSID cookie once", () => {
    const { findings, merged } = collapse([
      "cookie-name-disclosure",
      "php-version-exposed-in-cookie",
    ]);
    expect(merged).toBe(1);
    expect(findings).toHaveLength(1);
  });

  it("keeps a Rails session cookie apart from the generic cookie-name finding", () => {
    // cookie-name-disclosure only knows PHPSESSID, JSESSIONID,
    // ASP.NET_SessionId and connect.sid, so it never reports the cookie
    // rails-version-exposure does. Folding them hid one of two cookies.
    const { findings, merged } = collapse([
      "cookie-name-disclosure",
      "rails-version-exposure",
    ]);
    expect(merged).toBe(0);
    expect(findings).toHaveLength(2);
  });

  it("collapses a third-party iframe without sandbox from both detectors", () => {
    const { findings, merged } = collapse([
      "iframe-third-party-without-sandbox",
      "page-third-party-iframe-no-sandbox",
    ]);
    expect(merged).toBe(1);
    expect(findings).toHaveLength(1);
  });

  it("collapses the Secure check that still reads Set-Cookie into the parsed one", () => {
    const { findings, merged } = collapse([
      "code-cookie-missing-secure-http",
      "page-cookie-missing-secure",
    ]);
    expect(merged).toBe(1);
    expect(findings).toHaveLength(1);
  });

  it("keeps a script-written cookie apart from a Set-Cookie header's", () => {
    // These two read document.cookie writes, not the header, so a page whose
    // Set-Cookie session cookie lacks the attribute and whose script writes a
    // different session cookie has two facts. Grouping them let the header
    // finding swallow the script one (SameSite) or the reverse (HttpOnly).
    for (const [code, page] of [
      ["code-cookie-without-httponly", "page-cookie-missing-httponly"],
      ["code-cookie-write-no-samesite", "page-cookie-missing-samesite"],
      ["code-cookie-without-httponly", "cookie-httponly-missing"],
      ["code-cookie-write-no-samesite", "cookie-samesite-missing"],
    ]) {
      const { findings, merged } = collapse([code, page]);
      expect({
        pair: `${code} ${page}`,
        merged,
        count: findings.length,
      }).toEqual({ pair: `${code} ${page}`, merged: 0, count: 2 });
    }
  });

  it("reports one script-written session cookie once", () => {
    // code.ts and content.ts both fire on a single document.cookie write of a
    // session cookie, with the same advice.
    const { findings, merged } = collapse([
      "code-cookie-without-httponly",
      "document-cookie-access",
    ]);
    expect(merged).toBe(1);
    expect(findings).toHaveLength(1);
  });

  it("keeps the three cookie attributes as three findings", () => {
    const { findings } = collapse([
      "code-cookie-without-httponly",
      "code-cookie-missing-secure-http",
      "code-cookie-write-no-samesite",
    ]);
    expect(findings).toHaveLength(3);
  });

  it("collapses the Allow-header and probe TRACE findings, keeping the confirmed one", () => {
    const { findings, merged } = dedupeFindings(
      [
        finding("trace-method-enabled", { severity: "low", confidence: 95 }),
        finding("async-http-trace-advertised-in-allow-header", {
          severity: "low",
        }),
        finding("async-http-trace-method-enabled", {
          severity: "low",
          confidence: 10,
        }),
      ],
      pageCheckGroups,
    );
    expect(merged).toBe(2);
    // Confirmed beats advertised whatever the two severities and confidences
    // say, the way the live GraphQL query beats the keyword matches.
    expect(checkIdOf(findings[0])).toBe("async-http-trace-method-enabled");
    expect(findings[0].alsoReportedBy).toEqual([
      "async-http-trace-advertised-in-allow-header",
      "trace-method-enabled",
    ]);
  });

  it("keeps a no-rate-limit hint from a page's script under the observed finding", () => {
    const { findings, merged } = dedupeFindings(
      [
        finding("vibe-no-rate-limit", { severity: "low" }),
        // Both are demoted now (info and low); the observed one still wins.
        finding("rate-limiting", { severity: "info" }),
      ],
      pageCheckGroups,
    );
    expect(merged).toBe(1);
    expect(findings.map((f) => checkIdOf(f))).toEqual(["rate-limiting"]);
    expect(findings[0].alsoReportedBy).toEqual(["vibe-no-rate-limit"]);
  });

  it("keeps a card field's autocomplete apart from a password field's", () => {
    // autocomplete-sensitive reads card fields only, so a page with a bare
    // card field and a password field with a wrong token has two facts.
    const { findings, merged } = collapse([
      "autocomplete-sensitive",
      "page-password-field-autocomplete-wrong",
    ]);
    expect(merged).toBe(0);
    expect(findings).toHaveLength(2);
  });

  it("does not fold the username autocomplete into the password one", () => {
    const { findings } = collapse([
      "autocomplete-sensitive",
      "autocomplete-username",
    ]);
    expect(findings).toHaveLength(2);
  });

  it("reports one Node stack trace once, whichever checks read it", () => {
    const { findings, merged } = collapse([
      "exposed-stack-trace",
      "page-stack-trace-disclosed",
      "vibe-expose-stacktrace",
    ]);
    expect(merged).toBe(2);
    expect(findings).toHaveLength(1);
  });

  it("collapses the two inline-handler injection detectors", () => {
    const { findings, merged } = collapse([
      "html-injection-patterns",
      "dangerous-html-attrs",
    ]);
    expect(merged).toBe(1);
    expect(findings).toHaveLength(1);
  });
});

describe("twins the integration pass first missed", () => {
  it("reports a secret in Nuxt state once, under the check that names Nuxt", () => {
    const nuxt = jsRuntime.pageChecks.find(
      (c) => c.id === "js-runtime-nuxt-state-secret-key",
    )!;
    const inline = pageChecks.find(
      (c) => c.id === "page-inline-script-high-entropy-secret",
    )!;
    const { findings, merged } = dedupeFindings(
      [
        finding(inline.id, {
          severity: inline.severity,
          confidence: inline.confidence,
        }),
        finding(nuxt.id, {
          severity: nuxt.severity,
          confidence: METHOD_CONFIDENCE[nuxt.method],
        }),
      ],
      pageCheckGroups,
    );
    expect(merged).toBe(1);
    expect(findings.map((f) => checkIdOf(f))).toEqual([nuxt.id]);
  });

  it("reports one long-lived session JWT cookie once", () => {
    const { findings, merged } = collapse([
      "session-cookie-jwt-lifetime-over-30-days",
      "api-jwt-long-lived-token",
    ]);
    expect(merged).toBe(1);
    expect(findings).toHaveLength(1);
  });
});

describe("a wildcard on a hosting platform", () => {
  it("is shown as the open-registration finding, not the generic wildcard one", () => {
    const open = pack.pageChecks.find(
      (c) => c.id === "csp-script-src-open-registration-host",
    )!;
    const { findings } = dedupeFindings(
      [
        finding("page-csp-wildcard-host-source", {
          severity: "medium",
          confidence: METHOD_CONFIDENCE["csp-analysis"],
        }),
        finding(open.id, {
          severity: open.severity,
          confidence: open.confidence,
        }),
      ],
      { ...pageCheckGroups, [open.id]: open.dedupeGroup! },
    );
    expect(findings.map((f) => checkIdOf(f))).toEqual([open.id]);
    expect(findings[0].alsoReportedBy).toEqual([
      "page-csp-wildcard-host-source",
    ]);
  });
});

describe("script and stylesheet SRI", () => {
  it("keeps an unprotected script and an unprotected stylesheet as two findings", () => {
    const { findings, merged } = collapse([
      "page-script-missing-sri",
      "page-stylesheet-missing-sri",
    ]);
    expect(merged).toBe(0);
    expect(findings.map((f) => checkIdOf(f)).sort()).toEqual([
      "page-script-missing-sri",
      "page-stylesheet-missing-sri",
    ]);
  });
});

/**
 * The survivor of a group is the highest severity, so the least reliable
 * member of a group used to set the severity of what the user saw: a regex
 * heuristic rated high survived a parsed-DOM check rated medium for the same
 * fact. A group whose members disagree on severity is a calibration bug in
 * one of them, and the fix is to calibrate it, not to let the survivor rule
 * paper over it.
 *
 * This is a ratchet. The groups below disagreed when the guard was written
 * and each says why; a new group, or a new member that disagrees with its
 * group, fails here until it is calibrated or added to the list with a
 * reason. An entry that no longer disagrees is harmless and can be removed.
 */
const MIXED_SEVERITY_ALLOWED: Record<string, string> = {
  // Credentials and tokens: how bad the finding is depends on what was found.
  "secret-aws-key": "an access key id alone is rated below a secret key",
  "nuxt-state-secret":
    "a setting named as a server's is high, a random value under a token-like name medium",
  "client-storage-sensitive":
    "rated by what is stored, from tokens to passwords",

  // Confirmed against a live source outranks inferred from the page, by
  // design (CONFIRMING_CHECKS in lib/scanner/dedupe.ts).
  "graphql-introspection": "the live query is confirmed, the keywords infer",
  "symfony-profiler": "the profiler probe is confirmed, the header infers",
  "trace-method":
    "the TRACE request echoed back is confirmed, the Allow header infers",
  "subdomain-takeover":
    "a bare dangling CNAME is a medium lead, a takeover the service confirms is high",

  "site-over-http":
    "one check is rated critical, its twin high, and the critical one is shown",

  // Legacy wording rated differently from its PageCheck twin. Each is a
  // severity to calibrate in the check that owns it, not a reason to split
  // the group.
  "missing-rate-limit":
    "the response-observed check is medium, the page-script hint low",
  "document-write-sink": "four legacy detectors rated low to critical",
  "eval-usage": "four legacy detectors rated medium to critical",
  "postmessage-wildcard": "legacy rated high, the others medium",
  "source-map-exposed": "legacy rated low, the other medium",
  "api-docs-ui":
    "a page that links its API docs is info, the documentation UI being served is low",
  "vite-dev-server": "legacy rated high, the path probe medium",
  "referrer-policy-weak": "one rated medium, the other low",
  "mixed-content": "passive mixed content is rated below active",
  "prototype-pollution": "the vibe check is rated high, the code check medium",
  "form-over-http": "legacy rated high and critical, the parsed check critical",
  "cookie-missing-secure": "legacy low, the parsed and code twins medium",
  "cookie-missing-httponly": "the generic twins medium, the parsed one high",
  "cookie-missing-samesite": "the parsed twin low, the legacy ones medium",
  "cookie-prefix-violation":
    "attribute mismatch rated below the other prefix rules",
  "csp-http-sources": "legacy medium, the parsed check high",
  "script-readable-session-cookie":
    "the cookie write is rated medium, the access check low",
  "csp-base-uri":
    "the generic missing directive is low, the nonce-and-relative-script case medium",
  "csp-form-action":
    "the generic missing directive is low, the password-form case medium",
  "tls-cipher-suite": "any CBC suite is low, a broken primitive medium or high",
  "openapi-weak-security-scheme":
    "the legacy pattern check is rated high, the parsed credential-in-URL check medium",
  "api-jsonp-callback":
    "legacy medium on the scanned answer, the callback probe low",
  "timing-allow-origin-wildcard":
    "the wildcard itself is low, the same header beside Server-Timing info",
  "secret-compared-directly":
    "a slow comparison is medium, a password kept as typed is high",
  "hsts-max-age":
    "a short max-age is low, a max-age of zero that switches HSTS off medium",
};

describe("dedupe groups agree on severity", () => {
  it("no group mixes severities unless it is listed with a reason", () => {
    const severityOf = new Map<string, string>();
    for (const def of allCheckDefs) severityOf.set(def.id, def.severity);
    for (const def of Object.values(ASYNC_CHECKS)) {
      severityOf.set(def.checkId, def.severity);
    }

    const bySeverity = new Map<string, Set<string>>();
    for (const [id, group] of Object.entries({
      ...LEGACY_DEDUPE_GROUPS,
      ...pageCheckGroups,
    })) {
      const severity = severityOf.get(id);
      if (!severity) continue;
      if (!bySeverity.has(group)) bySeverity.set(group, new Set());
      bySeverity.get(group)!.add(severity);
    }

    const mixed = [...bySeverity]
      .filter(
        ([group, set]) => set.size > 1 && !(group in MIXED_SEVERITY_ALLOWED),
      )
      .map(([group, set]) => `${group}: ${[...set].sort().join(", ")}`);
    expect(mixed).toEqual([]);
  });

  it("every allowlisted group still exists", () => {
    const groups = new Set(
      Object.values({ ...LEGACY_DEDUPE_GROUPS, ...pageCheckGroups }),
    );
    const gone = Object.keys(MIXED_SEVERITY_ALLOWED).filter(
      (g) => !groups.has(g),
    );
    expect(gone).toEqual([]);
  });
});
