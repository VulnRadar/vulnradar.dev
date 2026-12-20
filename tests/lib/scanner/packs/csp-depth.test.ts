import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BYPASS_HOSTS,
  CSP_DEPTH_PATTERNS,
  OPEN_REGISTRATION_DOMAINS,
  pack,
} from "@/lib/scanner/packs/csp-depth";
import type { CheckHit } from "@/lib/scanner/check-types";
import { CLASS_RANGE } from "@/lib/scanner/evidence-class";
import { buildPageContext } from "@/lib/scanner/page-context";
import { CHECK_IDS, loadCorpus, runCase } from "../corpus/_harness";
import { SHAPES, assertLinear } from "../inventory/_assert-linear";

const checks = pack.pageChecks;
const ids = checks.map((c) => c.id);
const byId = (id: string) => checks.find((c) => c.id === id)!;

const corpus = loadCorpus().filter((c) => c.id.startsWith("csp-depth/"));

const URL_UNDER_TEST = "https://www.example.test/orders";

/** One check over a page: header lines may repeat, as a real response's can. */
function run(
  id: string,
  headers: Record<string, string | string[]>,
  body = "<html><head></head><body></body></html>",
  url = URL_UNDER_TEST,
): CheckHit | CheckHit[] | null {
  const h = new Headers({ "content-type": "text/html" });
  for (const [name, value] of Object.entries(headers)) {
    for (const v of Array.isArray(value) ? value : [value]) h.append(name, v);
  }
  return byId(id).run(buildPageContext(url, h, body));
}
const csp = (value: string | string[]) => ({
  "content-security-policy": value,
});
const fires = (
  id: string,
  headers: Record<string, string | string[]>,
  body?: string,
) => run(id, headers, body) !== null;

const NONCE = "q8TxK2mVn4Zp1WbL9sYd7A==";
const HASH = "sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=";

