/**
 * The URLs other people hold. Two hand-typed lists, never derived from the
 * code under test:
 *
 * - tests/fixtures/external-urls.json, the thirteen addresses outside systems
 *   were given before 4.0.0. Ten of them sat under /api/v3; each still has to
 *   answer, untouched, until API v3 retires.
 * - externalUrl() in tests/_helpers/external-urls.ts, the twelve addresses
 *   this server writes from 4.0.0 on, none of them versioned.
 *
 * This file ties both to FROZEN, V3_ADDRESSES, the registry and the file
 * tree, then to the code that emits each URL: the redirect URI builders
 * (source scan), the unsubscribe link, the client map, .env.example and the
 * settings help text, and finally to the middleware, which has to let every
 * one of them through untouched. The emitters that need a database or Stripe
 * mock (the avatar helpers, the webhook registration, the OAuth routes)
 * assert the same strings next to their own tests.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import ts from "typescript";

import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import { PERMALINKS, V3_PERMALINKS } from "@/lib/api/route-registry";
import { externalUrl } from "@/tests/_helpers/external-urls";
import { CONFIG_API_SUPPORTED_VERSIONS } from "@/lib/config/config-values";
import { API } from "@/lib/config/client-constants";

vi.mock("server-only", () => ({}));
// email.ts reaches the pool through its translation helper; nothing here queries.
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

// Parses every source file, and loads the email module: slow on a busy machine.
const SLOW = { timeout: 60_000 };

const ROOT = path.resolve(__dirname, "../..");

interface Row {
  key: keyof typeof FROZEN | "OPENAPI_V3";
  template: string;
  sample: string;
  methods: string[];
}

const rows = (
  JSON.parse(
    fs.readFileSync(
      path.join(ROOT, "tests/fixtures/external-urls.json"),
      "utf8",
    ),
  ) as { permalinks: Row[] }
).permalinks;

const sampleOf = (key: Row["key"]): string => {
  const row = rows.find((r) => r.key === key);
  if (!row) throw new Error(`fixture has no row for ${key}`);
  return row.sample;
};

const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

/** What an address map produces for a fixture key and sample. */
function produce(
  map: typeof FROZEN | typeof V3_ADDRESSES,
  key: string,
  sample: string,
): string {
  const tail = sample.split("/").pop() ?? "";
  if (key === "OAUTH_CALLBACK") {
    return map.OAUTH_CALLBACK(sample.split("/").at(-2) ?? "");
  }
  if (key === "AVATAR") return map.AVATAR(tail);
  if (key === "BADGE") return `${map.BADGE}/${tail}`;
  if (key === "OPENAPI_V3") return V3_ADDRESSES.OPENAPI;
  return (map as Record<string, unknown>)[key] as string;
}

const UNVERSIONED = new Set(["VERSION", "SECURITY_TXT", "API_HEALTH"]);

describe("the fixture: what outside systems were given before 4.0.0", () => {
  it("lists thirteen URLs: the ten v3 spellings and the three that never had a version", () => {
    expect(rows).toHaveLength(13);
    expect(rows.map((r) => r.template).sort()).toEqual(
      [
        ...V3_PERMALINKS.map((link) => link.template),
        FROZEN.VERSION,
        FROZEN.SECURITY_TXT,
        FROZEN.API_HEALTH,
      ].sort(),
    );
  });

  it("is what V3_ADDRESSES produces, string for string, and FROZEN for the three unversioned ones", () => {
    for (const row of rows) {
      const map = UNVERSIONED.has(row.key) ? FROZEN : V3_ADDRESSES;
      expect(produce(map, row.key, row.sample), row.key).toBe(row.sample);
    }
  });

  it("names a route file for every URL", () => {
    for (const row of rows) {
      const dir = row.template
        .split("/")
        .map((segment) =>
          segment.startsWith(":") ? `[${segment.slice(1)}]` : segment,
        )
        .join("/");
      expect(
        fs.existsSync(path.join(ROOT, "app", dir, "route.ts")),
        `${row.template} has no file at app${dir}/route.ts`,
      ).toBe(true);
    }
  });
});

