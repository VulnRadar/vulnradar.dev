import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DOCUMENTED_SESSION_ONLY,
  INTERNAL_ANONYMOUS,
  PERMALINKS,
  PREFIX,
  V3_PERMALINKS,
  V4_ROUTES,
} from "@/lib/api/route-registry";
import { PUBLIC_PATHS } from "@/lib/config/public-paths";
import { REPO_ROOT, listApiRouteFiles } from "../_helpers/api-routes";

/**
 * The shape of app/api after the 4.0.0 move (spec section 2), so a route file
 * cannot appear in the wrong space without a reviewed edit to the registry:
 *
 * - app/api/v3 holds the v3 spellings of the permalinks (V3_PERMALINKS) and
 *   nothing else, and they retire with v3;
 * - every file under app/api/v4 is a V4_ROUTES row, and every row has a file;
 * - app/api has no directory besides the three spaces, the permalinks and the
 *   catch-all, so adding one means adding a row to PERMALINKS in
 *   lib/api/route-registry.ts.
 */

const routes = listApiRouteFiles();
const inSpace = (space: string) => routes.filter((r) => r.space === space);
const templates = (space: string) => inSpace(space).map((r) => r.template);

describe("app/api after the move", () => {
  it("has only the three spaces, the permalinks and the catch-all at its top", () => {
    const dirs = readdirSync(join(REPO_ROOT, "app", "api"), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(dirs).toEqual(
      [
        "[...path]",
        "account",
        "auth",
        "avatar",
        "badge",
        "health",
        "internal",
        "security-txt",
        "v3",
        "v4",
        "version",
        "webhooks",
        "whoami-ip",
      ].sort(),
    );
  });

  it("keeps only the v3 spellings of the permalinks under app/api/v3", () => {
    const old = V3_PERMALINKS.map((link) => link.template);
    expect(old).toHaveLength(10);
    expect(templates("v3").sort()).toEqual([...old].sort());
    // No permalink that stays carries a version.
    for (const link of PERMALINKS) {
      expect(link.template, link.template).not.toMatch(/^\/api\/v\d+\//);
    }
  });

  it("has a V4_ROUTES row for every file under app/api/v4, and a file for every row", () => {
    const files = templates("v4").map((t) => t.slice(PREFIX.V4.length));
    expect(files.sort()).toEqual(V4_ROUTES.map((r) => r.template).sort());
    expect(files).toHaveLength(35);
  });

  it("serves every permalink and the catch-all from app/api itself", () => {
    expect(templates("root").sort()).toEqual(
      ["/api/*path", ...PERMALINKS.map((link) => link.template)].sort(),
    );
  });

  it("counts 234 route files: 10 v3 spellings, 35 v4, 176 internal, 12 permalinks and the catch-all", () => {
    expect(inSpace("v3")).toHaveLength(10);
    expect(inSpace("v4")).toHaveLength(35);
    expect(inSpace("internal")).toHaveLength(176);
    expect(inSpace("root")).toHaveLength(13);
    expect(routes).toHaveLength(234);
  });
});

describe("the registry against the tree", () => {
  const internal = new Set(
    templates("internal").map((t) => t.slice(PREFIX.INTERNAL.length)),
  );

  it("names only real internal routes as anonymous or documented", () => {
    for (const entry of INTERNAL_ANONYMOUS) {
      expect(internal.has(entry.template), entry.template).toBe(true);
    }
    for (const template of DOCUMENTED_SESSION_ONLY) {
      expect(internal.has(template), template).toBe(true);
    }
  });

  // A reviewed snapshot: adding an anonymous internal route is a decision,
  // and CODEOWNERS reviews the registry it is made in.
  it("lets exactly the reviewed internal routes through without a session", () => {
    expect(INTERNAL_ANONYMOUS.map((entry) => entry.template)).toEqual([
      "/auth/login",
      "/auth/signup",
      "/auth/forgot-password",
      "/auth/reset-password",
      "/auth/accept-tos",
      "/auth/verify-email",
      "/auth/resend-verification",
      "/auth/2fa/verify",
      "/auth/2fa/email-send",
      "/auth/oauth/info",
      "/auth/oauth/:provider",
      "/auth/discord",
      "/auth/staff-oidc",
      "/auth/staff-oidc/info",
      "/auth/staff-invite/:token",
      "/account/language",
      "/ai/info",
      "/billing/plan-limits",
      "/config/client",
      "/contact",
      "/link-check",
      "/scam-report",
      "/host/:hostname",
      "/host/:hostname/trend",
      "/shared/:token",
      "/shared/:token/screenshot",
      "/public-scans",
      "/notifications/active",
    ]);
  });

  it("keeps PUBLIC_PATHS to pages", () => {
    expect(PUBLIC_PATHS.filter((p) => p.startsWith("/api/"))).toEqual([]);
  });
});

describe("the routing spike's fixture", () => {
  /** The statements of aliasRewrite, with types and whitespace dropped. */
  const bodyOf = (file: string) => {
    const text = readFileSync(join(REPO_ROOT, file), "utf8");
    const start = text.indexOf("export function aliasRewrite(");
    const open = text.indexOf("{\n", text.indexOf(")", start));
    const close = text.indexOf("\n}", open);
    return text
      .slice(open, close)
      .replace(/\s+/g, "")
      .replace(/:NextResponse|:NextRequest|:string|:\{[^}]*\}/g, "");
  };

  it("rewrites exactly the way lib/api/rewrite.ts does, so the spike proves the real construction", () => {
    expect(bodyOf("tests/spike/fixture/lib/alias.js")).toBe(
      bodyOf("lib/api/rewrite.ts"),
    );
  });
});
