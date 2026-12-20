import { describe, expect, it } from "vitest";
import {
  loadCorpus,
  judgeCase,
  runCase,
  type CorpusCase,
} from "../corpus/_harness";
import { AUTH_SURFACE_PATTERNS, pack } from "@/lib/scanner/packs/auth-surface";
import { PACKS } from "@/lib/scanner/packs";
import { buildPageContext } from "@/lib/scanner/page-context";
import { assertLinear } from "../inventory/_assert-linear";
import type { ProbeResponse } from "@/lib/scanner/packs/types";
import type { CheckHit } from "@/lib/scanner/check-types";

/**
 * The auth-surface pack over its own corpus cases, with no network: each check
 * fires on the real thing, says what it saw without printing a secret, and
 * stays quiet on what only resembles it (a correct key set, a current server,
 * a tutorial whose links are templates, a single-page app that answers every
 * path).
 */

const cases = loadCorpus().filter((c) => c.id.startsWith("auth-surface/"));
const byName = (name: string): CorpusCase => {
  const c = cases.find((x) => x.id === `auth-surface/${name}`);
  if (!c) throw new Error(`no case ${name}`);
  return c;
};
const fired = (name: string, checkId: string) =>
  runCase(byName(name)).fired.find((f) => f.checkId === checkId);

const checks = [...pack.pageChecks, ...pack.pathProbes];
const probe = (id: string) => pack.pathProbes.find((p) => p.id === id)!;
const page = (id: string) => pack.pageChecks.find((p) => p.id === id)!;

const answer = (
  url: string,
  doc: unknown,
  contentType = "application/json",
): ProbeResponse => ({
  url,
  status: 200,
  headers: new Headers({ "content-type": contentType }),
  bytes: new Uint8Array(),
  body: typeof doc === "string" ? doc : JSON.stringify(doc),
});

const discoveryDoc = (extra: Record<string, unknown>) => ({
  issuer: "https://login.example.test",
  authorization_endpoint: "https://login.example.test/authorize",
  token_endpoint: "https://login.example.test/token",
  jwks_uri: "https://login.example.test/jwks.json",
  ...extra,
});

const pageOf = (links: string[]) =>
  buildPageContext(
    "https://app.example.test/login",
    new Headers({ "content-type": "text/html" }),
    `<html><body>${links.map((h) => `<a href="${h}">x</a>`).join("")}</body></html>`,
  );

describe("auth-surface corpus", () => {
  it("has a true-positive and a look-alike case", () => {
    expect(cases.filter((c) => c.expect.kind === "true-positive")).not.toEqual(
      [],
    );
    expect(cases.filter((c) => c.expect.kind === "look-alike")).not.toEqual([]);
  });

  for (const c of cases) {
    it(`${c.id} behaves as its expect.json says`, () => {
      expect(judgeCase(c, runCase(c), new Set(), new Set())).toEqual([]);
    });
  }
});

describe("auth-surface evidence", () => {
  it("names the key and the members, never a value", () => {
    const f = fired(
      "jwks-with-private-members",
      "auth-jwks-private-key-published",
    );
    expect(f?.evidence).toContain(
      '"signing-2026-01" (RSA: d, p, q, dp, dq, qi)',
    );
    expect(f?.evidence).toContain("1 of its 2 keys");
    expect(f?.evidence).not.toMatch(/fake-/);
    expect(f?.excerpt ?? "").not.toMatch(/fake-/);
  });

  it("names the secret member of a symmetric key", () => {
    expect(
      fired("jwks-with-symmetric-secret", "auth-jwks-private-key-published")
        ?.evidence,
    ).toContain("(oct: k)");
  });

  it("measures the modulus", () => {
    expect(
      fired("jwks-rsa-1024-bit-key", "auth-jwks-rsa-key-too-short")?.evidence,
    ).toContain('"legacy-1024" is 1024 bits');
  });

  it("says what the discovery document lists", () => {
    const c = "oidc-discovery-risky-settings";
    expect(fired(c, "auth-oidc-discovery-alg-none")?.evidence).toContain(
      "declared: RS256, none",
    );
    expect(fired(c, "auth-oidc-discovery-implicit-grant")?.evidence).toContain(
      'response type "token id_token"',
    );
    expect(
      fired(c, "auth-oidc-discovery-cleartext-endpoint")?.evidence,
    ).toContain("token_endpoint: http://login.example.test/token");
    expect(fired(c, "auth-oidc-discovery-password-grant")?.evidence).toContain(
      "password",
    );
    expect(fired(c, "auth-oidc-discovery-pkce-plain-only")?.evidence).toContain(
      "plain, without S256",
    );
  });

  it("names the weak setting on each sign-in link and hides the secret", () => {
    const c = "sign-in-links-risky";
    expect(fired(c, "auth-oauth-link-implicit-flow")?.evidence).toContain(
      "response_type=token at https://auth.example.test/oauth2/authorize",
    );
    expect(
      fired(c, "auth-oauth-link-redirect-uri-cleartext")?.evidence,
    ).toContain("http://app.example.test/cb");
    expect(fired(c, "auth-oauth-link-pkce-plain")?.evidence).toContain(
      "code_challenge_method=plain",
    );
    const secret = fired(c, "auth-oauth-link-client-secret");
    expect(secret?.evidence).toContain("client_secret parameter");
    expect(secret?.evidence).not.toMatch(/fake-/);
    expect(secret?.excerpt).toContain("client_secret=REDACTED");
    expect(secret?.excerpt ?? "").not.toMatch(/fake-/);
  });
});

