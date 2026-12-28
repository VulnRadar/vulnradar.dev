import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { resolveMovedAnchor } from "@/lib/docs/moved-anchors";
import { EXPIRY_PRESETS } from "@/components/scanner/share-expiry";
import { withEnglish } from "../../components/scanner/_english";

const read = (file: string) => readFileSync(file, "utf8");
const page = read("app/docs/sharing/page.tsx");
const flat = page.replace(/\s+/g, " ");
const entry = DOCS_PAGES.find((item) => item.href === "/docs/sharing")!;

describe("/docs/sharing as a guide", () => {
  it("opens with who can see what, a three-row table, then the share steps", () => {
    expect(entry.toc.slice(0, 3).map((item) => item.id)).toEqual([
      "who-can-see",
      "unverified-sites",
      "share-links",
    ]);
    const table = page.slice(
      page.indexOf('id="who-can-see"'),
      page.indexOf('id="share-links"'),
    );
    expect(table.match(/\bsurface: "/g)).toHaveLength(3);
    const steps = page.slice(
      page.indexOf('id="share-links"'),
      page.indexOf('id="public-scans"'),
    );
    expect(steps.match(/<DocsStep\b/g)).toHaveLength(4);
    expect(flat).toContain('title="Share one scan with a link"');
  });

  it("names the share modal and the switches as the app does", () => {
    const modal = withEnglish(read("components/scanner/share-modal.tsx"));
    for (const label of ["List in Public Scans", "Link expires"]) {
      expect(modal).toContain(label);
      expect(flat).toContain(label);
    }
    expect(
      withEnglish(read("components/scanner/scan-actions-menu.tsx")),
    ).toContain("Share this scan");
    for (const preset of EXPIRY_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
    }
    expect(page).toContain("EXPIRY_PRESETS");
    expect(flat).not.toContain("7/30/90");
  });

  it("leaves no column name, SQL fragment or migration number in the copy", () => {
    const copy = page.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(copy).not.toMatch(
      /share_token|share_publicly_listed|is_public|scan_history|host_reputation|SHA-256|migration \d/,
    );
    expect(copy).not.toMatch(/IS NOT NULL|= true/);
  });

  it("sent #compare to triage, and no longer has the section", () => {
    expect(page).not.toContain('id="compare"');
    expect(entry.toc.map((item) => item.id)).not.toContain("compare");
    expect(resolveMovedAnchor("/docs/sharing", "#compare")).toBe(
      "/docs/triage#compare",
    );
    expect(read("app/docs/triage/page.tsx")).toContain('id="compare"');
  });

  it("forwards the two merged sections to the table that replaced them", () => {
    for (const hash of ["#overview", "#redaction"]) {
      expect(resolveMovedAnchor("/docs/sharing", hash)).toBe(
        "/docs/sharing#who-can-see",
      );
    }
  });

  it("links host reports to the reports page and names the badge snippets", () => {
    expect(flat).toContain('href="/docs/reports"');
    expect(flat).toContain('href="/docs/results#grade"');
    const badge = read("components/badge/badge-preview.tsx");
    for (const label of ['label="HTML"', 'label={t("snippetMarkdown")}']) {
      expect(badge).toContain(label);
    }
    expect(badge).toContain('label={t("snippetImageUrl")}');
    expect(badge).toContain('t("scopeTitle")');
    expect(flat).toContain("Update from anyone");
  });
});

describe("a signed-in scan is private unless you make it public (owner decision D25)", () => {
  it("is said on the sharing page's table of who sees what", () => {
    expect(flat).toContain(
      "A scan with a login attached stays private until you switch Keep this scan private off for it.",
    );
  });

  it("is left to the sharing page, which the account page points at", () => {
    const account = read("app/docs/account-security/page.tsx").replace(
      /\s+/g,
      " ",
    );
    expect(account).toContain('href="/docs/sharing#who-can-see"');
    expect(account).not.toContain("neither follows this default");
  });

  it("matches what the route does", () => {
    const route = read("app/api/v4/scan/authenticated/route.ts");
    expect(route).toContain("parsed.data.isPublic === true");
    expect(read("lib/scanner/scan-form-privacy.ts")).toContain(
      "isPublic: false",
    );
  });
});
