import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { EXTENSION_REPO } from "@/lib/config/client-constants";
import { EXTENSION_FACTS } from "../../fixtures/extension/facts";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const page = read("app/docs/extension/page.tsx");
const flat = page.replace(/\s+/g, " ");

describe("the extension page's install section", () => {
  const start = page.indexOf('id="install"');
  const install = page.slice(start, page.indexOf("</DocsSection>", start));

  it("is three steps: store, key, paste", () => {
    const titles = [...install.matchAll(/title: "([^"]+)"/g)].map((m) => m[1]);
    expect(titles).toEqual([
      "Install from the store",
      "Create a key",
      "Paste the key into the extension",
    ]);
  });

  it("still says the store installs update themselves", () => {
    expect(install).toContain("Both update themselves.");
  });

  it("names the path to the key and the tab the profile page reads", () => {
    expect(install).toContain('<DocsUiPath to="profile.developer.apiKeys" />');
  });

  it("names controls the extension really has", () => {
    // The extension's source is in its own repository; its labels as of the
    // move are in tests/fixtures/extension/facts.ts.
    expect(EXTENSION_FACTS.popupFooterSettingsLabel).toBe("Settings");
    expect(EXTENSION_FACTS.optionsTestAndSaveLabel).toBe("Test & Save");
    expect(install).toContain(
      `open ${EXTENSION_FACTS.popupFooterSettingsLabel} from the popup's footer`,
    );
    expect(install).toContain(
      `press ${EXTENSION_FACTS.optionsTestAndSaveLabel}`,
    );
  });

  it("links the source from where a builder needs it", () => {
    expect(install).toContain("github.com/${EXTENSION_REPO}");
    expect(EXTENSION_REPO).toBe("VulnRadar/vulnradar-extension");
    expect(page).not.toContain("tree/main/extension");
  });
});

describe("the extension page reads as a reference, not a history", () => {
  it("drops the three history sentences", () => {
    expect(flat).not.toMatch(/approved the listing/);
    expect(flat).not.toMatch(/used to render only/);
    expect(flat).not.toMatch(/old per-service panel/);
  });

  it("closes on a paragraph with a contact link, not a badge", () => {
    expect(page).toContain("href={ROUTES.CONTACT}");
    expect(flat).not.toMatch(/<Badge[^>]*>\s*Questions about/);
    expect(flat).toContain("Questions about a specific permission prompt?");
  });

  it("keeps every section id", () => {
    for (const id of [
      "overview",
      "install",
      "scanning",
      "reading-a-result",
      "scan-a-link",
      "reputation-card",
      "auto-scan",
      "notifications",
      "signed-in-pages",
      "settings",
      "permissions",
    ]) {
      expect(page, id).toContain(`id="${id}"`);
    }
  });
});
