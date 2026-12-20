import { describe, expect, it } from "vitest";
import {
  TRANSPORT_HEADER_PATTERNS,
  pack,
} from "@/lib/scanner/packs/transport-headers";
import { CLASS_RANGE } from "@/lib/scanner/evidence-class";
import { buildPageContext } from "@/lib/scanner/page-context";
import { CHECK_IDS, loadCorpus, runCase } from "../corpus/_harness";
import { assertLinear } from "../inventory/_assert-linear";

const checks = pack.pageChecks;
const ids = checks.map((c) => c.id);
const corpus = loadCorpus().filter((c) =>
  c.id.startsWith("transport-headers/"),
);

describe("the transport-headers pack", () => {
  it("declares 15 page checks, once each, all known to the registry", () => {
    expect(checks).toHaveLength(15);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(CHECK_IDS.has(id), id).toBe(true);
  });

  it("leaves the other kinds empty", () => {
    expect(pack.tlsChecks).toEqual([]);
    expect(pack.dnsChecks).toEqual([]);
    expect(pack.pathProbes).toEqual([]);
    expect(pack.referenced).toEqual([]);
  });

  it.each(checks.map((c) => [c.id, c] as const))(
    "%s carries a full write-up",
    (_id, check) => {
      expect(check.category).toBe("headers");
      expect(["info", "low", "medium"]).toContain(check.severity);
      expect(check.method).toBe("header-value");
      const [low, high] = CLASS_RANGE[check.evidenceClass];
      if (check.confidence !== undefined) {
        expect(check.confidence).toBeGreaterThanOrEqual(low);
        expect(check.confidence).toBeLessThanOrEqual(high);
      }
      expect(check.evidenceNote?.endsWith(".")).toBe(true);
      expect(check.cwe).toMatch(/^CWE-\d+$/);
      expect(check.owasp).toMatch(/^A\d{2}:2021$/);
      expect(check.fixSteps.length).toBeGreaterThanOrEqual(2);
      expect(check.codeExamples.length).toBeGreaterThanOrEqual(1);
      expect(check.references?.length ?? 0).toBeGreaterThanOrEqual(2);
      for (const ref of check.references ?? [])
        expect(ref).toMatch(/^https:\/\//);
      const seo = check.seoDescription ?? "";
      expect(seo.length).toBeGreaterThanOrEqual(90);
      expect(seo.length).toBeLessThanOrEqual(150);
      const prose = [
        check.title,
        check.description,
        check.riskImpact,
        check.explanation,
        check.evidenceNote ?? "",
        seo,
        ...check.fixSteps,
      ].join("\n");
      expect(prose).not.toMatch(/[—–·]/);
    },
  );

  it("never reads the absence of a header", () => {
    const empty = buildPageContext(
      "https://www.example.test/",
      new Headers({ "content-type": "text/html" }),
      "<!doctype html><title>x</title>",
    );
    for (const check of checks) expect(check.run(empty), check.id).toBeNull();
  });
});

describe("the corpus cases", () => {
  it("gives every check a true positive and a look-alike", () => {
    for (const id of ids) {
      const named = (kind: string) =>
        corpus.some(
          (c) =>
            c.expect.kind === kind &&
            (kind === "true-positive"
              ? c.expect.mustFire.includes(id)
              : c.expect.mustNotFire === "*" ||
                c.expect.mustNotFire.includes(id)),
        );
      expect(named("true-positive"), `${id} true positive`).toBe(true);
      expect(named("look-alike"), `${id} look-alike`).toBe(true);
    }
  });

  // What each check's evidence has to name, so a finding says what was seen.
  const NAMES: Record<string, RegExp> = {
    "hsts-max-age-zero": /max-age=0/,
    "hsts-duplicate-header":
      /max-age=300 first and max-age=31536000; includeSubDomains second/,
    "hsts-comma-separated-directives": /max-age=31536000, includeSubDomains/,
    "referrer-policy-no-valid-token": /strict-origin-when-cross-orign/,
    "referrer-policy-unsafe-in-token-list":
      /no-referrer, unsafe-url.*last recognised token, unsafe-url/,
    "coop-invalid-value": /"same-site"/,
    "coep-invalid-value": /"require_corp"/,
    "corp-invalid-value": /"same-domain"/,
    "coop-coep-cannot-isolate":
      /same-origin-allow-popups and .* is require-corp/,
    "origin-agent-cluster-opted-out": /\?0/,
    "expect-ct-header-present": /Expect-CT/,
    "hpkp-header-present": /Public-Key-Pins/,
    "nel-reports-successes-to-third-party":
      /25% of successful requests.*"nel".*https:\/\/collector\.reports-vendor\.test, outside example\.test/,
    "clear-site-data-ignored-values": /3 entries.*"cache".*none of its entries/,
    "server-timing-internal-address": /internal address 10\.0\.3\.14/,
  };

  it("names the thing seen in every finding", () => {
    const seen = new Set<string>();
    for (const c of corpus.filter((x) => x.expect.kind === "true-positive")) {
      for (const f of runCase(c).fired) {
        if (!ids.includes(f.checkId) || f.foldedInto) continue;
        seen.add(f.checkId);
        expect(f.evidence, `${c.id} ${f.checkId}`).toMatch(NAMES[f.checkId]!);
        expect(f.excerpt, `${c.id} ${f.checkId} excerpt`).toBeTruthy();
      }
    }
    expect([...seen].sort()).toEqual([...ids].sort());
  });

  it("keeps the NEL report address out of the evidence beyond its origin", () => {
    const c = corpus.find(
      (x) => x.id === "transport-headers/nel-samples-successes-to-a-vendor",
    )!;
    const hit = runCase(c).fired.find(
      (f) => f.checkId === "nel-reports-successes-to-third-party",
    )!;
    expect(hit.evidence).not.toContain("key=abc");
  });
});

const ctxOf = (
  headers: Record<string, string>,
  url = "https://shop.example.test/x",
) =>
  buildPageContext(
    url,
    new Headers({ "content-type": "text/html", ...headers }),
    "<!doctype html><title>x</title>",
  );
const byId = (id: string) => checks.find((c) => c.id === id)!;
const fires = (id: string, headers: Record<string, string>, url?: string) =>
  byId(id).run(ctxOf(headers, url)) !== null;

describe("what a check does with an edge value", () => {
  it("reads HSTS max-age=0 when quoted, in any case, and only on the first policy", () => {
    expect(
      fires("hsts-max-age-zero", {
        "strict-transport-security": 'MAX-AGE="0"',
      }),
    ).toBe(true);
    expect(
      fires("hsts-max-age-zero", {
        "strict-transport-security": "max-age=31536000, max-age=0",
      }),
    ).toBe(false);
  });

  it("calls two HSTS headers different only when a setting differs", () => {
    const sts = (v: string) => ({ "strict-transport-security": v });
    expect(
      fires("hsts-duplicate-header", sts("max-age=300, max-age=300; preload")),
    ).toBe(true);
    expect(
      fires("hsts-duplicate-header", sts("max-age=300, max-age=300")),
    ).toBe(false);
    expect(
      fires("hsts-duplicate-header", sts("max-age=abc, max-age=300")),
    ).toBe(false);
  });

  it("leaves a second max-age to the duplicate check and anything else to the comma check", () => {
    const sts = { "strict-transport-security": "max-age=300, max-age=900" };
    expect(fires("hsts-comma-separated-directives", sts)).toBe(false);
    expect(
      fires("hsts-comma-separated-directives", {
        "strict-transport-security": "max-age=300; includeSubDomains, preload",
      }),
    ).toBe(true);
  });

  it("applies the last recognised Referrer-Policy token, in any case", () => {
    const rp = (v: string) => ({ "referrer-policy": v });
    expect(
      fires(
        "referrer-policy-unsafe-in-token-list",
        rp("Strict-Origin, No-Referrer-When-Downgrade"),
      ),
    ).toBe(true);
    expect(
      fires("referrer-policy-unsafe-in-token-list", rp("unsafe-url")),
    ).toBe(false);
    expect(
      fires(
        "referrer-policy-unsafe-in-token-list",
        rp("unsafe-url, made-up-token"),
      ),
    ).toBe(true);
    expect(fires("referrer-policy-no-valid-token", rp("Strict-Origin"))).toBe(
      false,
    );
  });

  it("accepts quoted and parameterised cross-origin policy values", () => {
    expect(
      fires("coop-invalid-value", {
        "cross-origin-opener-policy": '"same-origin"',
      }),
    ).toBe(false);
    expect(
      fires("coop-invalid-value", {
        "cross-origin-opener-policy": "same-origin, bogus",
      }),
    ).toBe(true);
    expect(
      fires("coep-invalid-value", {
        "cross-origin-embedder-policy": "credentialless; report-to=x",
      }),
    ).toBe(false);
    expect(
      fires("corp-invalid-value", {
        "cross-origin-resource-policy": "Cross-Origin",
      }),
    ).toBe(false);
  });

  it("wants both isolation headers valid before it compares them", () => {
    const only = { "cross-origin-embedder-policy": "require-corp" };
    expect(fires("coop-coep-cannot-isolate", only)).toBe(false);
    expect(
      fires("coop-coep-cannot-isolate", {
        "cross-origin-opener-policy": "same-origin",
        "cross-origin-embedder-policy": "unsafe-none",
      }),
    ).toBe(false);
    expect(
      fires("coop-coep-cannot-isolate", {
        "cross-origin-opener-policy": "unsafe-none",
        "cross-origin-embedder-policy": "credentialless",
      }),
    ).toBe(true);
    expect(
      fires("coop-coep-cannot-isolate", {
        "cross-origin-opener-policy": "bogus",
        "cross-origin-embedder-policy": "require-corp",
      }),
    ).toBe(false);
  });

  it("reports either HPKP header name", () => {
    expect(
      fires("hpkp-header-present", {
        "public-key-pins-report-only": 'pin-sha256="x"; max-age=1',
      }),
    ).toBe(true);
  });

  it("resolves a NEL group by name and ignores what it cannot read", () => {
    const nel = JSON.stringify({
      report_to: "b",
      success_fraction: 1,
      max_age: 1,
    });
    const groups = (url: string) =>
      `{"group":"a","endpoints":[{"url":"https://same.example.test/"}]},{"group":"b","endpoints":[{"url":"${url}"}]}`;
    expect(
      fires("nel-reports-successes-to-third-party", {
        nel,
        "report-to": groups("https://vendor.test/r"),
      }),
    ).toBe(true);
    expect(
      fires("nel-reports-successes-to-third-party", {
        nel,
        "report-to": groups("https://api.example.test/r"),
      }),
    ).toBe(false);
    expect(
      fires("nel-reports-successes-to-third-party", {
        nel,
        "report-to": groups("http://vendor.test/r"),
      }),
    ).toBe(false);
    expect(
      fires("nel-reports-successes-to-third-party", {
        nel,
        "report-to": "not json",
      }),
    ).toBe(false);
    expect(
      fires("nel-reports-successes-to-third-party", {
        nel: "{",
        "report-to": groups("https://vendor.test/r"),
      }),
    ).toBe(false);
    expect(
      fires("nel-reports-successes-to-third-party", {
        nel: JSON.stringify({ report_to: "c", success_fraction: 1 }),
        "report-to": groups("https://vendor.test/r"),
      }),
    ).toBe(false);
  });

  it("rates Clear-Site-Data low when nothing works and info when something does", () => {
    const hit = (v: string) =>
      byId("clear-site-data-ignored-values").run(
        ctxOf({ "clear-site-data": v }),
      )! as { severity?: string; evidence: string };
    expect(hit("cookies").severity).toBeUndefined();
    expect(hit('"cache", cookies').severity).toBe("info");
    expect(hit('"cache", cookies').evidence).toContain("1 still work");
    expect(hit('"cookie"').evidence).toContain("1 entry");
    expect(
      fires("clear-site-data-ignored-values", { "clear-site-data": '"*"' }),
    ).toBe(false);
  });

  it("reads private, loopback and internal names in Server-Timing, not public ones", () => {
    const st = (v: string) => ({ "server-timing": v });
    for (const v of [
      'db;desc="192.168.1.20"',
      'x;desc="172.16.0.9"',
      'x;desc="127.0.0.1"',
      'node;desc="web-3.prod.internal"',
      'node;desc="redis.svc.cluster.local"',
    ])
      expect(fires("server-timing-internal-address", st(v)), v).toBe(true);
    for (const v of [
      'x;desc="172.32.0.9"',
      'x;desc="210.0.3.14"',
      'x;desc="1.10.0.3.14"',
      'x;desc="local-cache"',
      'x;desc="web.example.com"',
    ])
      expect(fires("server-timing-internal-address", st(v)), v).toBe(false);
  });

  it("does not read HSTS on a plain HTTP response", () => {
    for (const id of ["hsts-max-age-zero", "hsts-comma-separated-directives"])
      expect(byId(id).needs).toContain("https");
  });
});

describe("linear time on a hostile header", () => {
  it.each(Object.entries(TRANSPORT_HEADER_PATTERNS))(
    "%s stays linear",
    (_name, re) => {
      assertLinear(re);
    },
  );

  it("runs every check over a 2000 character header of each hostile shape quickly", () => {
    const shapes = [
      "max-age=1, ".repeat(300),
      "10.0.0.".repeat(300),
      "a.".repeat(1000),
      '"x", '.repeat(400),
      "{".repeat(2000),
    ];
    const names = [
      "strict-transport-security",
      "referrer-policy",
      "cross-origin-opener-policy",
      "cross-origin-embedder-policy",
      "cross-origin-resource-policy",
      "origin-agent-cluster",
      "expect-ct",
      "public-key-pins",
      "nel",
      "report-to",
      "clear-site-data",
      "server-timing",
    ];
    const started = performance.now();
    for (const shape of shapes) {
      const ctx = ctxOf(Object.fromEntries(names.map((n) => [n, shape])));
      for (const check of checks) check.run(ctx);
    }
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
