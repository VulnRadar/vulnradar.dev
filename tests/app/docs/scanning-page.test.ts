import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { MAX_SPEC_TARGETS } from "@/lib/scanner/spec-import";
import { resolveMovedAnchor } from "@/lib/docs/moved-anchors";
import { englishFor } from "../../components/scanner/_english";

const read = (file: string) => readFileSync(file, "utf8");
const page = read("app/docs/scanning/page.tsx");
const flat = page.replace(/\s+/g, " ");

describe("/docs/scanning", () => {
  it("is a real page with its own metadata", () => {
    expect(existsSync("app/docs/scanning/layout.tsx")).toBe(true);
    expect(read("app/docs/scanning/layout.tsx")).toContain(
      'path: "/docs/scanning"',
    );
  });

  it("has a nav entry whose label is the page's own title", () => {
    const entry = DOCS_PAGES.find((item) => item.href === "/docs/scanning");
    expect(entry?.label).toBe("Scanning a Site");
    expect(flat).toContain('title="Scanning a Site"');
  });

  it.each([
    "modes",
    "bulk",
    "options",
    "panels",
    "authentication",
    "spec-import",
    "robots",
    "sends-and-refuses",
    "sends",
    "refuses",
    "next",
  ])("has the %s section the registry's table of contents links to", (id) => {
    const entry = DOCS_PAGES.find((item) => item.href === "/docs/scanning");
    expect(entry?.toc.map((item) => item.id)).toContain(id);
    expect(flat).toContain(`id="${id}"`);
  });

  it("quotes the spec target cap from the importer", () => {
    expect(MAX_SPEC_TARGETS).toBeGreaterThan(0);
    expect(flat).toContain("{MAX_SPEC_TARGETS} targets");
    expect(flat).not.toMatch(/\b50 targets\b/);
  });

  it("states the same file limit the form enforces", () => {
    expect(read("components/scanner/scan-form.tsx")).toContain(
      "SPEC_MAX_BYTES = 5 * 1024 * 1024",
    );
    expect(flat).toContain("at most 5 MB");
  });

  it("names the sign-in methods the form offers", () => {
    // The form names each method by a catalog key; the docs quote its English.
    const form = read("components/scanner/inline-auth-form.tsx");
    for (const [key, label] of [
      ["authMethodForm", "Form login"],
      ["authMethodHeader", "Header / token"],
      ["authMethodCookie", "Cookie"],
    ]) {
      expect(form).toContain(`labelKey: "${key}"`);
      expect(englishFor(key)).toBe(label);
      expect(flat).toContain(`method: "${label}"`);
    }
  });

  it("sends readers to billing for plan numbers instead of restating them", () => {
    expect(flat).toContain('href="/docs/billing#plans"');
    expect(page).not.toMatch(
      /\b(Free|Core Supporter|Pro Supporter|Elite Supporter)\b/,
    );
  });

  it("has no em dash, en dash or middle dot in the copy", () => {
    expect(page).not.toMatch(/[\u2014\u2013\u00b7]/);
  });

  it("moved bulk, robots.txt and the refusal rules in as sections", () => {
    expect(flat).toContain('id="bulk" title="Bulk scanning"');
    expect(flat).toContain('id="robots" title="Keeping pages out of a scan"');
    expect(flat).toContain('title="What the scanner sends and refuses"');
    expect(flat).toContain("User-agent: ${APP_NAME}");
  });

  it("sends the old bulk anchor on scheduled scans here", () => {
    expect(resolveMovedAnchor("/docs/scheduled-scans", "#bulk")).toBe(
      "/docs/scanning#bulk",
    );
  });

  it("quotes the scanner's User-Agent token and the batch budget from the code", () => {
    expect(page).toContain("{SCANNER_UA_PRODUCT}");
    expect(page).toContain("{CONFIG_BULK_SCAN_TIMEOUT_SECONDS}");
    expect(page).toContain('apiPath("/scan/bulk")');
  });

  it("describes the refusals the safe fetch really makes", () => {
    const guard = read("lib/scanner/safe-fetch.ts");
    expect(guard).toContain("pinToResolvedIp");
    expect(guard).toContain("cross_host_redirect");
    expect(flat).toContain("DNS rebinding");
    expect(flat).toContain("Every redirect hop is checked again");
    expect(flat).toContain("refused outright with a 403");
  });

  it("says a signed-in scan is private unless you make that one scan public (D25)", () => {
    expect(flat).toContain(
      "a signed-in scan is private unless you make that one scan public",
    );
    expect(flat).toContain("the account default does not apply");
    expect(flat).toContain("isPublic: true");
    expect(read("app/api/v4/scan/authenticated/route.ts")).toContain(
      "parsed.data.isPublic === true",
    );
  });
});
