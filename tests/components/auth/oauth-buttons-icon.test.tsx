import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { SiDiscord } from "react-icons/si";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SURFACES = [
  "components/auth/oauth-buttons.tsx",
  "components/profile/tabs/profile-social-tab.tsx",
  "components/modals/discord-profile-modal.tsx",
  "components/profile/tabs/developer/webhooks-section.tsx",
];

describe("Discord icon", () => {
  it.each(SURFACES)("%s uses SiDiscord, not a pasted path", (file) => {
    const src = readFileSync(path.join(ROOT, file), "utf8");
    expect(src).toContain('from "react-icons/si"');
    expect(src).toContain("<SiDiscord");
    expect(src).not.toContain("M20.317");
  });

  it("renders hidden from assistive tech and sized by class", () => {
    const html = renderToStaticMarkup(
      <SiDiscord className="h-4 w-4" aria-hidden="true" />,
    );
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('class="h-4 w-4"');
  });
});
