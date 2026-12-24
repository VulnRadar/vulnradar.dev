/**
 * The maintenance screen lays its two links out with a gap, not a separator
 * glyph. It joined "Sign in" and "Changelog" with an aria-hidden middle dot,
 * one of the separators the copy rules ban (CLAUDE.md "Copy voice"), and the
 * other two failure pages already used a gap.
 */
import { describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("./_intl")).englishIntl(await importOriginal()),
);

import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { MaintenanceScreen } from "@/components/shared/maintenance-screen";

const ROOT = path.resolve(__dirname, "..", "..", "..");

describe("MaintenanceScreen", () => {
  const html = renderToStaticMarkup(
    <MaintenanceScreen message="Back in a few minutes." />,
  );

  it("shows the message and both links", () => {
    expect(html).toContain("Back in a few minutes.");
    expect(html).toContain("Staff sign in");
    expect(html).toContain("Changelog");
  });

  // The layout renders this screen in place of its children, and a Link keeps
  // the layout that is already mounted: clicking one changed the address and
  // left the maintenance screen up. Only a full page load reaches /login.
  it("leaves through full page loads, not client navigation", () => {
    const source = readFileSync(
      path.join(ROOT, "components/shared/maintenance-screen.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/from "next\/link"/);
    expect(html).toMatch(/<a href="\/login"/);
  });

  it("separates the links with spacing, not a glyph", () => {
    expect(html).not.toMatch(/[\u00b7\u2014\u2013]/);
    expect(html).toContain('class="flex gap-6 text-xs"');
  });
});

describe("the failure pages", () => {
  const pages = [
    "app/error.tsx",
    "app/not-found.tsx",
    "app/global-error.tsx",
    "components/shared/maintenance-screen.tsx",
    "components/shared/not-found-view.tsx",
  ];

  it.each(pages)("%s carries no separator glyph in its text", (rel) => {
    const source = readFileSync(path.join(ROOT, rel), "utf8");
    // Comments may name the character; rendered text may not.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/.*$/gm, "$1");
    expect(code).not.toMatch(/[\u00b7\u2014\u2013]/);
    expect(code).not.toMatch(/&(?:middot|mdash|ndash);/);
  });

  it("the error page copies through useCopyFeedback and announces it", () => {
    const source = readFileSync(path.join(ROOT, "app/error.tsx"), "utf8");
    expect(source).toContain("useCopyFeedback");
    expect(source).toContain("<CopiedAnnouncement");
    expect(source).not.toMatch(/setTimeout|copyToClipboard/);
    expect(source).toContain('aria-label={t("copyErrorId")}');
  });
});
