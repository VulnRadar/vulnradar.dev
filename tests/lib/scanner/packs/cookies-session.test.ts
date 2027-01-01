import { createHash, createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  COOKIE_PACK_CRYPTO,
  COOKIE_SESSION_PATTERNS,
  pack,
} from "@/lib/scanner/packs/cookies-session";
import { CLASS_RANGE } from "@/lib/scanner/evidence-class";
import { buildPageContext } from "@/lib/scanner/page-context";
import { CHECK_IDS, loadCorpus, runCase } from "../corpus/_harness";
import { SHAPES, assertLinear } from "../inventory/_assert-linear";

const checks = pack.pageChecks;
const ids = checks.map((c) => c.id);

const corpus = loadCorpus().filter((c) => c.id.startsWith("cookies-session/"));

const FLAGS = "Path=/; Secure; HttpOnly; SameSite=Lax";
function run(
  id: string,
  cookies: string[],
  body = "<html><body></body></html>",
) {
  const headers = new Headers({ "content-type": "text/html" });
  for (const c of cookies)
    headers.append("set-cookie", c.includes(";") ? c : `${c}; ${FLAGS}`);
  const check = checks.find((c) => c.id === id)!;
  return check.run(
    buildPageContext("https://app.example.test/account", headers, body),
  );
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const hm = (alg: string, key: string | Buffer, msg: string | Buffer) =>
  createHmac(alg, key).update(msg).digest();

describe("the cookies-session pack", () => {
  it("declares 15 page checks, once each, and nothing of the other kinds", () => {
    expect(checks).toHaveLength(15);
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
      expect(check.category).toBe(
        check.id === "aspnet-viewstate-readable-strings"
          ? "information-disclosure"
          : "cookies",
      );
      const [low, high] = CLASS_RANGE[check.evidenceClass];
      if (check.confidence !== undefined) {
        expect(check.confidence).toBeGreaterThanOrEqual(low);
        expect(check.confidence).toBeLessThanOrEqual(high);
      }
      // A signature that verifies is the only thing here that may claim proof.
      if (check.evidenceClass === "proof") {
        expect(check.id).toMatch(/default-secret$/);
        expect(check.severity).toBe("critical");
      }
      expect(check.evidenceNote?.endsWith(".")).toBe(true);
      expect(check.cwe).toMatch(/^CWE-\d+$/);
      expect(check.owasp).toMatch(/^A\d{2}:2021$/);
      expect(check.fixSteps.length).toBeGreaterThanOrEqual(2);
      expect(check.codeExamples.length).toBeGreaterThanOrEqual(1);
      expect(check.references.length).toBeGreaterThanOrEqual(2);
      for (const ref of check.references) expect(ref).toMatch(/^https:\/\//);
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
});

describe("the digests written for this pack", () => {
  const { md5, sha1, sha256, hmac } = COOKIE_PACK_CRYPTO;
  const lengths = [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000];
  const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

  it.each(lengths)("match node:crypto for %i bytes", (n) => {
    const data = randomBytes(n);
    expect(hex(md5(data))).toBe(createHash("md5").update(data).digest("hex"));
    expect(hex(sha1(data))).toBe(createHash("sha1").update(data).digest("hex"));
    expect(hex(sha256(data))).toBe(
      createHash("sha256").update(data).digest("hex"),
    );
  });

  it.each([0, 5, 64, 65, 200])(
    "HMAC matches node:crypto for a %i byte key",
    (k) => {
      const key = randomBytes(k);
      const msg = randomBytes(77);
      expect(hex(hmac(sha1, key, msg))).toBe(
        hm("sha1", key, msg).toString("hex"),
      );
      expect(hex(hmac(sha256, key, msg))).toBe(
        hm("sha256", key, msg).toString("hex"),
      );
    },
  );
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

  // What each finding has to name, so it says what was seen.
  const NAMES: Record<string, RegExp> = {
    "session-cookie-flask-default-secret":
      /"session" cookie verifies with a secret from the public list of defaults \(6 characters\)/,
    "session-cookie-django-default-secret":
      /"sessionid" cookie verifies with .*\(8 characters\)/,
    "session-cookie-express-cookie-session-default-secret":
      /\.sig cookie beside "session" verifies with .*\(6 characters\)/,
    "session-cookie-express-session-default-secret":
      /"connect\.sid" cookie verifies with .*\(12 characters\)/,
    "session-cookie-jwt-default-secret":
      /HS256 signature on the "access_token" cookie verifies with .*\(19 characters\)/,
    "session-cookie-jwt-lifetime-over-30-days":
      /"auth_token" cookie holds a JWT issued for 365 days/,
    "session-cookie-unsigned-json-privilege-claim":
      /"(?:user_info" cookie holds a readable claim, isAdmin, role|is_admin" cookie holds a readable claim, is_admin)/,
    "session-cookie-max-age-over-30-days": /Max-Age=7776000, 90 days/,
    "session-cookie-short-id": /"PHPSESSID" cookie holds a 7 character value/,
    "session-cookie-hash-of-guessable-value":
      /"sessionid" cookie is the MD5 hash of a number under 2001/,
    "cookie-named-password-holds-value":
      /"password" cookie is set with a 11 character value/,
    "session-cookie-serialized-object":
      /"user_state" cookie holds a Java serialized object/,
    "session-cookie-rails-marshal-signed":
      /"_shop_session" cookie is a Ruby Marshal dump/,
    "aspnet-viewstate-readable-strings":
      /holds 2 readable strings, for example "ctl00_MainContent_gvOrders"/,
    "jsessionid-path-parameter-in-page-links":
      /1 link on the page carries a ;jsessionid= path parameter/,
  };

  it("names the thing seen in every finding, and never a cookie value or a secret", () => {
    const seen = new Set<string>();
    for (const c of corpus.filter((x) => x.expect.kind === "true-positive")) {
      for (const f of runCase(c).fired) {
        if (!ids.includes(f.checkId)) continue;
        seen.add(f.checkId);
        const want = NAMES[f.checkId]!;
        expect(f.evidence, `${c.id} ${f.checkId}`).toMatch(want);
        for (const secret of [
          "keyboard cat",
          "your-256-bit-secret",
          "changeme",
        ])
          expect(f.evidence).not.toContain(secret);
        for (const value of [
          "2TYydTDEZioZqJ",
          "node01x7k2q9m4w8r3t6y5c0v1b2n8z",
          "Tr0ub4dor3x",
          "eyJ1c2VyX2lk",
        ])
          expect(f.evidence).not.toContain(value);
        if (f.excerpt) {
          expect(f.excerpt).not.toContain("Tr0ub4dor3x");
          expect(f.excerpt).not.toContain("node01x7k2q9m4w8r3t6y5c0v1b2n8z");
        }
      }
    }
    expect([...seen].sort()).toEqual([...ids].sort());
  });
});

describe("signatures", () => {
  it("accepts the real library's output for Flask and Django, and rejects another key", () => {
    // Made with itsdangerous 2.2.0 and Django 4.2 (see the corpus cases).
    expect(
      run("session-cookie-flask-default-secret", [
        "session=eyJ1c2VyX2lkIjo0MiwiY3NyZiI6IngifQ.aye7iQ.2TYydTDEZioZqJ_1BPDgN6P_jQo",
      ]),
    ).not.toBeNull();
    expect(
      run("session-cookie-flask-default-secret", [
        "session=eyJ1c2VyX2lkIjo0MiwiY3NyZiI6IngifQ.aye7iQ.01pydXPrZQYztKSTFZff16CowTI",
      ]),
    ).toBeNull();
    expect(
      run("session-cookie-django-default-secret", [
        "sessionid=eyJfYXV0aF91c2VyX2lkIjoiNyJ9:1xfF4E:-BWt8sNfeZkeHsMn4gNhr8nIHzQHmDMzcEmWgyity_A",
      ]),
    ).not.toBeNull();
    expect(
      run("session-cookie-django-default-secret", [
        "sessionid=eyJfYXV0aF91c2VyX2lkIjoiNyJ9:1xfF4E:iYPhHuFyi0vXTr-Zxh5hEEVOslNZNJ3-_rk_u_orS_w",
      ]),
    ).toBeNull();
  });

  it("finds every secret on the list for each scheme, not only the first", () => {
    for (const secret of [
      "secret",
      "keyboard cat",
      "your-256-bit-secret",
      "123456",
    ]) {
      const flask = (() => {
        const payload = b64u('{"u":1}');
        const signed = `${payload}.aye7iQ`;
        const key = hm("sha1", secret, "cookie-session");
        return `${signed}.${b64u(hm("sha1", key, signed))}`;
      })();
      expect(
        run("session-cookie-flask-default-secret", [`session=${flask}`]),
        secret,
      ).not.toBeNull();

      const sid = "Zq81LmT3xV0bYpR7";
      const es = `s:${sid}.${hm("sha256", secret, sid).toString("base64").replace(/=+$/, "")}`;
      expect(
        run("session-cookie-express-session-default-secret", [
          `sid=${encodeURIComponent(es)}`,
        ]),
        secret,
      ).not.toBeNull();

      const h = b64u('{"alg":"HS256"}');
      const p = b64u('{"sub":"1"}');
      expect(
        run("session-cookie-jwt-default-secret", [
          `token=${h}.${p}.${b64u(hm("sha256", secret, `${h}.${p}`))}`,
        ]),
        secret,
      ).not.toBeNull();
    }
  });

  it("reads a quoted cookie value, and a percent-encoded Django one", () => {
    const value =
      "eyJ1c2VyX2lkIjo0MiwiY3NyZiI6IngifQ.aye7iQ.2TYydTDEZioZqJ_1BPDgN6P_jQo";
    expect(
      run("session-cookie-flask-default-secret", [`session="${value}"`]),
    ).not.toBeNull();
    const django =
      "eyJfYXV0aF91c2VyX2lkIjoiNyJ9:1xfF4E:-BWt8sNfeZkeHsMn4gNhr8nIHzQHmDMzcEmWgyity_A";
    expect(
      run("session-cookie-django-default-secret", [
        `sessionid=${encodeURIComponent(django)}`,
      ]),
    ).not.toBeNull();
  });

  it("only reads HS256 for the JWT secret, and needs the .sig cookie for cookie-session", () => {
    const h = b64u('{"alg":"HS512"}');
    const p = b64u('{"sub":"1"}');
    expect(
      run("session-cookie-jwt-default-secret", [
        `t=${h}.${p}.${b64u(hm("sha256", "secret", `${h}.${p}`))}`,
      ]),
    ).toBeNull();
    const value = Buffer.from('{"a":1}').toString("base64");
    const sig = b64u(hm("sha1", "secret", `session=${value}`));
    expect(
      run("session-cookie-express-cookie-session-default-secret", [
        `session=${value}`,
      ]),
    ).toBeNull();
    expect(
      run("session-cookie-express-cookie-session-default-secret", [
        `session=${value}`,
        `session.sig=${sig}`,
      ]),
    ).not.toBeNull();
  });
});

describe("what a value check leaves alone", () => {
  const json = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString("base64");

  it("does not read a cookie that has a signature cookie beside it", () => {
    const value = json({ isAdmin: true });
    expect(
      run("session-cookie-unsigned-json-privilege-claim", [`user=${value}`]),
    ).not.toBeNull();
    expect(
      run("session-cookie-unsigned-json-privilege-claim", [
        `user=${value}`,
        `user.sig=${"A".repeat(27)}`,
      ]),
    ).toBeNull();
  });

  it("wants a login-like name for a role, but not for an admin flag", () => {
    const role = json({ role: "viewer" });
    expect(
      run("session-cookie-unsigned-json-privilege-claim", [`ui=${role}`]),
    ).toBeNull();
    expect(
      run("session-cookie-unsigned-json-privilege-claim", [`account=${role}`]),
    ).not.toBeNull();
    expect(
      run("session-cookie-unsigned-json-privilege-claim", [
        `ui=${json({ is_admin: 0 })}`,
      ]),
    ).not.toBeNull();
    expect(
      run("session-cookie-unsigned-json-privilege-claim", [
        `ui=${json({ admin: "yes please" })}`,
      ]),
    ).toBeNull();
  });

  it("reads a cookie that is the claim itself", () => {
    const id = "session-cookie-unsigned-json-privilege-claim";
    for (const c of [
      "is_admin=false",
      "admin=0",
      "role=guest",
      "user_role=admin",
    ])
      expect(run(id, [c]), c).not.toBeNull();
    for (const c of [
      "admin=dark",
      "role=main",
      "theme=user",
      "is_admin=0; Max-Age=0",
    ])
      expect(run(id, [c]), c).toBeNull();
  });

  it("works out a session id that is only a hash, and leaves a random one alone", () => {
    const id = "session-cookie-hash-of-guessable-value";
    const h = (alg: string, text: string) =>
      createHash(alg).update(text).digest("hex");
    for (const [cookies, what] of [
      [[`sessionid=${h("md5", "1482")}`], /number under/],
      [[`auth_token=${h("sha1", "admin")}`], /common word/],
      [[`sid=${h("sha256", "")}`], /empty text/],
      [[`remember_me=jane:${h("md5", "jane")}`], /name in front/],
      [[`user=jane`, `token=${h("md5", "jane")}`], /"user" cookie/],
    ] as const)
      expect([run(id, [...cookies])].flat()[0]?.evidence).toMatch(what);
    for (const c of [
      `sessionid=${randomBytes(16).toString("hex")}`,
      `sessionid=${h("md5", "1482" + "a-secret-of-the-site")}`,
      `csrf_token=${h("md5", "1482")}`,
      `page_hash=${h("md5", "1482")}`,
      `sessionid=${h("md5", "1482")}; Max-Age=0`,
    ])
      expect(run(id, [c]), c).toBeNull();
  });

  it("knows the hash of the time the response was sent", () => {
    const check = checks.find(
      (c) => c.id === "session-cookie-hash-of-guessable-value",
    )!;
    const at = Date.UTC(2026, 11, 30, 12, 0, 0);
    const headers = new Headers({
      "content-type": "text/html",
      date: new Date(at).toUTCString(),
      "set-cookie": `sid=${createHash("md5")
        .update(String(at / 1000 - 1))
        .digest("hex")}; ${FLAGS}`,
    });
    const page = buildPageContext("https://app.example.test/", headers, "");
    expect([check.run(page)].flat()[0]?.evidence).toMatch(
      /time the response was sent/,
    );
  });

  it("reads URL-encoded JSON and one nested level", () => {
    expect(
      run("session-cookie-unsigned-json-privilege-claim", [
        `user=${encodeURIComponent(JSON.stringify({ profile: { isStaff: true } }))}`,
      ]),
    ).not.toBeNull();
  });

  it("measures a JWT's life from iat, or from now when there is none", () => {
    const token = (payload: object) => {
      const h = b64u('{"alg":"HS256"}');
      const p = b64u(JSON.stringify(payload));
      return `${h}.${p}.${b64u(hm("sha256", "a-real-secret-that-is-long", `${h}.${p}`))}`;
    };
    const far = 4_102_444_800; // 2100
    expect(
      run("session-cookie-jwt-lifetime-over-30-days", [
        `token=${token({ exp: far })}`,
      ]),
    ).not.toBeNull();
    expect(
      run("session-cookie-jwt-lifetime-over-30-days", [
        `token=${token({ iat: far - 3600, exp: far })}`,
      ]),
    ).toBeNull();
    expect(
      run("session-cookie-jwt-lifetime-over-30-days", [
        `token=${token({ exp: 1_000_000_000 })}`,
      ]),
    ).toBeNull();
    expect(
      run("session-cookie-jwt-lifetime-over-30-days", [
        `theme=${token({ exp: far })}`,
      ]),
    ).toBeNull();
  });

  it("recognises each serialization header, and only at the start", () => {
    const b64 = (b: number[]) => Buffer.from(b).toString("base64");
    const check = "session-cookie-serialized-object";
    expect(
      run(check, [
        `s=${b64([0xac, 0xed, 0x00, 0x05, 0x73, 0x72, 0x00, 0x04])}`,
      ]),
    ).not.toBeNull();
    expect(
      run(check, [
        `s=${b64([0x00, 0x01, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0x01])}`,
      ]),
    ).not.toBeNull();
    expect(
      run(check, [
        `s=${b64([0x80, 0x04, 0x95, 0x10, 0x00, 0x00, 0x00, 0x2e])}`,
      ]),
    ).not.toBeNull();
    expect(
      run(check, [`s=${encodeURIComponent('O:8:"stdClass":0:{}')}`]),
    ).not.toBeNull();
    expect(
      run(check, [
        `s=${b64([0x01, 0xac, 0xed, 0x00, 0x05, 0x73, 0x72, 0x00, 0x04])}`,
      ]),
    ).toBeNull();
    expect(
      run(check, [`s=${encodeURIComponent("a:1:{i:0;i:1;}")}`]),
    ).toBeNull();
  });

  it("stops the Max-Age check at a year, where cookie-expires-too-far starts", () => {
    const at = (n: number) =>
      `sid_token=${"a1b2c3d4".repeat(4)}; Max-Age=${n}; Path=/`;
    expect(
      run("session-cookie-max-age-over-30-days", [at(30 * 86400)]),
    ).toBeNull();
    expect(
      run("session-cookie-max-age-over-30-days", [at(30 * 86400 + 1)]),
    ).not.toBeNull();
    expect(
      run("session-cookie-max-age-over-30-days", [at(365 * 86400)]),
    ).not.toBeNull();
    expect(
      run("session-cookie-max-age-over-30-days", [at(365 * 86400 + 1)]),
    ).toBeNull();
  });

  it("wants a session-id cookie name for a short id, and skips a deletion", () => {
    expect(run("session-cookie-short-id", ["PHPSESSID=abc"])).not.toBeNull();
    expect(run("session-cookie-short-id", ["theme=abc"])).toBeNull();
    expect(
      run("session-cookie-short-id", ["PHPSESSID=deleted; Max-Age=0; Path=/"]),
    ).toBeNull();
    expect(
      run("session-cookie-short-id", ["PHPSESSID=0123456789abcdef"]),
    ).toBeNull();
  });

  it("reads a ViewState's strings but not its MAC bytes", () => {
    const state = (inner: Buffer) =>
      `<input type="hidden" name="__VIEWSTATE" value="${inner.toString("base64")}">`;
    const mac = Buffer.from("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef"); // printable on purpose
    const bare = Buffer.concat([Buffer.from([0xff, 0x01, 0x0f, 0x05]), mac]);
    expect(
      run("aspnet-viewstate-readable-strings", [], state(bare)),
    ).toBeNull();
    const withText = Buffer.concat([
      Buffer.from([0xff, 0x01, 0x0f, 0x05]),
      Buffer.from("ctl00_Main_GridView1"),
      mac,
    ]);
    expect(
      run("aspnet-viewstate-readable-strings", [], state(withText)),
    ).not.toBeNull();
  });
});

describe("linear time on a hostile page", () => {
  it.each(Object.entries(COOKIE_SESSION_PATTERNS))(
    "%s stays linear",
    (_n, re) => {
      assertLinear(re);
    },
  );

  const N = 262_144;
  const rep = (unit: string) => unit.repeat(Math.ceil(N / unit.length));
  const hostile: Record<string, string> = {
    jsessionid: rep('<a href="/x;jsessionid=AB12'),
    viewstate: rep('<input name="__VIEWSTATE" value="/wEPDw'),
    openInput: rep("<input "),
    ...SHAPES,
  };

  it.each(Object.entries(hostile))("every check, on %s", (_n, body) => {
    for (const check of checks) {
      const started = performance.now();
      run(check.id, ["session=a"], body);
      expect(performance.now() - started, check.id).toBeLessThan(1500);
    }
  });

  it("stays inside the budget on the largest cookie values it will read", () => {
    const big = "A".repeat(4000);
    const cookies = [
      `session=${big}.aye7iQ.${"B".repeat(27)}`,
      `sessionid=${big}:1xfF4E:${"B".repeat(43)}`,
      `a=ey${big}.ey${big}.${"C".repeat(43)}`,
      `b=${big}`,
      `c.sig=${"D".repeat(27)}`,
      `c=${big}`,
    ];
    const started = performance.now();
    for (const check of checks) run(check.id, cookies);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
