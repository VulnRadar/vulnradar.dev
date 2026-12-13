import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { FROZEN } from "@/lib/api/frozen-paths";

/**
 * legacyV3() was the stop-gap that kept a public entry of the API map on its
 * v3 alias until the dashboard read the v4 contract. Every entry is now built
 * by pub(), int() or FROZEN, so a v3 path in client-constants.ts is either a
 * permalink read from FROZEN or the old helper creeping back.
 */
const SOURCE = readFileSync(
  path.resolve(__dirname, "../../lib/config/client-constants.ts"),
  "utf8",
);

describe("lib/config/client-constants.ts", () => {
  it("has no legacyV3 helper", () => {
    expect(SOURCE).not.toMatch(/legacyV3/);
  });

  it("spells no /api/v3 path: the permalinks come from FROZEN", () => {
    expect(SOURCE).not.toMatch(/\/api\/v3/);
  });

  it("still reaches the v3 permalinks it needs through FROZEN", () => {
    expect(SOURCE).toContain("FROZEN.OPENAPI_V3");
    expect(FROZEN.OPENAPI_V3).toBe("/api/v3/openapi.json");
  });
});
