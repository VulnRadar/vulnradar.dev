/**
 * The thirteen URLs other people hold stay exactly where they are (spec 3.2,
 * 4.9, 12.3, and /api/health, new in 4.0.0).
 *
 * tests/fixtures/external-urls.json is typed by hand and never derived from
 * the code under test, so moving a route, renaming a FROZEN entry or editing
 * a PERMALINKS row fails here against a string somebody else has registered.
 * This file ties the fixture to FROZEN, PERMALINKS and the file tree, then to
 * the code that emits each URL: the redirect URI builders (source scan), the
 * unsubscribe link, the client map, .env.example and the settings help text,
 * and finally to the middleware, which has to let every one of them through
 * untouched. The emitters that need a database or Stripe mock (the avatar
 * helpers, the webhook registration, the OAuth routes) assert the same
 * fixture next to their own tests.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import ts from "typescript";

import { FROZEN } from "@/lib/api/frozen-paths";
import { PERMALINKS } from "@/lib/api/route-registry";
import { CONFIG_API_SUPPORTED_VERSIONS } from "@/lib/config/config-values";
import { API } from "@/lib/config/client-constants";

vi.mock("server-only", () => ({}));
// email.ts reaches the pool through its translation helper; nothing here queries.
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

// Parses every source file, and loads the email module: slow on a busy machine.
const SLOW = { timeout: 60_000 };

const ROOT = path.resolve(__dirname, "../..");

interface Row {
  key: keyof typeof FROZEN;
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

const sampleOf = (key: keyof typeof FROZEN): string => {
  const row = rows.find((r) => r.key === key);
  if (!row) throw new Error(`fixture has no row for ${key}`);
  return row.sample;
};

const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

describe("the fixture", () => {
  it("lists thirteen URLs, one per FROZEN entry and one per PERMALINKS row", () => {
    expect(rows).toHaveLength(13);
    expect(rows.map((r) => r.key).sort()).toEqual(Object.keys(FROZEN).sort());
    expect(rows.map((r) => r.template).sort()).toEqual(
      PERMALINKS.map((link) => link.template).sort(),
    );
  });

  it("is what FROZEN produces, string for string", () => {
    for (const row of rows) {
      const entry = FROZEN[row.key];
      const tail = row.sample.split("/").pop() ?? "";
      let produced: string;
      if (row.key === "OAUTH_CALLBACK") {
        produced = FROZEN.OAUTH_CALLBACK(row.sample.split("/")[5]);
      } else if (row.key === "AVATAR") {
        produced = FROZEN.AVATAR(tail);
      } else if (row.key === "BADGE") {
        produced = `${FROZEN.BADGE}/${tail}`;
      } else {
        produced = entry as string;
      }
      expect(produced, row.key).toBe(row.sample);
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
      "app/api/v3/auth/oauth/[provider]/callback/route.ts",
      "app/api/internal/auth/discord/route.ts",
      "app/api/v3/auth/discord/callback/route.ts",
      "app/api/internal/auth/staff-oidc/route.ts",
      "app/api/v3/auth/staff-oidc/callback/route.ts",
      `app/api/internal/account/${"git" + "hub"}/connect/route.ts`,
    ]) {
      expect(withFrozen(file), file).toBeGreaterThan(0);
    }
  });
});

describe("the code that emits a permalink emits the fixture string", () => {
  it("builds the unsubscribe link", SLOW, async () => {
    const { unsubscribeApiUrl } = await import("@/lib/email/email");
    expect(
      unsubscribeApiUrl("https://x.test", "tok", "email_scan_complete"),
    ).toBe(
      `https://x.test${sampleOf("UNSUBSCRIBE")}?token=tok&type=email_scan_complete`,
    );
  });

  it("builds the client map entries", () => {
    expect(API.ACCOUNT_UNSUBSCRIBE).toBe(sampleOf("UNSUBSCRIBE"));
    expect(API.AVATAR(42)).toBe(sampleOf("AVATAR"));
    expect(`${API.BADGE}/${sampleOf("BADGE").split("/").pop()}`).toBe(
      sampleOf("BADGE"),
    );
    expect(API.VERSION).toBe(sampleOf("VERSION"));
  });

  // The URL an operator pastes into a console is typed from .env.example and
  // the settings help text, so a stale copy there is as bad as a stale emitter.
  const NAMED =
    /\/api\/[\w.]+\/\S*?(?:callback|webhooks\/stripe|whoami-ip)(?![\w/-])/g;
  const allowed = new Set([
    ...rows.map((r) => r.sample),
    ...["google", "github", "discord"].map((p) => FROZEN.OAUTH_CALLBACK(p)),
  ]);

  it.each([".env.example", "lib/config/registry.ts"])(
    "names no callback, webhook or echo URL except the fixture's, in %s",
    (file) => {
      const named = [...read(file).matchAll(NAMED)].map((m) => m[0]);
      expect(named.length).toBeGreaterThan(0);
      expect(named.filter((p) => !allowed.has(p))).toEqual([]);
    },
  );

  it("tells operators to register the exact URLs", () => {
    const env = read(".env.example");
    for (const key of [
      "STRIPE_WEBHOOK",
      "DISCORD_CALLBACK",
      "WHOAMI_IP",
    ] as const) {
      expect(env, key).toContain(sampleOf(key));
    }
    expect(env).toContain(FROZEN.OAUTH_CALLBACK("github"));
    // Google sign-in was removed in 4.0; its callback stays a permalink that
    // only redirects, so nobody is told to register it any more.
    expect(env).not.toContain(FROZEN.OAUTH_CALLBACK("google"));
    expect(read("lib/config/registry.ts")).toContain(
      sampleOf("STAFF_OIDC_CALLBACK"),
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
  // way no v3 route file is left but these.
  it.each([
    ["with v4 dark", false],
    ["with v4 on", true],
  ])("%s", async (_name, moved) => {
    if (moved) {
      if (!versions.includes("v4")) versions.push("v4");
    }
    const { middleware } = await import("@/middleware");
    for (const row of rows) {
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
    const badge = middleware(
      new NextRequest(`${APP}${sampleOf("BADGE")}`, { method: "GET" }),
    );
    expect(badge.headers.get("cross-origin-resource-policy")).toBe(
      "cross-origin",
    );
    const beside = middleware(
      new NextRequest(`${APP}${FROZEN.BADGE}/scans`, {
        method: "GET",
        headers: { cookie: "vulnradar_session=abc123" },
      }),
    );
    expect(beside.headers.get("cross-origin-resource-policy")).not.toBe(
      "cross-origin",
    );
  });
});
