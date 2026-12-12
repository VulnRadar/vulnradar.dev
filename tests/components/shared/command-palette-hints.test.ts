/**
 * The palette rows say where each thing lives at the right edge, and the
 * footer names the keys. Every command the palette had before stays.
 */
import { describe, expect, it } from "vitest";

import fs from "node:fs";
import { word } from "./_intl";
import path from "node:path";

const SRC = fs.readFileSync(
  path.resolve(__dirname, "../../../components/shared/command-palette.tsx"),
  "utf8",
);

describe("command palette rows", () => {
  it("shows a hint on the rows that live inside another page", () => {
    expect(SRC).toContain('hint: t("paletteHintProfileDeveloper")');
    expect(SRC).toContain('hint: t("paletteHintProfile")');
    expect(SRC).toContain('hint: t("paletteHintDocs")');
    expect(SRC).toContain("{entry.hint}");
    expect(word("common", "paletteHintProfileDeveloper", "en")).toBe(
      "Profile, Developer",
    );
    expect(word("common", "paletteHintProfile", "en")).toBe("Profile");
    expect(word("common", "paletteHintDocs", "en")).toBe("Docs");
  });

  it("drops the hint on a phone, where the row has no room for it", () => {
    expect(SRC).toContain("max-sm:hidden");
  });

  it("names the keys in the footer on desktop only", () => {
    expect(SRC).toContain('<Kbd>{t("paletteKeyEnter")}</Kbd>');
    expect(SRC).toContain('{t("paletteOpen")}');
    expect(SRC).toContain('<Kbd>{t("paletteKeyEsc")}</Kbd>');
    expect(SRC).toContain('{t("paletteClose")}');
    expect(SRC).toContain('{t("paletteFooter")}');
    expect(word("common", "paletteFooter", "en")).toBe(
      "Pages, settings and docs",
    );
    expect(SRC).toContain("hidden items-center gap-1 sm:inline-flex");
  });

  it("sends Scan privacy to the Privacy tab and export and deletion to the Data tab", () => {
    // Export and deletion moved to their own Data tab; a row still called
    // "Privacy and data" landed someone looking for scan visibility there.
    expect(SRC).not.toContain("Privacy and data");
    const row = (id: string) =>
      SRC.slice(
        SRC.indexOf(`id: "${id}"`),
        SRC.indexOf("},", SRC.indexOf(`id: "${id}"`)),
      );
    expect(row("privacy")).toContain("?tab=privacy");
    expect(row("data")).toContain("?tab=data");
    expect(row("data")).toContain('label: t("paletteEntryData")');
    expect(word("common", "paletteEntryData", "en")).toBe(
      "Export or delete your data",
    );
  });

  it("opens tickets at /support and keeps Contact as its own entry", () => {
    const row = (id: string) =>
      SRC.slice(
        SRC.indexOf(`id: "${id}"`),
        SRC.indexOf("},", SRC.indexOf(`id: "${id}"`)),
      );
    expect(row("support-tickets")).toContain("ROUTES.SUPPORT");
    expect(row("contact")).toContain("ROUTES.CONTACT");
    expect(row("inbox")).toContain("ROUTES.NOTIFICATIONS");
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
      "data",
      "billing",
      "admin",
      "docs",
      "docs-api",
      "playground",
      "changelog",
      "contact",
      "inbox",
      "support-tickets",
      "pricing",
      "donate",
    ]) {
      expect(SRC, id).toContain(`id: "${id}"`);
    }
  });
});
