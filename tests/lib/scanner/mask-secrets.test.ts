/**
 * No finding quotes a password or a token in full.
 *
 * Every value here is made up and put together from pieces, so no secret
 * scanner takes this file for a leak.
 */
import { describe, expect, it } from "vitest";
import { runSyncChecks } from "@/lib/scanner/engine";
import { maskFinding, maskSecrets } from "@/lib/scanner/mask-secrets.mjs";

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
const EMAIL = "someone.private@shop-test.com";
const SECRETS = {
  password: "Tr0ub4dor-Zebra-91",
  short: "hunter7x",
  words: "correct horse battery",
  dbPassword: "Xk29vPq7LmZ4",
  generic: "q8Zr2LpX7vKd93NfTbWc61HsYmJg40Ua",
  stripe: "sk_" + "live_51H8xKqLm2vNcRtYpWsZaBdEfGhJkMnPqRsTuVw",
  aws: "kF7pQ2vX9bN4mR8sT1wY6zC3dH5jL0gA2eU7iO4x",
  openai: "sk-" + "proj-Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7cDe0f",
  github: "gh" + "p_16C7e42F292c6912E7710c838347Ae178B4a",
  slack: "xo" + "xb-123456789012-1234567890123-AbCdEfGhIjKlMnOp",
  basic: "YWRtaW46UzNjcjN0UGFzcyE5OTE=",
  jwt: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "8812", email: EMAIL })}.c2lnbmF0dXJlLXZhbHVlLWhlcmU`,
  pem: "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC",
} as const;
const S = SECRETS;

const page = (inner: string) =>
  `<!doctype html><html><head><title>Shop</title></head><body>${inner}</body></html>`;

/** Apart, since a check may skip a value that sits among many others. */
const PAGES: Record<string, string> = {
  "a page comment": page(`<!-- admin password: ${S.password} -->
    <!-- pwd=${S.short} --><!-- api_key = ${S.generic} -->
    <!-- -----BEGIN PRIVATE KEY-----\n${S.pem}\n-->`),
  "a password in a script": page(
    `<script>const password = "${S.password}";</script>`,
  ),
  "a password of several words": page(
    `<script>login({ passwd: '${S.words}' })</script>`,
  ),
  "keys in a script": page(`<script>
    var stripeKey="${S.stripe}";</script><script>
    const OPENAI_API_KEY="${S.openai}";</script><script>
    const token="${S.github}"; var slack="${S.slack}";</script><script>
    var aws={secretAccessKey:"${S.aws}"};</script><script>
    const apiSecret="${S.generic}"; localStorage.setItem("token","${S.jwt}");
    var db="postgres://admin:${S.dbPassword}@db.shop-test.com:5432/prod";
    fetch("http://api.shop-test.com/x?api_key=${S.generic}",{headers:{Authorization:"Basic ${S.basic}"}});
    </script>`),
  "addresses on the page": page(`
    <a href="https://admin:${S.dbPassword}@shop-test.com/a">x</a>
    <a href="/r?next=https://other-site.com&token=${S.generic}&password=${S.password}">y</a>
    <a target="_blank" href="https://other-site.com/?access_token=${S.generic}">z</a>
    <a href="/backup.sql?sig=${S.generic}">b</a>
    <script src="http://cdn.other-site.com/a.js?key=${S.generic}"></script>
    <script src="https://cdn.other-site.com/b.js?key=${S.generic}"></script>
    <iframe src="http://frame.other-site.com/?session=${S.generic}"></iframe>
    <form method="post" action="https://login.other-site.com/in?token=${S.generic}">
      <input type="password" name="password"></form>`),
  "an error page": page(`<pre>Traceback (most recent call last)
    DB_PASSWORD=${S.password}
    SECRET_KEY=${S.generic}
    Authorization: Bearer ${S.generic}</pre>`),
};

describe("findings on a page full of made-up secrets", () => {
  it.each(Object.entries(PAGES))(
    "quotes none of them in full: %s",
    (_n, body) => {
      const { findings } = runSyncChecks(
        `https://shop-test.com/?api_key=${S.generic}`,
        new Headers({
          "content-type": "text/html",
          "set-cookie": `session=${S.jwt}; Path=/`,
          "x-api-key": S.generic,
          authorization: `Bearer ${S.generic}`,
        }),
        body,
      );
      expect(findings.length).toBeGreaterThan(0);
      const leaks = findings.flatMap((f) => {
        const text = JSON.stringify([f.evidence, f.evidenceExcerpts]);
        return Object.entries({ ...SECRETS, email: EMAIL })
          .filter(([, value]) => text.includes(value))
          .map(([name]) => `${f.id.split("--")[0]} shows ${name}`);
      });
      expect(leaks).toEqual([]);
    },
  );

  it("still reports the password it no longer prints", () => {
    const ids = (body: string) =>
      runSyncChecks("https://shop-test.com/", new Headers(), body).findings;
    const inScript = ids(PAGES["a password in a script"]).find((f) =>
      f.id.startsWith("hardcoded-credentials--"),
    );
    expect(inScript?.evidence).toContain('password = "Tr****"');
    const inComment = ids(PAGES["a page comment"]).find((f) =>
      f.id.startsWith("sensitive-comments--"),
    );
    expect(inComment?.evidence).toContain("admin password: Tr****");
  });
});

