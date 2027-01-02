/** Keys in the site's own script files, which the page checks never see. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockSafeFetch } = vi.hoisted(() => ({ mockSafeFetch: vi.fn() }));
vi.mock("@/lib/scanner/safe-fetch", () => ({ safeFetch: mockSafeFetch }));

import { dedupeScanFindings, runSyncChecks } from "@/lib/scanner/engine";
import { checkIdOf } from "@/lib/scanner/dedupe";
import { allCheckDefs, getCheckDef } from "@/lib/scanner/registry";
import {
  MAX_SCRIPT_FILES,
  SCRIPT_CHECKS,
  findScriptSecrets,
  ownScriptUrls,
  readsScriptFiles,
  withoutKnownIds,
} from "@/lib/scanner/script-secrets";

const PAGE = "https://shop.example/app/";
// Joined here so no scanner takes the test file for a leak.
const GITHUB = ["ghp", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_");
const FIREBASE = ["AI", "zaSyB1c2D3e4F5g6H7i8J9k0L1m2N3o4P5q6R"].join("");

const js = (code: string, init: ResponseInit = {}) =>
  new Response(code, {
    status: 200,
    headers: { "content-type": "application/javascript" },
    ...init,
  });

// In braces: vitest runs a function returned from here as cleanup.
beforeEach(() => {
  mockSafeFetch.mockReset();
});

describe("ownScriptUrls", () => {
  it("lists the page's own scripts once, resolved, and nobody else's", () => {
    expect(
      ownScriptUrls(
        PAGE,
        `<script src="main.js"></script><script type=module src='/v.js?a=1&amp;b=2'></script>
         <script src="/v.js?a=1&b=2#x"></script><link rel="modulepreload" href="/chunk.js">
         <link rel="stylesheet" href="/a.css"><script>inline()</script>
         <script src="https://cdn.other.example/x.js"></script>
         <script src="https://shop.example:8443/y.js"></script>
         <script src="data:text/javascript,1"></script><script src="http://["></script>`,
      ),
    ).toEqual([
      "https://shop.example/app/main.js",
      "https://shop.example/v.js?a=1&b=2",
      "https://shop.example/chunk.js",
    ]);
  });

  it("stays fast on a page built to slow it down", () => {
    const start = performance.now();
    ownScriptUrls(PAGE, `<script a="`.repeat(90_000));
    ownScriptUrls(PAGE, "<script ".repeat(120_000));
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe("findScriptSecrets", () => {
  it("reports a key, names the file, and keeps the id when the file is renamed", async () => {
    mockSafeFetch.mockImplementation(async () => js(`const t="${GITHUB}";`));
    const [one, ...rest] = await findScriptSecrets(
      PAGE,
      PAGE,
      `<script src="/a.1f.js"></script>`,
    );
    expect(rest).toEqual([]);
    expect(one!.id).toMatch(/^secret-github-pat-/);
    expect(one!.evidence).toContain("https://shop.example/a.1f.js");
    expect(one!.evidence).not.toContain(GITHUB);
    const [again] = await findScriptSecrets(
      PAGE,
      PAGE,
      `<script src="/a.2e.js"></script>`,
    );
    expect(again!.id).toBe(one!.id);
    expect(mockSafeFetch.mock.calls[0]![2]).toEqual(["shop.example"]);
  });

  it("reads the settings file a page loads", async () => {
    mockSafeFetch.mockResolvedValueOnce(
      js(
        `window._env_ = { API_URL: "/api", SMTP_PASSWORD: "${["kV7r", "Tq2xLm9Z"].join("")}" };`,
      ),
    );
    const found = await findScriptSecrets(
      PAGE,
      PAGE,
      `<script src="/env.js"></script>`,
    );
    expect(found.map(checkIdOf)).toEqual(["client-secret-server-setting"]);
    expect(found[0]!.evidence).toContain("SMTP_PASSWORD");
  });

  it("says nothing about keys made for the browser, or an app shell served for a missing file", async () => {
    mockSafeFetch.mockResolvedValueOnce(js(`init({apiKey:"${FIREBASE}"})`));
    mockSafeFetch.mockResolvedValueOnce(
      js(`<html>${GITHUB}</html>`, {
        headers: { "content-type": "text/html" },
      }),
    );
    expect(
      await findScriptSecrets(
        PAGE,
        PAGE,
        `<script src="/a.js"></script><script src="/gone.js"></script>`,
      ),
    ).toEqual([]);
  });

  it("reads a limited number of files, each once in a crawl, and stops when the site limits it", async () => {
    mockSafeFetch.mockImplementation(async () => js("1"));
    const many = Array.from(
      { length: MAX_SCRIPT_FILES + 15 },
      (_, i) => `<script src="/${i}.js"></script>`,
    ).join("");
    const alreadyRead = new Set<string>();
    await findScriptSecrets(PAGE, PAGE, many, { alreadyRead });
    expect(mockSafeFetch).toHaveBeenCalledTimes(MAX_SCRIPT_FILES);
    await findScriptSecrets(PAGE, PAGE, many, { alreadyRead });
    expect(mockSafeFetch).toHaveBeenCalledTimes(MAX_SCRIPT_FILES + 15);

    mockSafeFetch.mockReset();
    mockSafeFetch.mockImplementation(async () => js("", { status: 429 }));
    await findScriptSecrets(PAGE, PAGE, many);
    expect(mockSafeFetch.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("carries on when one file cannot be fetched", async () => {
    mockSafeFetch.mockRejectedValueOnce(new Error("timeout"));
    mockSafeFetch.mockResolvedValueOnce(js(`k="${GITHUB}"`));
    expect(
      await findScriptSecrets(
        PAGE,
        PAGE,
        `<script src="/a.js"></script><script src="/b.js"></script>`,
      ),
    ).toHaveLength(1);
  });
});

it("runs only on a page that was served, and only when secrets were asked for", () => {
  const page = {
    status: 200,
    contentType: "text/html",
    verdict: { kind: "page" },
  } as Parameters<typeof readsScriptFiles>[1];
  expect(readsScriptFiles(null, page)).toBe(true);
  expect(readsScriptFiles(["secrets-extended"], page)).toBe(true);
  expect(readsScriptFiles(["headers"], page)).toBe(false);
  expect(readsScriptFiles(null, undefined)).toBe(false);
  expect(
    readsScriptFiles(null, { ...page!, contentType: "application/json" }),
  ).toBe(false);
});

it("lets the page's own copy of a finding win", () => {
  const f = (id: string) =>
    ({ id, evidence: `found by ${id}` }) as Parameters<
      typeof withoutKnownIds
    >[0][0];
  expect(withoutKnownIds([f("a"), f("b")], [f("a")])).toEqual([f("b")]);
});

// Made up, and put together here from pieces for the reason above.
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const HEX = "3f8a1c6e9b2d7045";
const ALNUM = `7Kq2Vb9Xw4Rm8Tz5Lc3Nf6Hd${LOWER}PJSG`;
const UPPER = "QZ7XK4WM2VT5RN3P";
const run = (length: number, from = ALNUM) =>
  Array.from({ length }, (_, i) => from[(i * 7 + (i >> 4)) % from.length]).join(
    "",
  );
const login = (scheme: string) =>
  `${scheme}:/${["/svc_shop:", run(18), "@", "db.shop-host.io/app"].join("")}`;
const jwt = (claims: object) =>
  [{ alg: "HS256", typ: "JWT" }, claims]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .concat(run(43))
    .join(".");

const MANY = "hardcoded-secrets";
const LEAKS: [provider: string, key: string, check: string][] = [
  ["Stripe live secret", ["sk", "live", run(40)].join("_"), MANY],
  ["Stripe live restricted", ["rk", "live", run(40)].join("_"), MANY],
  ["SendGrid", ["SG", run(22), run(43)].join("."), MANY],
  ["OpenAI", ["sk-", run(24), "T3Blbk", "FJ", run(24)].join(""), MANY],
  ["OpenAI project", ["sk", "proj", run(60)].join("-"), MANY],
  ["Anthropic", ["sk", "ant", "api03", run(80)].join("-"), MANY],
  ["OpenRouter", ["sk", "or", "v1", run(64, HEX)].join("-"), MANY],
  ["xAI", ["xai", run(80)].join("-"), MANY],
  [
    "Slack bot",
    ["xoxb", "2718281828459", "3141592653589", run(24)].join("-"),
    MANY,
  ],
  ["GitLab", ["glpat", run(20)].join("-"), MANY],
  ["Postgres", login("postgres"), MANY],
  ["MongoDB", login("mongodb+srv"), MANY],
  ["MySQL", login("mysql"), MANY],
  ["Redis", login("rediss"), MANY],
  ["Mailgun", ["key", run(32, HEX)].join("-"), MANY],
  ["Square token", ["sq0atp", run(22)].join("-"), MANY],
  ["Square secret", ["sq0csp", run(43)].join("-"), MANY],
  ["New Relic user", ["NRAK", run(27, UPPER)].join("-"), MANY],
  [
    "Azure storage",
    `DefaultEndpointsProtocol=https;AccountName=shop;AccountKey=${run(86)}==`,
    MANY,
  ],
  [
    "AWS key id",
    ["AK", "IA", run(16, UPPER)].join(""),
    "aws-credentials-exposed",
  ],
  ["Resend", ["re", run(8), run(24)].join("_"), "secret-resend-api-key"],
  ["GitHub", GITHUB, "secret-github-pat"],
];

const pageFindings = (code: string) =>
  runSyncChecks(
    PAGE,
    new Headers({ "content-type": "text/html" }),
    `<html><body><p>Shop</p><script>${code}</script></body></html>`,
  ).findings;
const scriptFindings = (code: string) => {
  mockSafeFetch.mockImplementation(async () => js(code));
  return findScriptSecrets(PAGE, PAGE, `<script src="/main.js"></script>`);
};

describe("one key for each provider, under a name that says nothing", () => {
  it.each(LEAKS)("%s", async (_provider, key, check) => {
    const code = `const e={a:1,k:"${key}"};go(e)`;

    const page = pageFindings(code);
    expect(
      page.flatMap((f) => [checkIdOf(f), ...(f.alsoReportedBy ?? [])]),
    ).toContain(check);

    const script = await scriptFindings(code);
    expect(script.map(checkIdOf)).toEqual([check]);
    expect(script[0]!.evidence).toContain("https://shop.example/main.js");
    expect(script[0]!.evidence).not.toContain(key);

    // The same key in both is one problem.
    expect(
      dedupeScanFindings([...page, ...withoutKnownIds(script, page)]),
    ).toHaveLength(page.length);
  });

  it.each<[string, string]>([
    ["Stripe publishable", ["pk", "live", run(40)].join("_")],
    ["Firebase", FIREBASE],
    ["Sentry DSN", `https://${run(32, HEX)}@o81.ingest.sentry.io/4507`],
    [
      "Supabase anon",
      jwt({ iss: "supabase", ref: "shopshopshop", role: "anon" }),
    ],
    ["Mapbox public", ["pk", `eyJ${run(40)}`, run(22)].join(".")],
  ])("stays quiet about %s", async (_provider, key) => {
    expect(await scriptFindings(`init({apiKey:"${key}"})`)).toEqual([]);
  });

  it("stays quiet about an Algolia search key", async () => {
    expect(
      await scriptFindings(
        `docsearch({appId:"SHOP",algoliaApiKey:"${run(32, HEX)}"})`,
      ),
    ).toEqual([]);
  });

  it("stays quiet about words shaped like a Resend key", async () => {
    expect(
      await scriptFindings(
        `t("${["re", "payments", "confirmationmessagetitle"].join("_")}")`,
      ),
    ).toEqual([]);
  });

  it("stays quiet about the shape of a database address", async () => {
    const at = "@db.shop.io:5432/app";
    const templates = [
      "`postgres://${e.user}:${encodeURIComponent(e.password)}" + at + "`",
      `"postgresql://username:password${at}"`,
      `"mongodb+srv://{user}:{pw}${at}"`,
      `"mysql://%s:%s${at}"`,
      `e.startsWith("redis://")||f({a:g@h.shop.io})`,
    ];
    for (const code of templates) {
      expect(await scriptFindings(`x(${code})`), code).toEqual([]);
    }
  });
});

it("stays fast on a script built to slow the key search down", async () => {
  const pieces = [
    "redis://a:",
    "mongodb://{a",
    "sk-or-v1-",
    "xai-",
    `re_${run(8)}_`,
    "key-",
  ];
  for (const piece of pieces) {
    const code = piece.repeat(Math.floor(500_000 / piece.length));
    mockSafeFetch.mockImplementation(async () => js(code));
    const onCutOff = vi.fn();
    await findScriptSecrets(PAGE, PAGE, `<script src="/main.js"></script>`, {
      onCutOff,
    });
    // A check that takes too long is stopped, and says so here.
    expect(onCutOff, piece).not.toHaveBeenCalled();
  }
}, 60_000);

describe("several keys", () => {
  it("reports each provider, across files, beside what the page already says", async () => {
    const key = (name: string) => LEAKS.find(([n]) => n === name)![1];
    const files: Record<string, string> = {
      "/a.js": `a("${key("Stripe live secret")}","${key("SendGrid")}")`,
      "/b.js": `b("${key("OpenAI project")}")`,
    };
    mockSafeFetch.mockImplementation(async (url: string) =>
      js(files[new URL(url).pathname]!),
    );
    const script = await findScriptSecrets(
      PAGE,
      PAGE,
      `<script src="/a.js"></script><script src="/b.js"></script>`,
    );
    expect(new Set(script.map((f) => f.id)).size).toBe(3);
    const page = pageFindings(`a("${key("Stripe live secret")}")`);
    expect(
      withoutKnownIds(script, page)
        .map((f) => f.evidence.split(": ")[1])
        .sort(),
    ).toEqual(["OpenAI Project Key", "SendGrid Key"]);
  });
});

describe("the list of checks", () => {
  const strong = (id: string) =>
    ["critical", "high"].includes(getCheckDef(id)?.severity ?? "");

  it("names checks that exist and are high or critical", () => {
    expect([...SCRIPT_CHECKS].filter((id) => !strong(id))).toEqual([]);
  });

  it("has every provider key check, so a new one is not forgotten", () => {
    const providers = allCheckDefs
      .filter((d) => d.category === "secrets-extended")
      .map((d) => d.id)
      .filter((id) => /^(?:client-)?secret-/.test(id) && strong(id));
    expect(providers.filter((id) => !SCRIPT_CHECKS.has(id))).toEqual([]);
  });
});

describe("a script that was not read is not clean", () => {
  const MB = 1024 * 1024;
  const tags = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `<script src="/${i}.js"></script>`,
    ).join("");
  async function cutOff(body = tags(1)) {
    const onCutOff = vi.fn();
    const findings = await findScriptSecrets(PAGE, PAGE, body, { onCutOff });
    return { said: onCutOff.mock.calls.length > 0, findings };
  }

  it.each<[string, boolean, () => Promise<Response>]>([
    ["refused", true, async () => js("", { status: 403 })],
    ["limited", true, async () => js("", { status: 429 })],
    ["a server error", true, async () => js("", { status: 503 })],
    ["timed out", true, async () => Promise.reject(new Error("timeout"))],
    [
      "over the total size",
      true,
      async () => js(`a=1;${"\n".repeat(5 * MB + 1)}`),
    ],
    ["gone", false, async () => js("", { status: 404 })],
    [
      "the app's own page",
      false,
      async () => js("<html>", { headers: { "content-type": "text/html" } }),
    ],
    [
      "moved to another host",
      false,
      async () =>
        Promise.reject(
          Object.assign(new Error("moved"), { code: "cross_host_redirect" }),
        ),
    ],
    ["read", false, async () => js("a=1")],
  ])("%s: %s", async (_what, said, answer) => {
    mockSafeFetch.mockImplementation(answer);
    expect((await cutOff()).said).toBe(said);
  });

  it("more files than are read, or more bytes than are read in all", async () => {
    mockSafeFetch.mockImplementation(async () => js("a=1"));
    expect((await cutOff(tags(MAX_SCRIPT_FILES))).said).toBe(false);
    expect((await cutOff(tags(MAX_SCRIPT_FILES + 1))).said).toBe(true);
    mockSafeFetch.mockImplementation(async () => js("\n".repeat(MB)));
    expect((await cutOff(tags(7))).said).toBe(true);
  });

  it("reads a bundle over 1 MB to its end, also across a cut", async () => {
    for (const at of [MB - 20, MB + 100, 2.5 * MB]) {
      mockSafeFetch.mockImplementation(async () =>
        js(`${"\n".repeat(at)}k="${GITHUB}";`),
      );
      const { said, findings } = await cutOff();
      expect(said).toBe(false);
      expect(findings.map(checkIdOf)).toEqual(["secret-github-pat"]);
    }
  });
});
