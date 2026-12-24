import { describe, expect, it } from "vitest";

import * as registry from "@/lib/api/route-registry";
import {
  BATCHES,
  classify,
  namesMovedRoute,
  rewritePathStrings,
  rewriteSpecifiers,
  stringsOf,
} from "../../../scripts/maintenance/move-api-routes.mjs";
import { readPre40Routes } from "../../_helpers/api-routes";

const routes = classify(registry, readPre40Routes());

describe("classify", () => {
  it("splits the 168 v3 files into 10 permalinks, 19 v4 files and 139 internal ones", () => {
    const count = (space: string) =>
      routes.filter((route: { space: string }) => route.space === space).length;
    expect(routes).toHaveLength(168);
    expect(count("permalink")).toBe(10);
    expect(count("v4")).toBe(19);
    expect(count("internal")).toBe(139);
  });

  it("puts every internal file in exactly one batch", () => {
    for (const route of routes.filter(
      (r: { space: string }) => r.space === "internal",
    )) {
      const first = route.dir.split("/")[0];
      const owners = Object.entries(BATCHES).filter(([, prefixes]) =>
        (prefixes as string[]).includes(first),
      );
      expect(owners, route.file).toHaveLength(1);
    }
  });

  it("keeps the badge token a permalink and its static siblings internal", () => {
    const space = (dir: string) =>
      routes.find((r: { dir: string }) => r.dir === dir)?.space;
    expect(space("badge/[token]")).toBe("permalink");
    expect(space("badge/scans")).toBe("internal");
    expect(space("badge/site")).toBe("internal");
    expect(space("auth/me")).toBe("v4");
    expect(space("webhooks/stripe")).toBe("permalink");
    expect(space("webhooks/[id]")).toBe("internal");
  });
});

describe("rewriteSpecifiers", () => {
  const moves = new Map([
    ["app/api/v3/admin/route.ts", "app/api/internal/admin/route.ts"],
    [
      "tests/app/api/v3/auth/_test-harness.ts",
      "tests/app/api/internal/auth/_test-harness.ts",
    ],
  ]);
  const exists = (file: string) =>
    [
      "app/api/v3/admin/route.ts",
      "tests/app/api/v3/auth/_test-harness.ts",
      "lib/api/api-utils.ts",
    ].includes(file);

  it("follows an @/ specifier, in an import and in vi.mock", () => {
    const text = [
      'import { GET } from "@/app/api/v3/admin/route";',
      'vi.mock("@/app/api/v3/admin/route", () => ({}));',
      'import { x } from "@/lib/api/api-utils";',
    ].join("\n");
    const out = rewriteSpecifiers(
      text,
      "tests/lib/x.test.ts",
      "tests/lib/x.test.ts",
      moves,
      exists,
    );
    expect(out.changed).toBe(2);
    expect(out.text).toContain('"@/app/api/internal/admin/route"');
    expect(out.text).not.toContain("app/api/v3/admin");
    expect(out.text).toContain('"@/lib/api/api-utils"');
  });

  it("recomputes a relative specifier across spaces, from the file's new place", () => {
    const out = rewriteSpecifiers(
      'import { h } from "../_test-harness";',
      "tests/app/api/v3/auth/me/route.test.ts",
      "tests/app/api/v4/auth/me/route.test.ts",
      moves,
      exists,
    );
    expect(out.text).toBe(
      'import { h } from "../../../internal/auth/_test-harness";',
    );
  });

  it("leaves a relative specifier alone when both ends move together", () => {
    const out = rewriteSpecifiers(
      'import { h } from "../_test-harness";',
      "tests/app/api/v3/auth/login/route.test.ts",
      "tests/app/api/internal/auth/login/route.test.ts",
      moves,
      exists,
    );
    expect(out.changed).toBe(0);
  });
});

describe("rewritePathStrings", () => {
  const dirs = [
    { from: "app/api/v3/scan", to: "app/api/v4/scan" },
    { from: "app/api/v3/admin", to: "app/api/internal/admin" },
  ];

  it("rewrites a route file and a bare directory inside strings only", () => {
    const text = [
      "// app/api/v3/scan/route.ts stays in a comment",
      'const a = "app/api/v3/scan/route.ts";',
      "const b = `../app/api/v3/admin`;",
      'const c = "app/api/v3/scan/crawl/route.ts";',
      'const d = "@/app/api/v3/scan/route";',
    ].join("\n");
    const out = rewritePathStrings(text, "a.test.ts", dirs);
    expect(out.changed).toBe(2);
    expect(out.text).toContain("// app/api/v3/scan/route.ts stays");
    expect(out.text).toContain('"app/api/v4/scan/route.ts"');
    expect(out.text).toContain("`../app/api/internal/admin`");
    expect(out.text).toContain('"app/api/v3/scan/crawl/route.ts"');
    expect(out.text).toContain('"@/app/api/v3/scan/route"');
  });
});

describe("the --verify reader", () => {
  const moved = new Set(["admin", "scan", "scan/crawl", "auth/login"]);

  it("flags a moved route file, and a directory above moved routes", () => {
    expect(namesMovedRoute("admin/route.ts", moved)).toBe(true);
    expect(namesMovedRoute("scan/crawl", moved)).toBe(true);
    expect(namesMovedRoute("auth", moved)).toBe(true);
  });

  it("leaves a route that has not moved alone, even with moved routes below it", () => {
    const routeDirs = new Set(["scan", "scan/crawl", "scan/tags"]);
    const partly = new Set(["scan/tags"]);
    expect(namesMovedRoute("scan/route.ts", partly, routeDirs)).toBe(false);
    expect(namesMovedRoute("scan/tags/route.ts", partly, routeDirs)).toBe(true);
  });

  it("leaves a permalink, and an unmoved route beside moved ones, alone", () => {
    expect(
      namesMovedRoute("auth/oauth/[provider]/callback/route.ts", moved),
    ).toBe(false);
    expect(namesMovedRoute("webhooks/stripe/route.ts", moved)).toBe(false);
  });

  it("reads strings, template parts and the joined string arguments of a call", () => {
    const found = stringsOf(
      [
        '// "app/api/v3/admin" in a comment',
        'join(ROOT, "app", "api", "v3", "admin", "route.ts");',
        "const t = `app/api/v3/${x}`;",
      ].join("\n"),
      "a.ts",
    ).map((s: { text: string }) => s.text);
    expect(found).toContain("app/api/v3/admin/route.ts");
    expect(found).toContain("app/api/v3/");
    expect(found.some((t: string) => t.includes("comment"))).toBe(false);
  });
});