describe("maskSecrets", () => {
  it("changes nothing the second time", () => {
    for (const body of Object.values(PAGES)) {
      const once = maskSecrets(body);
      expect(maskSecrets(once)).toBe(once);
    }
  });

  it.each([
    "2 localStorage/sessionStorage write(s) to a token-shaped key.",
    "Missing CSRF token: required on every POST form.",
    '<input type="password" name="password" autocomplete="off">',
    "Access token: exposed in the page",
    "password: ${DB_PASSWORD}",
    "Stripe key: sk_l****uVwX",
    "https://shop-test.com/search?q=token&page=2",
    "session=[REDACTED]; Path=/; HttpOnly",
    "Strict-Transport-Security: max-age=31536000",
    `2 typed credentials: "Create order" has a 38-character value`,
    'fetch(url, { credentials: "include" })',
  ])("leaves plain text alone: %s", (text) => {
    expect(maskSecrets(text)).toBe(text);
  });

  it("stays quick on text made to slow it down", () => {
    const started = performance.now();
    for (const piece of ["password", "token=", "://a", "eyJaaaaaaaa.", "?key="])
      maskSecrets(piece.repeat(40_000));
    maskSecrets("password" + " ".repeat(200_000));
    maskSecrets("://" + "a".repeat(200_000));
    maskSecrets("a=".repeat(150_000));
    maskSecrets("eyJaaaaa-".repeat(40_000));
    maskSecrets("password:" + "\\".repeat(300_000) + '"');
    maskSecrets("SG.aaaaaaaaaaaaaaaaaa-".repeat(20_000));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("maskFinding", () => {
  it("keeps the id, and hands back the same object when nothing changed", () => {
    const clean = { id: "a--1", evidence: "No header." };
    expect(maskFinding(clean)).toBe(clean);
    const f = { id: "a--1", evidence: `password: ${S.password}`, fix: "x" };
    expect(maskFinding(f)).toEqual({
      id: "a--1",
      evidence: "password: Tr****",
      fix: "x",
    });
  });

  it("cuts a saved token payload down to its claim names", () => {
    const f = {
      evidenceExcerpts: [
        {
          label: "JWT payload",
          value: JSON.stringify({ sub: "1", email: EMAIL }),
        },
      ],
    };
    expect(maskFinding(f).evidenceExcerpts[0].value).toBe("sub, email");
  });
});

describe("text on its way to an AI provider", () => {
  const gone = (text: string, ...values: string[]) => {
    const out = maskSecrets(text);
    for (const v of values) expect(out).not.toContain(v);
    return out;
  };

  it("masks tokens inside links, wherever in the link they sit", () => {
    gone(`https://a.test/cb#access_token=${S.generic}&state=1`, S.generic);
    gone(`https://a.test/?a=1&amp;key=${S.generic}`, S.generic);
    gone(
      `https://a.test/go?next=https%3A%2F%2Fb.test%2F%3Ftoken%3D${S.generic}`,
      S.generic,
    );
    gone(`https://a.test/reset-password/${S.generic}`, S.generic);
    gone(`https://discord.com/api/webhooks/123456789/${S.generic}`, S.generic);
    gone(
      `https://hooks.slack.com/services/T0001/B0001/${S.generic}`,
      S.generic,
    );
    gone(`https://api.telegram.org/bot12345678:${S.generic}/x`, S.generic);
  });

  it("masks inside JSON and keeps it JSON", () => {
    const value = { a: `const password = "${S.password}";`, b: `x: ${S.jwt}` };
    const text = JSON.stringify({ body: JSON.stringify(value) });
    const out = gone(text, S.password, S.jwt);
    expect(JSON.parse(JSON.parse(out).body).a).toBe(
      'const password = "Tr****";',
    );
  });

  it("masks a cookie's value and keeps its name and flags", () => {
    expect(
      gone(`"sid=${S.generic}; Max-Age=31536000; Path=/; HttpOnly"`, S.generic),
    ).toBe('"sid=q8Zr****40Ua; Max-Age=31536000; Path=/; HttpOnly"');
  });

  it.each([
    `password: ${S.short}`,
    `token=${S.generic}`,
    `password = "${S.password}`,
    `-----BEGIN PRIVATE KEY-----\n${S.pem}`,
  ])("never frees a quote in JSON it is part of: %s", (secret) => {
    for (const slashes of [0, 1, 2, 3, 4, 5, 8, 9]) {
      const page = `${secret}${"\\".repeat(slashes)}" and the rest`;
      const sent = JSON.parse(maskSecrets(JSON.stringify({ page, end: 1 })));
      expect(sent.end).toBe(1);
      expect(sent.page).toMatch(/" and the rest$/);
      expect(sent.page).not.toContain(secret);
    }
  });

  it("masks a cookie named like an attribute after another cookie", () => {
    gone(
      `theme=darkmode1; domain-sid=${S.generic}; Path=/; Secure-id=${S.generic}; Path=/`,
      S.generic,
    );
  });

  it("masks a value with a backslash in it to its end", () => {
    gone("password: Zebra\\Tr0ub4dor", "Zebra", "Tr0ub4dor");
  });

  it("keeps every line where it was", () => {
    const file = `a\n-----BEGIN RSA PRIVATE KEY-----\n${S.pem}\n${S.pem}\n-----END RSA PRIVATE KEY-----\nb`;
    const out = gone(file, S.pem);
    expect(out.split("\n")).toHaveLength(file.split("\n").length);
    expect(out.split("\n")[5]).toBe("b");
  });

  it.each([
    "const token = await getToken(user_id, 3);",
    "user.password = await bcrypt.hash(input.password, 12);",
    "if (password === req.body.password) return next();",
    "password = os.environ['DB_PASSWORD']",
    "secretKey: process.env.STRIPE_SECRET_KEY,",
    "let apiKey = config.api_key;",
    "password: string;",
    "Authorization: Bearer YOUR_API_KEY",
    "Authorization: Bearer vr_live_YOUR_API_KEY",
    'client = VulnRadar(api_key="vr_live_...")',
    "GET /api/v4/scan/4d544de395b34446a07c0eaed51e14e9",
  ])("leaves source code readable: %s", (line) => {
    expect(maskSecrets(line)).toBe(line);
  });
});
