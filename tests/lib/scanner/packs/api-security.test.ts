import { describe, expect, it } from "vitest";
import {
  loadCorpus,
  judgeCase,
  runCase,
  type CorpusCase,
} from "../corpus/_harness";
import { API_SECURITY_PATTERNS, pack } from "@/lib/scanner/packs/api-security";
import { ALWAYS_RUN_CATEGORIES } from "@/lib/scanner/scan-profile";
import { assertLinear } from "../inventory/_assert-linear";

/**
 * The api-security pack over its own corpus cases, with no network: each check
 * must fire on the real thing, say what it saw, and stay quiet on the
 * look-alikes (a key in a header, cursors that are not credentials, sign-in
 * operations that are open on purpose, a docs page quoting a JSONP example).
 */

const cases = loadCorpus().filter((c) => c.id.startsWith("api-security/"));
const byName = (name: string): CorpusCase => {
  const c = cases.find((x) => x.id === `api-security/${name}`);
  if (!c) throw new Error(`no case ${name}`);
  return c;
};
const fired = (name: string, checkId: string) =>
  runCase(byName(name)).fired.find((f) => f.checkId === checkId);

const checks = [...pack.pageChecks, ...pack.pathProbes];
const page = (id: string) => pack.pageChecks.find((c) => c.id === id)!;

describe("api-security corpus", () => {
  it("has a true-positive and a look-alike case", () => {
    expect(cases.filter((c) => c.expect.kind === "true-positive")).not.toEqual(
      [],
    );
    expect(cases.filter((c) => c.expect.kind === "look-alike")).not.toEqual([]);
  });

  for (const c of cases) {
    it(`${c.id} behaves as its expect.json says`, () => {
      const problems = judgeCase(c, runCase(c), new Set(), new Set());
      expect(problems).toEqual([]);
    });
  }
});

describe("api-security evidence", () => {
  it("names the scheme, the parameters and how many operations use them", () => {
    const f = fired(
      "openapi-key-in-query-in-use",
      "api-openapi-credential-sent-in-url",
    );
    expect(f?.evidence).toContain(
      "scheme ApiKeyQuery sends the key as the query parameter key on 3 operations",
    );
    expect(f?.evidence).toContain(
      "api_key is a query parameter of 1 operation",
    );
    expect(f?.evidence).toContain("apikey is a path parameter of 1 operation");
  });

  it("reads Swagger 2.0 securityDefinitions and its password flow", () => {
    const name = "swagger2-key-in-query-and-password-flow";
    expect(
      fired(name, "api-openapi-credential-sent-in-url")?.evidence,
    ).toContain("scheme api_key sends the key as the query parameter api_key");
    expect(
      fired(name, "api-openapi-oauth2-password-flow-declared")?.evidence,
    ).toContain("legacy_oauth");
  });

  it("lists the open writes and leaves out sign-in, sign-up and the webhook", () => {
    const f = fired(
      "openapi-open-writes-beside-secured-ones",
      "api-openapi-write-operations-bypass-security",
    );
    expect(f?.evidence).toContain("2 of its 7 write operations");
    expect(f?.evidence).toContain("DELETE /orders/{id}");
    expect(f?.evidence).toContain("POST /reports");
    expect(f?.evidence).not.toMatch(/login|sign-up|webhooks/);
  });

  it("names the link and the parameter, never the credential", () => {
    const f = fired(
      "next-link-and-link-header-carry-credential",
      "api-response-link-carries-credential",
    );
    expect(f?.evidence).toContain("2 links");
    expect(f?.evidence).toContain("the next field");
    expect(f?.evidence).toContain("access_token (20 characters)");
    expect(f?.evidence).toContain("the Link header (rel next)");
    expect(f?.evidence).toContain("api_key (20 characters)");
    expect(f?.evidence).not.toMatch(/demo\w{6}/);
    expect(f?.excerpt ?? "").not.toMatch(/demo\w{6}/);
  });

  it("names each link that leaves https for http", () => {
    const f = fired(
      "pagination-links-over-http",
      "api-pagination-links-downgrade-to-http",
    );
    expect(f?.evidence).toContain("2 links");
    expect(f?.evidence).toContain("the Link header (rel next)");
    expect(f?.evidence).toContain("the next_page_url field");
  });

  it("names the URL that answered with the callback", () => {
    const f = fired(
      "jsonp-callback-reflected",
      "api-jsonp-callback-reflected-at-path",
    );
    expect(f?.evidence).toContain(
      "https://api.example.test/api?callback=vrjsonp",
    );
  });
});

