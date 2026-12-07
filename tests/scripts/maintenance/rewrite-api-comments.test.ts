import { describe, expect, it } from "vitest";

import {
  directoryMoves,
  rewriteComments,
} from "../../../scripts/maintenance/rewrite-api-comments.mjs";

const dirs = directoryMoves({
  "app/api/v3/scan/route.ts": "app/api/v4/scan/route.ts",
  "app/api/v3/scan/tags/route.ts": "app/api/internal/scan/tags/route.ts",
  "app/api/v3/health/route.ts": "app/api/v3/health/route.ts",
});

describe("directoryMoves", () => {
  it("keeps only real moves, longest directory first", () => {
    expect(dirs).toEqual([
      { from: "app/api/v3/scan/tags", to: "app/api/internal/scan/tags" },
      { from: "app/api/v3/scan", to: "app/api/v4/scan" },
    ]);
  });
});

describe("rewriteComments", () => {
  it("rewrites a mention in a comment and leaves code alone", () => {
    const text = [
      "// see app/api/v3/scan/route.ts and app/api/v3/scan/tags.",
      'const file = "app/api/v3/scan/route.ts";',
      "/* app/api/v3/health stays, it is a permalink */",
      "const re = /^https?:\\/\\/app\\/api\\/v3\\/scan/;",
    ].join("\n");
    const out = rewriteComments(text, "a.ts", dirs);
    expect(out.changed).toBe(1);
    expect(out.text).toContain(
      "// see app/api/v4/scan/route.ts and app/api/internal/scan/tags.",
    );
    expect(out.text).toContain('"app/api/v3/scan/route.ts"');
    expect(out.text).toContain("app/api/v3/health stays");
    expect(out.text).toContain("app\\/api\\/v3\\/scan");
  });

  it("leaves a directory that is not a route alone", () => {
    const out = rewriteComments("// app/api/v3/scan/foo/bar", "a.ts", dirs);
    expect(out.changed).toBe(0);
  });
});
