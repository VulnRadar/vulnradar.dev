/**
 * /security says one acknowledgement time, the same constant the contact form
 * and the confirmation email read, and its in-sentence links are underlined
 * InlineLinks with a 24px target.
 *
 * The page promised 48 hours as a literal while the contact form said 24 and
 * the email said "24 to 48": three commitments for one event. Its links were
 * bare text-primary at about 19px.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async () => "security@example.com",
}));

// The shell mounts the nav and footer, which need the locale provider.
vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: React.ReactNode }) => children,
}));

import SecurityPage from "@/app/security/page";
import { SECURITY_ACK_HOURS } from "@/lib/security/response-times";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const source = readFileSync(path.join(ROOT, "app/security/page.tsx"), "utf8");

describe("/security", () => {
  it("states the acknowledgement window from the shared constant", async () => {
    const html = renderToStaticMarkup(await SecurityPage());
    expect(html).toContain(`Within ${SECURITY_ACK_HOURS} hours`);
    expect(source).toContain("SECURITY_ACK_HOURS");
    expect(source).not.toMatch(/Within 48 hours/);
  });

  it("separates its kicker with a colon", async () => {
    const html = renderToStaticMarkup(await SecurityPage());
    expect(html).toContain("Security: responsible disclosure");
    expect(html).not.toMatch(/[\u00b7\u2014\u2013]/);
  });

  it("gives every in-sentence link an underline and a 24px target", async () => {
    const html = renderToStaticMarkup(await SecurityPage());
    // The standalone `text-primary` token, not hover:text-primary on the
    // section anchors, which are icon buttons with their own target.
    const links = [
      ...html.matchAll(
        /<a\b[^>]*class="([^"]*(?:^|\s)text-primary(?:\s[^"]*)?)"/g,
      ),
    ];
    expect(links.length).toBeGreaterThanOrEqual(5);
    for (const [, cls] of links) {
      expect(cls).toContain("underline");
      expect(cls).toContain("py-1.5");
    }
  });

  it("has no bare rounded and no bare text-primary link left", () => {
    expect(source).not.toMatch(/(?:^|[\s"'`])rounded(?=[\s"'`])/m);
    expect(source).not.toContain('className="text-primary hover:underline"');
  });
});
