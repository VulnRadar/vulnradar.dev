/**
 * The landing page's two code samples copy through the shared hook and
 * announce it (ux-a11y-4), instead of a hand-rolled boolean and timeout with
 * a button name that flips to "copied".
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(
  join(process.cwd(), "components/landing/landing-api-example.tsx"),
  "utf8",
);

describe("landing-api-example copy buttons", () => {
  it("use useCopyFeedback and render CopiedAnnouncement", () => {
    expect(src).toContain("useCopyFeedback()");
    expect(src).toContain("<CopiedAnnouncement");
  });

  it("no longer reach for the clipboard or a timer directly", () => {
    expect(src).not.toContain("copyToClipboard");
    expect(src).not.toContain("setTimeout");
  });

  it("keep a static accessible name, from the catalog", () => {
    expect(src).toContain('aria-label={t("apiExample.copyAria", { label })}');
    expect(src).not.toMatch(/snippet copied/);
  });

  it("announce the copy with the translated noun", () => {
    expect(src).toContain('noun={t("apiExample.copySnippetNoun", { label })}');
  });
});