describe("page-data-holds-account-secret evidence", () => {
  it("names the framework and the field, never the value", () => {
    const f = fired(
      "next-flight-data-with-password",
      "page-data-holds-account-secret",
    );
    expect(f?.evidence).toContain("Next.js");
    expect(f?.evidence).toContain("user.password");
    expect(JSON.stringify(f)).not.toContain("Winter");
  });
});

describe("api-security pack declarations", () => {
  it("builds eight checks", () => {
    expect(checks).toHaveLength(8);
    expect(new Set(checks.map((c) => c.id)).size).toBe(8);
  });

  it("sends only GET and leaves quick scans alone", () => {
    for (const p of pack.pathProbes) {
      expect(p.method).toBe("GET");
      expect(p.scanTier).toBe("deep");
    }
  });

  it("runs on every API profile: the api category, never marked browser-only", () => {
    expect(ALWAYS_RUN_CATEGORIES).toContain("api");
    for (const c of checks)
      expect(c.category as string, c.id).toBe(
        // The one that reads a page's own data has no work on an API answer.
        c.id === "page-data-holds-account-secret" ? "secrets-extended" : "api",
      );
  });

  it("states a class, a CWE and OWASP, an explanation and fix steps for each", () => {
    for (const c of checks) {
      expect(c.evidenceClass, c.id).toBeTruthy();
      expect(c.evidenceNote ?? "", c.id).not.toBe("");
      expect(c.cwe, c.id).toMatch(/^CWE-\d+$/);
      expect(c.owasp ?? "", c.id).toMatch(/^A\d\d:2021$/);
      expect(c.fixSteps.length, c.id).toBeGreaterThan(0);
      expect(c.codeExamples.length, c.id).toBeGreaterThan(0);
      expect(c.references.length, c.id).toBeGreaterThan(0);
      const seo = c.seoDescription ?? "";
      expect(seo.length, c.id).toBeGreaterThanOrEqual(90);
      expect(seo.length, c.id).toBeLessThanOrEqual(150);
    }
  });

  it("writes no em dash, en dash or middle dot", () => {
    for (const c of checks) {
      const text = JSON.stringify([
        c.title,
        c.description,
        c.riskImpact,
        c.explanation,
        c.fixSteps,
        c.evidenceNote,
        c.seoDescription,
      ]);
      expect(text, c.id).not.toMatch(/[—–·]/);
    }
  });
});

describe("api-security patterns", () => {
  it("runs in linear time on adversarial input", () => {
    for (const re of API_SECURITY_PATTERNS) assertLinear(re);
  });
});

