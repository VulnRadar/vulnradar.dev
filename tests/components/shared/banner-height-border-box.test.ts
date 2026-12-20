import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The fixed banners publish their height for the header to sit under.
// contentRect leaves out padding, so the impersonation banner (py-2) covered
// the top 16px of the header for the whole session.
const PUBLISHERS = [
  "components/admin/impersonation-banner.tsx",
  "components/shared/site-notifications.tsx",
  "components/shared/cookie-notice.tsx",
];

describe("banner height variables", () => {
  it.each(PUBLISHERS)("%s publishes its border-box height", (file) => {
    const src = readFileSync(file, "utf8");
    expect(src).toContain("entry.borderBoxSize[0]?.blockSize");
    expect(src).not.toMatch(/`\$\{entry\.contentRect\.height\}px`/);
  });
});
