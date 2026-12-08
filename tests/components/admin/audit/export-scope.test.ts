import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The export route answers 400 to an unfiltered request without scope=all,
// so the "Full log, every page" menu has to ask for everything by name.
describe("audit log export menu", () => {
  it("asks the export route for the full log explicitly", () => {
    const src = readFileSync(
      path.join(process.cwd(), "components/admin/audit/audit-log.tsx"),
      "utf8",
    );
    expect(src).toContain("Full log, every page");
    expect(src).toMatch(/audit-log\/export\?format=\$\{format\}&scope=all/);
  });
});