describe("api-security edge cases", () => {
  const ctxFor = (body: string, url = "https://api.example.test/v1/items") =>
    ({
      url,
      body,
      hostname: new URL(url).hostname,
      isHttps: url.startsWith("https:"),
      headers: new Headers(),
    }) as unknown as Parameters<(typeof pack.pageChecks)[number]["run"]>[0];

  it("counts a token parameter as a credential only when it holds a JWT", () => {
    const run = page("api-response-link-carries-credential").run;
    // Built from pieces: a whole token-shaped string is what the secret scanners refuse to commit.
    const jwt = [
      "eyJhbGciOiJIUzI1NiJ9",
      "eyJzdWIiOiIxMjM0NSJ9",
      "c2lnbmF0dXJl",
    ].join(".");
    const next = (token: string) =>
      JSON.stringify({
        next: `https://api.example.test/v1/items?token=${token}`,
      });
    expect(run(ctxFor(next(jwt)))).toMatchObject({
      evidence: expect.stringContaining(
        "token (" + jwt.length + " characters)",
      ),
    });
    expect(run(ctxFor(next("a".repeat(40))))).toBeNull();
  });

  it("ignores a placeholder and a short value", () => {
    const run = page("api-response-link-carries-credential").run;
    const next = (q: string) =>
      JSON.stringify({ next: `https://api.example.test/v1/items?${q}` });
    expect(run(ctxFor(next("api_key=YOUR_API_KEY_HERE")))).toBeNull();
    expect(run(ctxFor(next("api_key=short")))).toBeNull();
    expect(run(ctxFor(next("api_key={{key}}")))).toBeNull();
  });

  it("keeps the scanned address's own query, where the key came from, out of the evidence", () => {
    const run = page("api-response-link-carries-credential").run;
    const hit = run(
      ctxFor(
        JSON.stringify({
          next: "https://api.example.test/v1/items?api_key=demo0123456789abcdef&page=2",
        }),
        "https://api.example.test/v1/items?api_key=demo0123456789abcdef",
      ),
    );
    expect(hit).not.toBeNull();
    expect(JSON.stringify(hit)).not.toContain("demo0123456789abcdef");
  });

  it("reports a password in the address of a link", () => {
    const run = page("api-response-link-carries-credential").run;
    const hit = run(
      ctxFor(
        JSON.stringify({
          next: "https://user:hunter2pass@api.example.test/v1/items",
        }),
      ),
    );
    expect(hit).toMatchObject({
      evidence: expect.stringContaining(
        "a password in the address (11 characters)",
      ),
    });
  });

  it("reads a HAL link written as an object with an href", () => {
    const run = page("api-pagination-links-downgrade-to-http").run;
    const hit = run(
      ctxFor(
        JSON.stringify({
          _links: { next: { href: "http://api.example.test/v1/items?page=2" } },
        }),
      ),
    );
    expect(hit).not.toBeNull();
  });

  it("does not flag a downgrade on a page that was not served over https", () => {
    const run = page("api-pagination-links-downgrade-to-http").run;
    const body = JSON.stringify({
      next: "http://api.example.test/v1/items?page=2",
    });
    expect(run(ctxFor(body, "http://api.example.test/v1/items"))).toBeNull();
  });

  it("does not read a document that is not an OpenAPI one", () => {
    for (const id of [
      "api-openapi-credential-sent-in-url",
      "api-openapi-write-operations-bypass-security",
      "api-openapi-oauth2-password-flow-declared",
    ]) {
      expect(page(id).run(ctxFor('{"paths":{"/a":{}}}')), id).toBeNull();
      expect(
        page(id).run(ctxFor('<html>"paths" apiKey query</html>')),
        id,
      ).toBeNull();
      expect(page(id).run(ctxFor('{ "paths": not json')), id).toBeNull();
    }
  });

  it("resolves a shared parameter by $ref", () => {
    const doc = {
      openapi: "3.0.3",
      paths: {
        "/a": {
          get: { parameters: [{ $ref: "#/components/parameters/Key" }] },
        },
      },
      components: {
        parameters: {
          Key: { name: "api_key", in: "query", schema: { type: "string" } },
        },
      },
    };
    expect(
      page("api-openapi-credential-sent-in-url").run(
        ctxFor(JSON.stringify(doc)),
      ),
    ).toMatchObject({
      evidence: expect.stringContaining("api_key is a query parameter"),
    });
  });

  it("only takes an answer that is a call to the probe's own callback name", () => {
    const probe = pack.pathProbes[0]!;
    const answer = (body: string, status = 200) => ({
      url: "https://api.example.test/api?callback=vrjsonp",
      status,
      headers: new Headers({ "content-type": "application/javascript" }),
      bytes: new Uint8Array(),
      body,
    });
    expect(probe.verify(answer('/**/vrjsonp({"a":1});'), null)).not.toBeNull();
    expect(
      probe.verify(
        answer('typeof vrjsonp === "function" && vrjsonp({"a":1})'),
        null,
      ),
    ).not.toBeNull();
    expect(probe.verify(answer('other({"a":1});'), null)).toBeNull();
    expect(probe.verify(answer('vrjsonp({"a":1}) then more'), null)).toBeNull();
    expect(probe.verify(answer('vrjsonp({"a":1});', 404), null)).toBeNull();
  });
});
