/**
 * The palette rows say where each thing lives at the right edge, and the
 * footer names the keys. Every command the palette had before stays.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const SRC = fs.readFileSync(
  path.resolve(__dirname, "../../../components/shared/command-palette.tsx"),
  "utf8",
);

describe("command palette rows", () => {
  it("shows a hint on the rows that live inside another page", () => {
    expect(SRC).toContain('hint: "Profile, Developer"');
    expect(SRC).toContain('hint: "Profile"');
    expect(SRC).toContain('hint: "Docs"');
    expect(SRC).toContain("{entry.hint}");
  });

  it("drops the hint on a phone, where the row has no room for it", () => {
    expect(SRC).toContain("max-sm:hidden");
  });

  it("names the keys in the footer on desktop only", () => {
    expect(SRC).toContain("<Kbd>Enter</Kbd> open");
    expect(SRC).toContain("<Kbd>Esc</Kbd> close");
    expect(SRC).toContain("Pages, settings and docs");
    expect(SRC).toContain("hidden items-center gap-1 sm:inline-flex");
  });

  it("keeps every command it had", () => {
    for (const id of [
      "scanner",
      "history",
      "assets",
      "attack-surface",
      "public-scans",
      "repos",
      "compare",
      "shares",
      "teams",
      "badge",
      "schedules",
      "webhooks",
      "api-keys",
      "profile",
      "security",
      "notifications",
      "privacy",
      "billing",
      "admin",
      "docs",
      "docs-api",
      "playground",
      "changelog",
      "contact",
      "pricing",
      "donate",
    ]) {
      expect(SRC, id).toContain(`id: "${id}"`);
    }
  });
});
