/**
 * The host context is compact rows inside headed panels on the Host tab, not a
 * stack of cards: each panel draws a row (label, status, action) and no card
 * of its own, the group panel supplies the border and the rules between rows,
 * and a row decides what to show from the width of its panel (a container
 * query), so the same row fits a half-width panel on a desktop and the full
 * width on a phone.
 */
import fs from "node:fs";
import { englishFor } from "./_english";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) =>
  fs.readFileSync(path.join(process.cwd(), rel), "utf8");

const ROW_PANELS = [
  "components/scanner/response-headers.tsx",
  "components/scanner/screenshot-panel.tsx",
  "components/scanner/dns-records-panel.tsx",
  "components/scanner/port-scan-panel.tsx",
  "components/scanner/software-inventory-panel.tsx",
  "components/scanner/threat-intel-panel.tsx",
  "components/scanner/third-party-lookups-panel.tsx",
  "components/scanner/subdomain-discovery.tsx",
  "components/scanner/panel-refresh.tsx",
];

describe("host rows", () => {
  it.each(ROW_PANELS)("%s draws no card of its own", (file) => {
    const src = read(file);
    expect(src).not.toContain("rounded-xl border border-border bg-card");
    expect(src).not.toContain("rounded-xl border border-border/50 bg-card/50");
  });

  it("gives the optional chips, bars and dates of a collapsed row a container query, not a screen breakpoint", () => {
    for (const file of ROW_PANELS) {
      // Comments talk about the old breakpoints; only code counts.
      const src = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      expect(src, file).not.toMatch(/hidden [^"]*\bsm:(flex|inline|block)\b/);
    }
    expect(read("components/scanner/dns-records-panel.tsx")).toContain(
      "@xl:flex",
    );
    expect(read("components/scanner/response-headers.tsx")).toContain(
      "@xl:block",
    );
  });

  it("keeps the status of a security headers row to its count, with the full words for a screen reader", () => {
    const src = read("components/scanner/response-headers.tsx");
    // The count and the sentence for a screen reader are two messages.
    expect(src).toContain('t("headersSetCount"');
    expect(src).toContain('t("headersSetCountAria"');
    expect(englishFor("headersSetCount")).toBe("{present} of {total}");
    expect(englishFor("headersSetCountAria")).toContain("security headers set");
  });

  it("lays the lookup links in two columns only when the rail is wide", () => {
    const src = read("components/scanner/third-party-lookups-panel.tsx");
    expect(src).toContain("@lg:grid-cols-2");
    expect(src).not.toMatch(/(?<![@\w])lg:grid-cols-2/);
  });

  it("puts the rows in an @container divided by rules inside each host panel", () => {
    const src = read("components/scanner/scan-result-detail.tsx");
    expect(src).toContain("@container");
    expect(src).toContain("divide-y divide-border/50");
  });
});

describe("tags and notes in the Notes tab", () => {
  it("are plain sections under an h2, with no card, no icon and no h3", () => {
    for (const file of [
      "components/history/history-tags-card.tsx",
      "components/history/history-notes.tsx",
    ]) {
      const src = read(file);
      expect(src, file).toContain("<h2");
      expect(src, file).not.toContain("<h3");
      expect(src, file).not.toContain(
        "rounded-xl border border-border bg-card",
      );
      expect(src, file).not.toContain("MessageSquare");
    }
    expect(read("components/history/history-tags-card.tsx")).not.toContain(
      "<Tag ",
    );
  });

  it("still edit a note in a modal and add a tag in a dialog", () => {
    expect(read("components/history/history-notes.tsx")).toContain(
      "EditDialog",
    );
    expect(read("components/history/scan-tags.tsx")).toContain("EditDialog");
  });
});