describe("auth-surface pack declarations", () => {
  it("builds eleven checks, seven probes and four page checks", () => {
    expect(checks).toHaveLength(11);
    expect(new Set(checks.map((c) => c.id)).size).toBe(11);
    expect(pack.pathProbes).toHaveLength(7);
    expect(pack.pageChecks).toHaveLength(4);
    for (const list of [pack.tlsChecks, pack.dnsChecks, pack.referenced])
      expect(list).toEqual([]);
  });

  it("is registered with the other packs", () => {
    expect(PACKS).toContain(pack);
  });

  it("sends only GET, with at most four quick probes and none for a body", () => {
    const quick = pack.pathProbes.filter((p) => p.scanTier === "quick");
    expect(quick.map((p) => p.id)).toEqual(["auth-jwks-private-key-published"]);
    expect(quick.flatMap((p) => [...p.paths]).length).toBeLessThanOrEqual(4);
    for (const p of pack.pathProbes) {
      expect(p.method).toBe("GET");
      for (const path of p.paths) expect(path).toMatch(/^\//);
    }
  });

  it("states a class, a CWE, OWASP, an explanation and fix steps for each", () => {
    for (const c of checks) {
      expect(c.id, c.id).toMatch(/^auth-[a-z0-9-]+$/);
      expect(c.category as string, c.id).toBe("api");
      expect(c.evidenceClass, c.id).toBeTruthy();
      expect(c.evidenceNote ?? "", c.id).not.toBe("");
      expect(c.cwe, c.id).toMatch(/^CWE-\d+$/);
      expect(c.owasp, c.id).toMatch(/^A\d\d:2021$/);
      expect(c.fixSteps.length, c.id).toBeGreaterThanOrEqual(3);
      expect(c.codeExamples.length, c.id).toBeGreaterThan(0);
      expect(c.references.length, c.id).toBeGreaterThanOrEqual(2);
      for (const ref of c.references) expect(ref).toMatch(/^https:\/\//);
      const seo = c.seoDescription ?? "";
      expect(seo.length, c.id).toBeGreaterThanOrEqual(90);
      expect(seo.length, c.id).toBeLessThanOrEqual(150);
    }
  });

  it("calls the key set proof and the rest observed", () => {
    for (const c of checks)
      expect(c.evidenceClass, c.id).toBe(
        c.id === "auth-jwks-private-key-published" ? "proof" : "observed",
      );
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
        c.codeExamples,
      ]);
      expect(text, c.id).not.toMatch(/[—–·]/);
    }
  });

  it("shares a dedupe group only where it is a deeper version of a legacy check", () => {
    const groups = Object.fromEntries(
      checks.filter((c) => c.dedupeGroup).map((c) => [c.id, c.dedupeGroup]),
    );
    expect(groups).toEqual({
      "auth-oidc-discovery-alg-none": "oidc-discovery-alg-none",
      "auth-oidc-discovery-implicit-grant": "oidc-discovery-implicit-grant",
      "auth-oauth-link-implicit-flow": "oauth-implicit-flow-request",
      "auth-oauth-link-redirect-uri-cleartext": "oauth-redirect-uri-cleartext",
    });
  });
});

