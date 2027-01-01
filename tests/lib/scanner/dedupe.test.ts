import { describe, it, expect } from "vitest";
import {
  dedupeFindings,
  checkIdOf,
  LEGACY_DEDUPE_GROUPS,
} from "@/lib/scanner/dedupe";
import { runSyncChecks } from "@/lib/scanner/engine";
import type { Vulnerability } from "@/lib/scanner/types";
import { allCheckDefs } from "@/lib/scanner/registry";
import { pageCheckGroups } from "@/lib/scanner/checks/page-checks";
import { ASYNC_CHECKS } from "@/lib/scanner/async-check-catalog";

function finding(
  checkId: string,
  overrides: Partial<Vulnerability> = {},
): Vulnerability {
  return {
    id: `${checkId}--abc123`,
    title: checkId,
    severity: "medium",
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

describe("checkIdOf", () => {
  it("recovers the check id from a stable finding id", () => {
    expect(checkIdOf(finding("document-write-usage"))).toBe(
      "document-write-usage",
    );
  });

  it("returns the whole id when there is no separator", () => {
    expect(checkIdOf({ ...finding("x"), id: "no-separator-here" })).toBe(
      "no-separator-here",
    );
  });
});

describe("dedupeFindings", () => {
  it("collapses findings from the same legacy dedupe group into one", () => {
    const input = [
      finding("document-write-usage"),
      finding("document-write-sink"),
      finding("cs-document-write-usage"),
    ];
    const { findings, merged } = dedupeFindings(input);
    expect(findings).toHaveLength(1);
    expect(merged).toBe(2);
    expect(findings[0].alsoReportedBy?.sort()).toEqual(
      ["document-write-sink", "document-write-usage"].sort(),
    );
  });

  it("keeps wildcards in different CSP directives as separate findings", () => {
    // One finding per directive fix: connect-src * and script-src * used to
    // share a group, and the survivor named only one of them.
    const { findings, merged } = dedupeFindings([
      finding("csp-wildcard-source", { evidence: "connect-src *" }),
      finding("page-csp-wildcard-host-source", { evidence: "script-src" }),
    ]);
    expect(merged).toBe(0);
    expect(findings).toHaveLength(2);
  });

  it("keeps the live GraphQL introspection result over the keyword matches", () => {
    const { findings, merged } = dedupeFindings([
      finding("graphql-introspection", { severity: "low" }),
      finding("api-graphql-introspection-enabled", { severity: "low" }),
      finding("async-graphql-introspection-enabled", { severity: "medium" }),
    ]);
    expect(merged).toBe(2);
    expect(checkIdOf(findings[0])).toBe("async-graphql-introspection-enabled");
  });

  it("merges a group only within one component", () => {
    const { findings, merged } = dedupeFindings(
      [
        finding("page-outdated-vulnerable-library", {
          component: "jquery@1.12.4",
        }),
        finding("page-outdated-vulnerable-library", {
          component: "lodash@4.17.15",
        }),
        finding("osv-vulnerable-library", { component: "jquery@1.12.4" }),
      ],
      pageCheckGroups,
    );
    expect(merged).toBe(1);
    expect(findings.map((f) => [checkIdOf(f), f.component])).toEqual([
      ["page-outdated-vulnerable-library", "lodash@4.17.15"],
      ["osv-vulnerable-library", "jquery@1.12.4"],
    ]);
  });

  it("keeps the live OSV.dev finding even when the offline snapshot rated it higher", () => {
    const { findings } = dedupeFindings(
      [
        finding("page-outdated-vulnerable-library", {
          severity: "high",
          confidence: 95,
          component: "jquery@1.12.4",
        }),
        finding("osv-vulnerable-library", {
          severity: "medium",
          component: "jquery@1.12.4",
        }),
      ],
      pageCheckGroups,
    );
    expect(findings).toHaveLength(1);
    expect(checkIdOf(findings[0])).toBe("osv-vulnerable-library");
    expect(findings[0].alsoReportedBy).toEqual([
      "page-outdated-vulnerable-library",
    ]);
  });

  it("keeps earlier merges listed when it runs again over its own output", () => {
    // A scan dedupes the page checks, then everything once the async checks
    // answer. The keyword checks merged in the first pass must still be
    // credited after the live query wins the second.
    const first = dedupeFindings([
      finding("graphql-introspection"),
      finding("api-graphql-introspection-enabled", { confidence: 80 }),
    ]).findings;
    expect(first).toHaveLength(1);
    const second = dedupeFindings([
      ...first,
      finding("async-graphql-introspection-enabled", { severity: "low" }),
    ]);
    expect(second.findings).toHaveLength(1);
    expect(checkIdOf(second.findings[0])).toBe(
      "async-graphql-introspection-enabled",
    );
    expect(second.findings[0].alsoReportedBy).toEqual([
      "api-graphql-introspection-enabled",
      "graphql-introspection",
    ]);
  });

  it("keeps the confirmed Symfony profiler over the header that points at it", () => {
    const { findings } = dedupeFindings([
      finding("symfony-debug-token", { severity: "medium", confidence: 95 }),
      finding("async-symfony-profiler-exposed", { severity: "high" }),
    ]);
    expect(findings).toHaveLength(1);
    expect(checkIdOf(findings[0])).toBe("async-symfony-profiler-exposed");
    expect(findings[0].alsoReportedBy).toEqual(["symfony-debug-token"]);
  });

  it("reports a Report-Only-only site once, as the missing CSP", () => {
    const { findings, merged } = dedupeFindings([
      finding("csp-missing", { severity: "high" }),
      finding("csp-report-only", { severity: "medium" }),
    ]);
    expect(merged).toBe(1);
    expect(checkIdOf(findings[0])).toBe("csp-missing");
    expect(findings[0].alsoReportedBy).toEqual(["csp-report-only"]);
  });

  it("folds a CSP without frame-ancestors into the clickjacking finding", () => {
    const { findings, merged } = dedupeFindings([
      finding("csp-frame-ancestors-missing"),
      finding("clickjack-missing"),
    ]);
    expect(merged).toBe(1);
    expect(checkIdOf(findings[0])).toBe("clickjack-missing");
    expect(findings[0].alsoReportedBy).toEqual(["csp-frame-ancestors-missing"]);
  });

  it("merges the legacy and structured object-src findings", () => {
    const { findings, merged } = dedupeFindings(
      [
        finding("csp-object-src-missing"),
        finding("page-csp-object-src-unrestricted"),
      ],
      pageCheckGroups,
    );
    expect(merged).toBe(1);
    expect(findings).toHaveLength(1);
    expect(findings[0].alsoReportedBy).toHaveLength(1);
  });

  it("keeps findings with no group entirely untouched", () => {
    const input = [finding("hsts-missing"), finding("xcto-missing")];
    const { findings, merged } = dedupeFindings(input);
    expect(findings).toHaveLength(2);
    expect(merged).toBe(0);
    expect(findings[0].alsoReportedBy).toBeUndefined();
  });

  it("picks the higher-severity finding as the survivor", () => {
    const low = finding("document-write-usage", { severity: "low" });
    const high = finding("cs-document-write-usage", { severity: "high" });
    const { findings } = dedupeFindings([low, high]);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("high");
  });

  it("breaks a severity tie using confidence", () => {
    const lowConf = finding("document-write-usage", { confidence: 50 });
    const highConf = finding("cs-document-write-usage", { confidence: 90 });
    const { findings } = dedupeFindings([lowConf, highConf]);
    expect(findings[0].confidence).toBe(90);
  });

  it("respects extraGroups for checks not in the legacy table", () => {
    const a = finding("page-custom-a");
    const b = finding("page-custom-b");
    const { findings, merged } = dedupeFindings([a, b], {
      "page-custom-a": "custom-group",
      "page-custom-b": "custom-group",
    });
    expect(findings).toHaveLength(1);
    expect(merged).toBe(1);
  });

  it("preserves document order among survivors", () => {
    const a = finding("hsts-missing");
    const b = finding("csp-missing");
    const c = finding("xcto-missing");
    const { findings } = dedupeFindings([a, b, c]);
    expect(findings.map((f) => f.id)).toEqual([a.id, b.id, c.id]);
  });

  describe("one problem, one finding, on a real answer", () => {
    const PAGE = "<html><head><title>Shop</title></head><body><p>Open</p>";
    const titles = (
      url: string,
      headers: [string, string][],
      body: string,
      about: RegExp,
    ) =>
      runSyncChecks(
        url,
        new Headers([["content-type", "text/html"], ...headers]),
        body,
      )
        .findings.map((f) => `${f.severity} ${checkIdOf(f)}`)
        .filter((line) => about.test(line));

    it("says once that a site has no HTTPS, at the higher rating", () => {
      expect(
        titles(
          "http://www.example.net/",
          [],
          PAGE,
          /(?:deprecated-tls|unencrypted-connection)$/,
        ),
      ).toEqual(["critical unencrypted-connection"]);
    });

    it("reports a SameSite=None cookie without Secure once, and another cookie still", () => {
      const about =
        /samesite-none-(?:no|without|http)|missing-secure|secure-missing/;
      const none: [string, string] = [
        "set-cookie",
        "sid=a1b2; SameSite=None; HttpOnly",
      ];
      for (const url of [
        "https://www.example.net/",
        "http://www.example.net/",
      ]) {
        expect(titles(url, [none], PAGE, about)).toHaveLength(1);
      }
      const both = titles(
        "https://www.example.net/",
        [none, ["set-cookie", "token=c3d4; SameSite=Lax; HttpOnly"]],
        PAGE,
        about,
      );
      expect(both).toHaveLength(2);
      expect(both.every((line) => line.startsWith("high "))).toBe(true);
      const written = `${PAGE}<script>document.cookie = "theme=dark; SameSite=None"</script>`;
      expect(
        titles("https://www.example.net/", [none], written, about),
      ).toHaveLength(2);
    });

    it("reports one JSONP answer once", () => {
      expect(
        titles(
          "https://api.example.net/v1/items?callback=show",
          [["content-type", "application/javascript"]],
          'show({"items":[{"id":1}]});',
          /jsonp/,
        ),
      ).toHaveLength(1);
      const linked = `${PAGE}<script src="https://api.partner.net/items?callback=show"></script>`;
      expect(
        titles("https://www.example.net/?callback=show", [], linked, /jsonp/),
      ).toHaveLength(1);
    });

    it("reports a server version once, unless the page names another server", () => {
      const about = /server-|version-disclosure|404-disclosure/;
      const header: [string, string] = ["server", "nginx/1.18.0"];
      const footer = (text: string) => `${PAGE}<hr>${text}</body></html>`;
      const url = "https://www.example.net/";
      expect(
        titles(url, [header], footer("<center>nginx/1.18.0</center>"), about),
      ).toHaveLength(1);
      expect(
        titles(
          url,
          [header],
          footer(
            "<address>Apache/2.4.41 (Ubuntu) Server at example.net Port 80</address>",
          ),
          about,
        ),
      ).toHaveLength(2);
    });
  });

  // A key naming a check that does not exist merges nothing, and a group with
  // one member merges nothing either, so both read as coverage that is not
  // there. Seven such keys had built up, most pointing at detectors that had
  // no definition and so never ran.
  it("every LEGACY_DEDUPE_GROUPS key is a real check id", () => {
    const known = new Set<string>([
      ...allCheckDefs.map((d) => d.id),
      ...Object.values(ASYNC_CHECKS).map((d) => d.checkId),
    ]);
    const unknown = Object.keys(LEGACY_DEDUPE_GROUPS).filter(
      (id) => !known.has(id),
    );
    expect(unknown).toEqual([]);
  });

  it("every dedupe group has at least two members", () => {
    const members = new Map<string, Set<string>>();
    for (const [id, group] of Object.entries({
      ...LEGACY_DEDUPE_GROUPS,
      ...pageCheckGroups,
    })) {
      if (!members.has(group)) members.set(group, new Set());
      members.get(group)!.add(id);
    }
    const singletons = [...members]
      .filter(([, ids]) => ids.size < 2)
      .map(([group]) => group);
    expect(singletons).toEqual([]);
  });

  it("every LEGACY_DEDUPE_GROUPS entry maps to a non-empty group name", () => {
    for (const [id, group] of Object.entries(LEGACY_DEDUPE_GROUPS)) {
      expect(typeof id).toBe("string");
      expect(group.length).toBeGreaterThan(0);
    }
  });
});