describe("the addresses this server writes from 4.0.0 on", () => {
  const KEYS = Object.keys(FROZEN) as (keyof typeof FROZEN)[];

  it("are what FROZEN produces, string for string, none of them versioned", () => {
    for (const key of KEYS) {
      const want = externalUrl(key);
      expect(produce(FROZEN, key, want), key).toBe(want);
      expect(want, key).not.toMatch(/^\/api\/v\d+\//);
    }
  });

  it("are one per PERMALINKS row, each with a route file", () => {
    expect(KEYS).toHaveLength(PERMALINKS.length);
    for (const link of PERMALINKS) {
      const dir = link.template.replace(/:(\w+)/g, "[$1]");
      expect(
        fs.existsSync(path.join(ROOT, "app", dir, "route.ts")),
        link.template,
      ).toBe(true);
    }
  });
});

/** Every `redirectUri` / `redirect_uri` a route or helper assigns. */
function redirectAssignments(source: string, fileName: string) {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const found: { line: number; text: string; ok: boolean }[] = [];
  const named = (name: ts.Node | undefined) =>
    !!name &&
    (ts.isIdentifier(name) || ts.isStringLiteral(name)) &&
    /^redirect_?uri$/i.test(name.text);
  // Forwarding a variable that is itself checked, or reading one from FROZEN.
  const acceptable = (init: ts.Expression) =>
    (ts.isIdentifier(init) && init.text === "redirectUri") ||
    (ts.isPropertyAccessExpression(init) && init.name.text === "redirectUri") ||
    init.getText(sf).includes("FROZEN.");
  const note = (node: ts.Node, init: ts.Expression) =>
    found.push({
      line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
      text: node.getText(sf),
      ok: acceptable(init),
    });
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      named(node.name) &&
      node.initializer
    ) {
      // The declaration is the one place a URL may be built, so it must read
      // FROZEN itself rather than forward some other identifier.
      found.push({
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        text: node.getText(sf),
        ok: node.initializer.getText(sf).includes("FROZEN."),
      });
    } else if (ts.isPropertyAssignment(node) && named(node.name)) {
      note(node, node.initializer);
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "set" &&
      node.arguments.length === 2 &&
      ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text === "redirect_uri"
    ) {
      note(node, node.arguments[1]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), {
    withFileTypes: true,
  })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) sourceFiles(rel, out);
    else if (/\.(?:ts|tsx)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

describe("every redirect URI is built from FROZEN", () => {
  it("recognises the assignment shapes", () => {
    const ok = (code: string) =>
      redirectAssignments(code, "a.ts").every((a) => a.ok);
    expect(ok("const redirectUri = `${b}${FROZEN.DISCORD_CALLBACK}`;")).toBe(
      true,
    );
    expect(ok("const redirectUri = `${b}/api/v3/auth/x/callback`;")).toBe(
      false,
    );
    expect(ok("const redirectUri = other;")).toBe(false);
    expect(ok('u.searchParams.set("redirect_uri", redirectUri);')).toBe(true);
    expect(ok('u.searchParams.set("redirect_uri", "https://x/cb");')).toBe(
      false,
    );
    expect(ok("go({ redirectUri: `${b}/api/v3/x` });")).toBe(false);
    expect(
      ok('go({ redirectUri: `${b}${FROZEN.OAUTH_CALLBACK("a")}` });'),
    ).toBe(true);
    expect(ok("go({ redirect_uri: redirectUri });")).toBe(true);
  });

  it("holds in every route and library file", SLOW, () => {
    const files = [...sourceFiles("app"), ...sourceFiles("lib")];
    const all = files.flatMap((file) =>
      redirectAssignments(read(file), file).map((a) => ({ file, ...a })),
    );
    // Not vacuous: the OAuth family has at least these many sites today.
    expect(all.length).toBeGreaterThanOrEqual(15);
    expect(
      all
        .filter((a) => !a.ok)
        .map((a) => `${a.file}:${a.line}  ${a.text.slice(0, 80)}`),
      "build the value from FROZEN (lib/api/frozen-paths.ts): a redirect URI is registered in a console we do not control",
    ).toEqual([]);
  });

  it("covers each route that sends one", () => {
    const withFrozen = (file: string) =>
      redirectAssignments(read(file), file).filter((a) => a.ok).length;
    for (const file of [
      "app/api/internal/auth/oauth/[provider]/route.ts",
      "app/api/auth/oauth/[provider]/callback/route.ts",
      "app/api/internal/auth/discord/route.ts",
      "app/api/auth/discord/callback/route.ts",
      "app/api/internal/auth/staff-oidc/route.ts",
      "app/api/auth/staff-oidc/callback/route.ts",
      `app/api/internal/account/${"git" + "hub"}/connect/route.ts`,
    ]) {
      expect(withFrozen(file), file).toBeGreaterThan(0);
    }
  });
});

describe("the code that emits a permalink emits the current address", () => {
  it("builds the unsubscribe link", SLOW, async () => {
    const { unsubscribeApiUrl } = await import("@/lib/email/email");
    expect(
      unsubscribeApiUrl("https://x.test", "tok", "email_scan_complete"),
    ).toBe(
      `https://x.test${externalUrl("UNSUBSCRIBE")}?token=tok&type=email_scan_complete`,
    );
  });

  it("builds the client map entries", () => {
    expect(API.ACCOUNT_UNSUBSCRIBE).toBe(externalUrl("UNSUBSCRIBE"));
    expect(API.AVATAR(42)).toBe(externalUrl("AVATAR"));
    expect(API.BADGE_IMAGE(externalUrl("BADGE").split("/").pop() ?? "")).toBe(
      externalUrl("BADGE"),
    );
    expect(API.VERSION).toBe(externalUrl("VERSION"));
  });

  // The URL an operator pastes into a console is typed from .env.example and
  // the settings help text, so a stale copy there is as bad as a stale emitter.
  const NAMED =
    /\/api\/[\w.]+\/\S*?(?:callback|webhooks\/stripe|whoami-ip)(?![\w/-])/g;
  const allowed = new Set([
    ...rows.map((r) => r.sample),
    ...(Object.keys(FROZEN) as (keyof typeof FROZEN)[]).map(externalUrl),
    ...["github", "discord"].map((p) =>
      externalUrl("OAUTH_CALLBACK").replace("/google/", `/${p}/`),
    ),
    ...["github", "discord"].map((p) =>
      sampleOf("OAUTH_CALLBACK").replace("/google/", `/${p}/`),
    ),
  ]);

  it.each([".env.example", "lib/config/registry.ts"])(
    "names no callback, webhook or echo URL but the current and pre-4.0 ones, in %s",
    (file) => {
      const named = [...read(file).matchAll(NAMED)].map((m) => m[0]);
      expect(named.length).toBeGreaterThan(0);
      expect(named.filter((p) => !allowed.has(p))).toEqual([]);
    },
  );

  it("tells operators to register the current URLs", () => {
    const env = read(".env.example");
    for (const key of [
      "STRIPE_WEBHOOK",
      "DISCORD_CALLBACK",
      "WHOAMI_IP",
    ] as const) {
      expect(env, key).toContain(`yourdomain.com${externalUrl(key)}`);
    }
    for (const provider of ["github", "discord"]) {
      expect(env).toContain(
        `yourdomain.com${externalUrl("OAUTH_CALLBACK").replace("/google/", `/${provider}/`)}`,
      );
    }
    // Google sign-in was removed in 4.0; its callback only redirects, so
    // nobody is told to register it any more.
    expect(env).not.toContain(FROZEN.OAUTH_CALLBACK("google"));
    expect(read("lib/config/registry.ts")).toContain(
      `<your app URL>${externalUrl("STAFF_OIDC_CALLBACK")}`,
    );
  });
});

describe("the middleware lets every permalink through untouched", () => {
  const APP = "https://vulnradar.dev";
  const versions = CONFIG_API_SUPPORTED_VERSIONS as string[];
  const savedVersions = [...versions];

  beforeEach(() => {
    vi.stubEnv("DISABLE_CSP", "");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", APP);
    vi.stubEnv("MAINTENANCE_MODE", "");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ maintenance: false })),
    );
  });

  afterEach(() => {
    versions.splice(0, versions.length, ...savedVersions);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  // Run with v4 dark, as it ships until the release, and with v4 on; either
  // way no v3 route file is left but these. The current addresses and the
  // pre-4.0 ones alike: the old one is answered directly, never redirected or
  // rewritten, because Stripe and the sign-in providers want the answer.
  const current: Row[] = rows.map((row) => ({
    ...row,
    sample:
      row.key === "OPENAPI_V3"
        ? row.sample
        : row.key === "OAUTH_CALLBACK"
          ? externalUrl("OAUTH_CALLBACK")
          : externalUrl(row.key),
  }));
  it.each([
    ["with v4 dark", false],
    ["with v4 on", true],
  ])("%s", async (_name, moved) => {
    if (moved) {
      if (!versions.includes("v4")) versions.push("v4");
    }
    const { middleware } = await import("@/middleware");
    for (const row of [...rows, ...current]) {
      for (const method of row.methods) {
        const res = middleware(
          new NextRequest(`${APP}${row.sample}`, { method }),
        );
        const where = `${method} ${row.sample}`;
        expect(res.status, where).toBe(200);
        expect(res.headers.get("location"), where).toBeNull();
        expect(res.headers.get("x-middleware-rewrite"), where).toBeNull();
      }
    }
  });

  it("keeps cross-origin resource policy on the badge image and off the session routes beside it", async () => {
    const { middleware } = await import("@/middleware");
    for (const image of [sampleOf("BADGE"), externalUrl("BADGE")]) {
      const badge = middleware(
        new NextRequest(`${APP}${image}`, { method: "GET" }),
      );
      expect(badge.headers.get("cross-origin-resource-policy"), image).toBe(
        "cross-origin",
      );
    }
    const beside = middleware(
      new NextRequest(`${APP}${V3_ADDRESSES.BADGE}/scans`, {
        method: "GET",
        headers: { cookie: "vulnradar_session=abc123" },
      }),
    );
    expect(beside.headers.get("cross-origin-resource-policy")).not.toBe(
      "cross-origin",
    );
  });
});