describe("the csp-depth pack", () => {
  it("declares 17 page checks, once each, and nothing of the other kinds", () => {
    expect(checks).toHaveLength(17);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(CHECK_IDS.has(id), id).toBe(true);
    expect(pack.tlsChecks).toEqual([]);
    expect(pack.dnsChecks).toEqual([]);
    expect(pack.pathProbes).toEqual([]);
    expect(pack.referenced).toEqual([]);
  });

  it.each(checks.map((c) => [c.id, c] as const))(
    "%s carries a full write-up",
    (_id, check) => {
      expect(["headers", "information-disclosure"]).toContain(check.category);
      expect(["info", "low", "medium"]).toContain(check.severity);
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
      expect(check.references.length).toBeGreaterThanOrEqual(2);
      for (const ref of check.references) expect(ref).toMatch(/^https:\/\//);
      expect(new Set(check.references).size).toBe(check.references.length);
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

  it("never claims more than the response showed", () => {
    // What the scan did not request is inferred, not observed.
    expect(byId("csp-script-src-jsonp-or-angularjs-host").evidenceClass).toBe(
      "inferred",
    );
    expect(
      byId("csp-self-script-src-with-same-origin-jsonp").evidenceClass,
    ).toBe("inferred");
  });

  it("shares a dedupe group only with the check it deepens", () => {
    const groups = Object.fromEntries(
      checks.flatMap((c) => (c.dedupeGroup ? [[c.id, c.dedupeGroup]] : [])),
    );
    expect(groups).toEqual({
      "csp-script-src-open-registration-host": "csp-wildcard-host",
      "csp-script-src-jsonp-or-angularjs-host": "csp-script-src-bypass-host",
      "csp-nonce-policy-without-base-uri": "csp-base-uri",
      "csp-form-action-missing-on-password-form": "csp-form-action",
    });
  });
});

describe("the host tables", () => {
  const existing = readFileSync(
    path.resolve(
      __dirname,
      "../../../../lib/scanner/checks/page-checks/csp.ts",
    ),
    "utf8",
  );
  const set = /const CSP_BYPASS_HOSTS = new Set\(\[([^\]]*)\]/.exec(existing);
  const oldHosts = new Set(
    [...(set?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!),
  );

  it("gives every host a primary reference", () => {
    for (const [host, entry] of Object.entries(BYPASS_HOSTS)) {
      expect(entry.ref, host).toMatch(/^https:\/\//);
    }
    for (const [domain, entry] of Object.entries(OPEN_REGISTRATION_DOMAINS)) {
      expect(entry.ref, domain).toMatch(/^https:\/\//);
    }
  });

  it("marks a host old exactly when page-csp-script-src-bypass-host already lists it", () => {
    expect(oldHosts.size).toBeGreaterThan(5);
    for (const [host, entry] of Object.entries(BYPASS_HOSTS)) {
      expect(entry.old === true, host).toBe(oldHosts.has(host));
    }
    for (const host of oldHosts) {
      expect(
        BYPASS_HOSTS[host],
        `${host} is missing from the wildcard table`,
      ).toBeDefined();
    }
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
    "csp-script-src-open-registration-host":
      /\*\.github\.io \(GitHub Pages\)|s3\.eu-west-1\.amazonaws\.com \(Amazon S3, any bucket\)/,
    "csp-script-src-jsonp-or-angularjs-host":
      /accounts\.google\.com \(JSONP\)|\*\.googleapis\.com \(covers ajax\.googleapis\.com, AngularJS/,
    "csp-self-script-src-with-same-origin-jsonp":
      /\/api\/widgets\.js\?callback=renderWidgets/,
    "csp-nonce-policy-without-base-uri":
      /\/assets\/app\.4f2c\.js carries a nonce/,
    "csp-form-action-missing-on-password-form":
      /password field \(action \/login\)/,
    "csp-strict-dynamic-without-nonce-or-hash":
      /script-src has 'strict-dynamic' and 'unsafe-inline'/,
    "csp-directive-repeated-second-ignored":
      /script-src \(applies: 'self'; ignored: 'self' https:\/\/cdn\.example\.test\)/,
    "csp-keyword-written-without-quotes":
      /default-src self, frame-ancestors none/,
    "csp-unrecognized-directive-name":
      /script-scr is not a CSP directive.*script-src|its own header name \(content-security-policy:\)/,
    "csp-report-only-directive-ignored": /contains upgrade-insecure-requests/,
    "csp-report-only-in-meta-tag": /report-only policy in a meta tag/,
    "csp-trusted-types-allow-duplicates": /app-html 'allow-duplicates'/,
    "csp-script-src-elem-weaker-than-script-src":
      /script-src-elem allows 'unsafe-inline'/,
    "csp-script-src-attr-unsafe-inline":
      /script-src-attr allows 'unsafe-inline'/,
    "csp-internal-host-in-sources":
      /localhost, api\.corp\.internal, 192\.168\.1\.20/,
    "csp-report-uri-over-http": /http:\/\/reports\.example\.test\/csp/,
    "csp-meta-policy-after-script":
      /script \(inline\) comes before the meta tag/,
  };

  it("names the thing seen in every finding", () => {
    const seen = new Set<string>();
    for (const c of corpus.filter((x) => x.expect.kind === "true-positive")) {
      for (const f of runCase(c).fired) {
        if (!ids.includes(f.checkId)) continue;
        seen.add(f.checkId);
        expect(f.evidence, `${c.id} ${f.checkId}`).toMatch(NAMES[f.checkId]!);
        expect(f.excerpt, `${c.id} ${f.checkId} excerpt`).toBeTruthy();
      }
    }
    expect([...seen].sort()).toEqual([...ids].sort());
  });

  it("stays quiet on every pack check in every look-alike that lists it", () => {
    for (const c of corpus.filter((x) => x.expect.kind === "look-alike")) {
      const fired = new Set(runCase(c).fired.map((f) => f.checkId));
      for (const id of ids) {
        if (c.expect.mustNotFire === "*" || c.expect.mustNotFire.includes(id)) {
          expect(fired.has(id), `${c.id} ${id}`).toBe(false);
        }
      }
    }
  });
});

describe("script sources", () => {
  it("reads every enforced policy and needs the weakness in all of them", () => {
    const open = "script-src 'self' https://*.github.io";
    expect(fires("csp-script-src-open-registration-host", csp(open))).toBe(
      true,
    );
    // A second policy with a closed script-src is applied too, and it wins.
    expect(
      fires(
        "csp-script-src-open-registration-host",
        csp([open, "script-src 'self'"]),
      ),
    ).toBe(false);
    expect(
      fires(
        "csp-script-src-open-registration-host",
        csp([open, "script-src 'self' https://*.vercel.app"]),
      ),
    ).toBe(true);
  });

  it("ignores host sources next to 'strict-dynamic'", () => {
    const policy = `script-src 'nonce-${NONCE}' 'strict-dynamic' https://*.github.io https://accounts.google.com`;
    expect(fires("csp-script-src-open-registration-host", csp(policy))).toBe(
      false,
    );
    expect(fires("csp-script-src-jsonp-or-angularjs-host", csp(policy))).toBe(
      false,
    );
  });

  it("follows script-src-elem and default-src like a browser", () => {
    const id = "csp-script-src-open-registration-host";
    expect(
      fires(id, csp("script-src https://*.github.io; script-src-elem 'self'")),
    ).toBe(false);
    expect(fires(id, csp("default-src https://*.github.io"))).toBe(true);
    expect(
      fires(id, csp("default-src 'self'; script-src-elem https://*.github.io")),
    ).toBe(true);
  });

  it("reports a wildcard over a platform, a path-pinned bucket and a named subdomain differently", () => {
    const id = "csp-script-src-open-registration-host";
    expect(fires(id, csp("script-src https://*.github.io/some/path/"))).toBe(
      true,
    );
    expect(fires(id, csp("script-src https://acme.github.io"))).toBe(false);
    expect(
      fires(id, csp("script-src https://s3.us-east-2.amazonaws.com")),
    ).toBe(true);
    expect(
      fires(id, csp("script-src https://s3.us-east-2.amazonaws.com/acme/")),
    ).toBe(false);
    expect(fires(id, csp("script-src https://*.example.test"))).toBe(false);
    expect(
      fires(id, csp("script-src https://*.s3.eu-west-1.amazonaws.com")),
    ).toBe(true);
  });

  it("leaves an exact host the older check names to that check", () => {
    const id = "csp-script-src-jsonp-or-angularjs-host";
    expect(fires(id, csp("script-src https://ajax.googleapis.com"))).toBe(
      false,
    );
    expect(fires(id, csp("script-src https://*.googleapis.com"))).toBe(true);
    expect(fires(id, csp("script-src https://accounts.google.com"))).toBe(true);
    // A path pins the source to one file or directory, which is the advice.
    expect(
      fires(id, csp("script-src https://accounts.google.com/gsi/client")),
    ).toBe(false);
    expect(fires(id, csp("script-src https://*.google.com"))).toBe(true);
  });

  it("only reads the policies that are enforced", () => {
    expect(
      fires("csp-script-src-open-registration-host", {
        "content-security-policy-report-only": "script-src https://*.github.io",
      }),
    ).toBe(false);
  });
});

describe("a same-origin JSONP script", () => {
  const id = "csp-self-script-src-with-same-origin-jsonp";
  const page = (src: string) => `<script src="${src}"></script>`;

  it("needs the origin trusted and a callback parameter on one of its scripts", () => {
    expect(fires(id, csp("script-src 'self'"), page("/a.js?callback=cb"))).toBe(
      true,
    );
    expect(fires(id, csp("script-src 'self'"), page("/a.js?v=3"))).toBe(false);
    expect(
      fires(
        id,
        csp("script-src 'self'"),
        page("https://cdn.example.test/a.js?callback=cb"),
      ),
    ).toBe(false);
    expect(
      fires(
        id,
        csp("script-src https://cdn.example.test"),
        page("/a.js?callback=cb"),
      ),
    ).toBe(false);
  });

  it("accepts the origin written out and skips a strict nonce policy", () => {
    expect(
      fires(
        id,
        csp("script-src https://www.example.test"),
        page("/a.js?jsonp=cb"),
      ),
    ).toBe(true);
    expect(
      fires(
        id,
        csp(`script-src 'self' 'nonce-${NONCE}' 'strict-dynamic'`),
        page("/a.js?callback=cb"),
      ),
    ).toBe(false);
  });

  it("does not read a callback value that is not a name", () => {
    expect(
      fires(id, csp("script-src 'self'"), page("/a.js?callback=a(b)")),
    ).toBe(false);
  });
});

describe("a nonce policy and the base tag", () => {
  const id = "csp-nonce-policy-without-base-uri";
  const nonced = `script-src 'nonce-${NONCE}' 'strict-dynamic'`;
  const script = (attrs: string) =>
    `<script nonce="${NONCE}" ${attrs}></script>`;

  it("fires on a nonced relative script and nothing closing the base", () => {
    expect(fires(id, csp(nonced), script('src="/a.js"'))).toBe(true);
    expect(fires(id, csp(nonced), script('src="a.js"'))).toBe(true);
  });

  it.each([
    ["base-uri set", csp(`${nonced}; base-uri 'none'`), script('src="/a.js"')],
    [
      "absolute script",
      csp(nonced),
      script('src="https://cdn.example.test/a.js"'),
    ],
    [
      "protocol-relative script",
      csp(nonced),
      script('src="//cdn.example.test/a.js"'),
    ],
    ["inline script", csp(nonced), script("")],
    ["script without the nonce", csp(nonced), '<script src="/a.js"></script>'],
    [
      "integrity attribute",
      csp(nonced),
      script(`src="/a.js" integrity="${HASH}"`),
    ],
    ["page's own base", csp(nonced), `<base href="/">${script('src="/a.js"')}`],
    ["no nonce in the policy", csp("script-src 'self'"), script('src="/a.js"')],
    [
      "report-only policy",
      { "content-security-policy-report-only": nonced },
      script('src="/a.js"'),
    ],
  ])("stays quiet for %s", (_name, headers, body) => {
    expect(fires(id, headers, body)).toBe(false);
  });

  it("is closed by base-uri in a second policy", () => {
    expect(
      fires(id, csp([nonced, "base-uri 'self'"]), script('src="/a.js"')),
    ).toBe(false);
  });
});

describe("a password form and form-action", () => {
  const id = "csp-form-action-missing-on-password-form";
  const login =
    '<form action="/login" method="post"><input type="password" name="p"></form>';

  it("needs a content policy, a password form and no form-action anywhere", () => {
    expect(fires(id, csp("default-src 'self'"), login)).toBe(true);
    expect(
      fires(id, csp("default-src 'self'; form-action 'self'"), login),
    ).toBe(false);
    expect(
      fires(id, csp(["default-src 'self'", "form-action 'self'"]), login),
    ).toBe(false);
    expect(fires(id, csp("frame-ancestors 'none'"), login)).toBe(false);
    expect(
      fires(id, csp("default-src 'self'"), '<form><input name="q"></form>'),
    ).toBe(false);
    expect(fires(id, {}, login)).toBe(false);
  });
});

describe("'strict-dynamic' without its nonce", () => {
  const id = "csp-strict-dynamic-without-nonce-or-hash";
  const severityOf = (policy: string) =>
    (run(id, csp(policy)) as CheckHit | null)?.severity;

  it("rates a list that also allows inline script higher than one that only blocks", () => {
    expect(severityOf("script-src 'strict-dynamic' 'unsafe-inline'")).toBe(
      "medium",
    );
    expect(
      severityOf("script-src 'strict-dynamic' https://cdn.example.test"),
    ).toBe("low");
  });

  it("is satisfied by a nonce or a hash", () => {
    expect(
      severityOf(`script-src 'strict-dynamic' 'nonce-${NONCE}'`),
    ).toBeUndefined();
    expect(severityOf(`script-src 'strict-dynamic' '${HASH}'`)).toBeUndefined();
  });

  it("reads default-src only when no script directive overrides it", () => {
    expect(
      fires(
        id,
        csp(
          `default-src 'self' 'strict-dynamic'; script-src 'nonce-${NONCE}' 'strict-dynamic'`,
        ),
      ),
    ).toBe(false);
    expect(fires(id, csp("default-src 'self' 'strict-dynamic'"))).toBe(true);
  });
});

describe("repeated directives", () => {
  const id = "csp-directive-repeated-second-ignored";

  it("reports a different second list and not an identical or a reordered one", () => {
    expect(fires(id, csp("img-src 'self'; img-src 'self' data:"))).toBe(true);
    expect(fires(id, csp("img-src 'self' data:; img-src data: 'SELF'"))).toBe(
      false,
    );
  });

  it("treats a second policy and a meta tag as policies of their own", () => {
    expect(fires(id, csp(["img-src 'self'", "img-src data:"]))).toBe(false);
    expect(
      fires(
        id,
        csp("img-src 'self'"),
        `<meta http-equiv="Content-Security-Policy" content="img-src data:">`,
      ),
    ).toBe(false);
  });
});

describe("keywords and names", () => {
  it("reads the source-list directives only", () => {
    const id = "csp-keyword-written-without-quotes";
    expect(fires(id, csp("script-src self"))).toBe(true);
    expect(fires(id, csp(`script-src nonce-${NONCE}`))).toBe(true);
    expect(fires(id, csp("require-trusted-types-for script"))).toBe(true);
    expect(fires(id, csp("trusted-types self none"))).toBe(false);
    expect(fires(id, csp("report-to self"))).toBe(false);
    expect(fires(id, csp("sandbox allow-forms"))).toBe(false);
    expect(fires(id, csp("script-src 'self' 'none'"))).toBe(false);
  });

  it("calls a near miss a misspelling and a stranger nothing", () => {
    const id = "csp-unrecognized-directive-name";
    expect(fires(id, csp("script_src 'self'"))).toBe(true);
    expect(fires(id, csp("frame-ancestor 'none'"))).toBe(true);
    expect(fires(id, csp("default-src: 'self'"))).toBe(true);
    expect(fires(id, csp("vendor-experiment 'self'"))).toBe(false);
    expect(fires(id, csp("block-all-mixed-content; plugin-types a/b"))).toBe(
      false,
    );
    expect(fires(id, csp("Script-Src 'self'"))).toBe(false);
  });
});

describe("report-only policies", () => {
  const id = "csp-report-only-directive-ignored";
  const ro = (v: string) => ({ "content-security-policy-report-only": v });

  it("reports sandbox as well, and is satisfied by an enforced copy", () => {
    expect(fires(id, ro("sandbox allow-forms; default-src 'self'"))).toBe(true);
    expect(
      fires(id, {
        ...ro("sandbox allow-forms"),
        ...csp("sandbox allow-forms"),
      }),
    ).toBe(false);
    expect(fires(id, ro("default-src 'self'; report-uri /r"))).toBe(false);
  });

  it("finds a report-only tag whatever the case of the attribute", () => {
    expect(
      fires(
        "csp-report-only-in-meta-tag",
        {},
        `<META HTTP-EQUIV="content-security-policy-report-only" content="default-src 'self'">`,
      ),
    ).toBe(true);
  });
});

describe("script-src-elem and script-src-attr", () => {
  it("does not repeat what the script-src checks already report", () => {
    const elem = "csp-script-src-elem-weaker-than-script-src";
    expect(
      fires(
        elem,
        csp("script-src 'unsafe-inline'; script-src-elem 'unsafe-inline'"),
      ),
    ).toBe(false);
    expect(fires(elem, csp("script-src-elem 'unsafe-inline'"))).toBe(true);
    expect(fires(elem, csp("script-src-elem https:"))).toBe(true);
    expect(
      fires(elem, csp(`script-src-elem 'unsafe-inline' 'nonce-${NONCE}'`)),
    ).toBe(false);
    const attr = "csp-script-src-attr-unsafe-inline";
    expect(
      fires(
        attr,
        csp("script-src 'unsafe-inline'; script-src-attr 'unsafe-inline'"),
      ),
    ).toBe(false);
    expect(
      fires(attr, csp("script-src 'self'; script-src-attr 'unsafe-inline'")),
    ).toBe(true);
    expect(fires(attr, csp("script-src-attr 'none'"))).toBe(false);
  });
});

describe("internal hosts and report endpoints", () => {
  it("reads private ranges by their numbers, not their look", () => {
    const id = "csp-internal-host-in-sources";
    for (const host of [
      "10.0.0.5",
      "127.0.0.1:8080",
      "172.16.4.4",
      "172.31.255.1",
      "192.168.0.1",
      "169.254.169.254",
      "[::1]",
      "dev.local",
      "*.svc.cluster.internal",
      "localhost",
    ]) {
      expect(fires(id, csp(`connect-src https://${host}`)), host).toBe(true);
    }
    for (const host of [
      "172.15.0.1",
      "172.32.0.1",
      "192.169.0.1",
      "example.test",
    ]) {
      expect(fires(id, csp(`connect-src https://${host}`)), host).toBe(false);
    }
  });

  it("only flags report-uri over http on an https page", () => {
    const id = "csp-report-uri-over-http";
    const policy = csp(
      "default-src 'self'; report-uri http://r.example.test/x",
    );
    expect(fires(id, policy)).toBe(true);
    expect(
      run(id, policy, "<html></html>", "http://www.example.test/"),
    ).toBeNull();
    expect(fires(id, csp("default-src 'self'; report-uri /x"))).toBe(false);
    expect(
      fires(id, csp("default-src 'self'; report-uri http://localhost:9000/x")),
    ).toBe(false);
  });
});

describe("a meta policy and what precedes it", () => {
  const id = "csp-meta-policy-after-script";
  const meta = `<meta http-equiv="Content-Security-Policy" content="script-src 'self'">`;

  it("counts scripts that run and skips data blocks", () => {
    expect(
      fires(id, {}, `<head><script src="/a.js"></script>${meta}</head>`),
    ).toBe(true);
    expect(
      fires(
        id,
        {},
        `<head><script type="module">import "/a.js"</script>${meta}</head>`,
      ),
    ).toBe(true);
    for (const type of [
      "application/ld+json",
      "importmap",
      "speculationrules",
    ]) {
      expect(
        fires(id, {}, `<head><script type="${type}">{}</script>${meta}</head>`),
        type,
      ).toBe(false);
    }
    expect(fires(id, {}, `<head><script></script>${meta}</head>`)).toBe(false);
    expect(
      fires(id, {}, `<head>${meta}<script src="/a.js"></script></head>`),
    ).toBe(false);
    expect(fires(id, {}, `<head><script src="/a.js"></script></head>`)).toBe(
      false,
    );
  });
});

describe("linear time on a hostile page", () => {
  it.each(Object.entries(CSP_DEPTH_PATTERNS))(
    "%s stays linear",
    (_name, re) => {
      assertLinear(re);
    },
  );

  const N = 262_144;
  const rep = (unit: string) => unit.repeat(Math.ceil(N / unit.length));
  const policies: Record<string, string> = {
    longSourceList: `script-src ${rep("https://a.example.test ")}`,
    manyDirectives: rep("a-src b; "),
    manyPolicies: rep("script-src 'self',"),
    longHost: `script-src https://${"a".repeat(N)}`,
    noSeparators: "a ".repeat(N / 2),
    longToken: `script-src ${"'".repeat(N)}`,
  };
  const bodies: Record<string, string> = {
    ...SHAPES,
    manyMeta: rep('<meta http-equiv="Content-Security-Policy" content="a"> '),
    manyScripts: rep('<script nonce="a" src="a.js"></script>'),
    manyForms: rep('<form><input type="password"></form>'),
  };

  it.each(Object.entries(policies))(
    "every check, on a %s header",
    (_n, value) => {
      for (const check of checks) {
        const started = performance.now();
        run(check.id, {
          "content-security-policy": value,
          "content-security-policy-report-only": value,
        });
        expect(performance.now() - started, check.id).toBeLessThan(1500);
      }
    },
  );

  it.each(Object.entries(bodies))("every check, on a %s body", (_n, body) => {
    const policy = `script-src 'nonce-${NONCE}' 'strict-dynamic'`;
    for (const check of checks) {
      const started = performance.now();
      run(check.id, csp(policy), body);
      expect(performance.now() - started, check.id).toBeLessThan(1500);
    }
  });
});