describe("auth-surface patterns and time", () => {
  it("runs in linear time on adversarial input", () => {
    for (const re of AUTH_SURFACE_PATTERNS) assertLinear(re);
  });

  it("reads a page of 256 KB of sign-in links in a fraction of a second", () => {
    const link =
      '<a href="https://auth.example.test/authorize?response_type=token&client_id=a1&redirect_uri=http://x.test/cb">x</a>';
    const body = link.repeat(Math.floor(262_144 / link.length));
    const ctx = buildPageContext(
      "https://app.example.test/",
      new Headers({ "content-type": "text/html" }),
      body,
    );
    const start = performance.now();
    for (const c of pack.pageChecks) c.run(ctx);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("auth-surface key set edge cases", () => {
  const priv = probe("auth-jwks-private-key-published");
  const short = probe("auth-jwks-rsa-key-too-short");
  const url = "https://accounts.example.test/jwks.json";

  it("ignores a key set that is public only, an HTML page and a non-200", () => {
    const publicSet = { keys: [{ kty: "EC", crv: "P-256", x: "a", y: "b" }] };
    expect(priv.verify(answer(url, publicSet), null)).toBeNull();
    expect(
      priv.verify(answer(url, "<html>jwks</html>", "text/html"), null),
    ).toBeNull();
    expect(
      priv.verify(
        {
          ...answer(url, { keys: [{ kty: "oct", k: "x".repeat(32) }] }),
          status: 404,
        },
        null,
      ),
    ).toBeNull();
  });

  it("ignores a private member that is too short to be key material", () => {
    expect(
      priv.verify(answer(url, { keys: [{ kty: "EC", d: "abc" }] }), null),
    ).toBeNull();
  });

  it("reads an EC key with d as private", () => {
    const hit = priv.verify(
      answer(url, { keys: [{ kty: "EC", kid: "e1", d: "d".repeat(43) }] }),
      null,
    );
    expect(hit?.evidence).toContain('"e1" (EC: d)');
  });

  it("measures the modulus without counting leading zero bytes", () => {
    // 0x00 then 0x80 then 126 more bytes: 1024 bits once the zero is dropped.
    const bytes = new Uint8Array(129);
    bytes[1] = 0x80;
    const n = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    const hit = short.verify(
      answer(url, { keys: [{ kty: "RSA", n, e: "AQAB" }] }),
      null,
    );
    expect(hit?.evidence).toContain("is 1024 bits");
    expect(hit?.severity).toBeUndefined();
  });

  it("rates a key under 1024 bits high and leaves a 2048-bit key alone", () => {
    const toN = (len: number) =>
      btoa(
        String.fromCharCode(0x80, ...Array.from({ length: len - 1 }, () => 1)),
      )
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    const weak = short.verify(
      answer(url, { keys: [{ kty: "RSA", n: toN(64) }] }),
      null,
    );
    expect(weak?.evidence).toContain("is 512 bits");
    expect(weak?.severity).toBe("high");
    expect(
      short.verify(answer(url, { keys: [{ kty: "RSA", n: toN(256) }] }), null),
    ).toBeNull();
  });

  it("treats a modulus under 256 bits and a malformed one as not a key", () => {
    for (const n of ["AQAB", "not base64 !!", ""])
      expect(
        short.verify(answer(url, { keys: [{ kty: "RSA", n }] }), null),
      ).toBeNull();
  });
});

describe("auth-surface discovery edge cases", () => {
  const url = "https://login.example.test/.well-known/openid-configuration";
  const alg = probe("auth-oidc-discovery-alg-none");

  it("needs an issuer and an endpoint to call a document server metadata", () => {
    const body = { id_token_signing_alg_values_supported: ["none"] };
    expect(alg.verify(answer(url, body), null)).toBeNull();
    expect(
      alg.verify(answer(url, { issuer: "https://x.test", ...body }), null),
    ).toBeNull();
  });

  it("rates none high when an ID token comes from the authorization endpoint, medium when only code is offered", () => {
    const withIdToken = alg.verify(
      answer(
        url,
        discoveryDoc({
          id_token_signing_alg_values_supported: ["RS256", "none"],
          response_types_supported: ["code id_token"],
        }),
      ),
      null,
    );
    expect(withIdToken?.severity).toBeUndefined();
    expect(withIdToken?.evidence).toContain(
      "advertises a response type that returns an ID token",
    );
    const codeOnly = alg.verify(
      answer(
        url,
        discoveryDoc({
          id_token_signing_alg_values_supported: ["none"],
          response_types_supported: ["code"],
        }),
      ),
      null,
    );
    expect(codeOnly?.severity).toBe("medium");
  });

  it("reads the implicit grant from the grant types alone", () => {
    const hit = probe("auth-oidc-discovery-implicit-grant").verify(
      answer(url, discoveryDoc({ grant_types_supported: ["implicit"] })),
      null,
    );
    expect(hit?.evidence).toContain('grant type "implicit"');
  });

  it("does not call a code id_token response type the implicit grant", () => {
    expect(
      probe("auth-oidc-discovery-implicit-grant").verify(
        answer(
          url,
          discoveryDoc({
            response_types_supported: ["code", "code token", "id_token"],
          }),
        ),
        null,
      ),
    ).toBeNull();
  });

  it("accepts plain beside S256 and a missing list", () => {
    const plain = probe("auth-oidc-discovery-pkce-plain-only");
    expect(
      plain.verify(
        answer(
          url,
          discoveryDoc({ code_challenge_methods_supported: ["S256", "plain"] }),
        ),
        null,
      ),
    ).toBeNull();
    expect(plain.verify(answer(url, discoveryDoc({})), null)).toBeNull();
  });

  it("reports an http jwks_uri and skips every loopback form", () => {
    const clear = probe("auth-oidc-discovery-cleartext-endpoint");
    const hit = clear.verify(
      answer(url, discoveryDoc({ jwks_uri: "http://keys.example.test/jwks" })),
      null,
    );
    expect(hit?.evidence).toContain("jwks_uri: http://keys.example.test/jwks");
    for (const host of ["localhost", "127.0.0.1", "[::1]", "dev.localhost"])
      expect(
        clear.verify(
          answer(
            url,
            discoveryDoc({ userinfo_endpoint: `http://${host}:8080/u` }),
          ),
          null,
        ),
      ).toBeNull();
  });

  it("ignores an HTML page and a non-JSON body", () => {
    const hit = alg.verify(answer(url, "<html>none</html>", "text/html"), null);
    expect(hit).toBeNull();
    expect(alg.verify(answer(url, "not json"), null)).toBeNull();
  });
});

describe("auth-surface link edge cases", () => {
  const base = "https://auth.example.test/authorize?client_id=real-id-91";

  it("reads response types written with a space or a plus", () => {
    const implicit = page("auth-oauth-link-implicit-flow");
    for (const type of ["id_token%20token", "id_token+token", "token"])
      expect(
        implicit.run(pageOf([`${base}&response_type=${type}`])),
        type,
      ).not.toBeNull();
    expect(
      (implicit.run(pageOf([`${base}&response_type=token`])) as CheckHit | null)
        ?.evidence,
    ).toContain("1 link on the page starts a sign-in");
    expect(
      implicit.run(pageOf([`${base}&response_type=code%20token`])),
    ).toBeNull();
    expect(implicit.run(pageOf([`${base}&response_type=id_token`]))).toBeNull();
  });

  it("needs a real client_id and an authorization endpoint path", () => {
    const implicit = page("auth-oauth-link-implicit-flow");
    expect(
      implicit.run(
        pageOf([
          "https://auth.example.test/authorize?response_type=token&client_id=YOUR_CLIENT_ID",
          "https://auth.example.test/authorize?response_type=token",
          "https://auth.example.test/search?response_type=token&client_id=real-id-91",
        ]),
      ),
    ).toBeNull();
  });

  it("reads links on other providers' paths and relative links", () => {
    const implicit = page("auth-oauth-link-implicit-flow");
    expect(
      implicit.run(
        pageOf([
          "https://accounts.example.test/o/oauth2/v2/auth?response_type=token&client_id=c1",
        ]),
      ),
    ).not.toBeNull();
    expect(
      implicit.run(
        pageOf(["/connect/authorize?response_type=token&client_id=c1"]),
      ),
    ).not.toBeNull();
  });

  it("allows a loopback redirect_uri and flags another http host", () => {
    const redirect = page("auth-oauth-link-redirect-uri-cleartext");
    expect(
      redirect.run(
        pageOf([
          `${base}&response_type=code&redirect_uri=http%3A%2F%2Flocalhost%3A9%2Fcb`,
        ]),
      ),
    ).toBeNull();
    expect(
      redirect.run(
        pageOf([
          `${base}&response_type=code&redirect_uri=http%3A%2F%2Fapp.example.test%2Fcb`,
        ]),
      ),
    ).not.toBeNull();
  });

  it("needs a challenge beside the plain method and a secret that is not a placeholder", () => {
    const plain = page("auth-oauth-link-pkce-plain");
    expect(
      plain.run(
        pageOf([`${base}&response_type=code&code_challenge_method=plain`]),
      ),
    ).toBeNull();
    const secret = page("auth-oauth-link-client-secret");
    for (const v of ["short", "YOUR_CLIENT_SECRET", "%7Bsecret%7D"])
      expect(
        secret.run(pageOf([`${base}&response_type=code&client_secret=${v}`])),
        v,
      ).toBeNull();
  });

  it("reads nothing from a page that is not HTML", () => {
    const ctx = buildPageContext(
      "https://app.example.test/x.json",
      new Headers({ "content-type": "application/json" }),
      `<a href="${base}&response_type=token">x</a>`,
    );
    expect(page("auth-oauth-link-implicit-flow").run(ctx)).toBeNull();
  });
});
