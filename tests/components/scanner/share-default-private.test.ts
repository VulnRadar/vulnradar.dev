import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

describe("sharing a scan is a private link until the owner lists it", () => {
  const menu = read("components/scanner/scan-actions-menu.tsx");

  it("starts the share dialog's listing switch off", () => {
    expect(menu).toContain("useState(false);\n  const [togglingShareListing");
  });

  it("only reads a share as listed when the response says true", () => {
    expect(menu).toContain("data.publiclyListed === true");
    expect(menu).not.toMatch(/publiclyListed \?\? true/);
  });

  it("makes the column default off for new accounts without touching stored values", () => {
    const schema = read("lib/database/schema/02-features.mjs");
    expect(schema).toContain(
      "ADD COLUMN IF NOT EXISTS share_publicly_listed_by_default BOOLEAN NOT NULL DEFAULT false",
    );
    expect(schema).toContain(
      "ALTER COLUMN share_publicly_listed_by_default SET DEFAULT false",
    );
    expect(schema).not.toMatch(/UPDATE\s+users[^;]*share_publicly_listed/i);
    expect(schema).not.toMatch(
      /UPDATE\s+scan_history[^;]*share_publicly_listed/i,
    );
  });
});
