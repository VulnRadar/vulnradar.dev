import { describe, expect, it, vi } from "vitest";
import { LOCALES } from "@/lib/i18n/config";
import {
  bulkScanCompleteEmail,
  type BulkScanOutcome,
} from "@/lib/email/bulk-scan-email";

// The translator reaches the recipient lookup, which loads the pool.
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const summary = { critical: 1, high: 1, medium: 0, low: 0, info: 0, total: 2 };

function outcome(scanId: number, status: BulkScanOutcome["status"]) {
  return {
    scanId,
    url: `https://site-${scanId}.example.com/`,
    status,
    summary: status === "completed" ? summary : null,
  } satisfies BulkScanOutcome;
}

const HISTORY = "https://scan.example.com/history";

describe("bulkScanCompleteEmail", () => {
  it("totals findings across the completed URLs and counts the rest as unfinished", async () => {
    const mail = await bulkScanCompleteEmail(
      [outcome(1, "completed"), outcome(2, "completed"), outcome(3, "failed")],
      HISTORY,
      "en",
    );
    expect(mail.subject).toBe("Bulk scan complete: 4 findings across 2 URLs");
    expect(mail.text).toContain("2 of 3 URLs scanned, 4 findings in total");
    expect(mail.text).toContain("1 URL did not finish");
  });

  it("caps the listed URLs so a large batch is not a large email", async () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      outcome(i + 1, "completed"),
    );
    const mail = await bulkScanCompleteEmail(many, HISTORY, "en");
    expect(mail.text.match(/^- https:/gm)).toHaveLength(25);
    expect(mail.text).toContain("and 15 more URLs");
  });

  it("escapes a URL in the HTML body", async () => {
    const mail = await bulkScanCompleteEmail(
      [{ ...outcome(1, "completed"), url: "https://x.example.com/?a=<b>" }],
      HISTORY,
      "en",
    );
    expect(mail.html).not.toContain("<b>");
  });

  it("lists each URL with what it came to, and mutes one that did not finish", async () => {
    const mail = await bulkScanCompleteEmail(
      [outcome(1, "completed"), outcome(2, "failed")],
      HISTORY,
      "en",
    );
    expect(mail.html).toContain("https://site-1.example.com/");
    expect(mail.html).toContain("2 findings");
    expect(mail.html).toContain("Did not finish");
    expect(mail.html).toContain("1 URL did not finish, so it is not in");
  });

  it("links to the history page it is given", async () => {
    const mail = await bulkScanCompleteEmail(
      [outcome(1, "completed")],
      HISTORY,
      "en",
    );
    expect(mail.text).toContain(HISTORY);
  });

  it("writes the mail in the recipient's language from the catalog", async () => {
    const mail = await bulkScanCompleteEmail(
      [outcome(1, "completed"), outcome(2, "completed"), outcome(3, "failed")],
      HISTORY,
      "de",
    );
    expect(mail.locale).toBe("de");
    expect(mail.subject).toBe("Stapelscan abgeschlossen: 4 Funde in 2 URLs");
    expect(mail.text).toContain("2 von 3 URLs gescannt");
    expect(mail.text).toContain("1 URL wurde nicht fertig");
    expect(mail.html).toContain("Berichte öffnen");
    expect(mail.html).toContain("Nicht fertig geworden");
    expect(mail.subject).not.toMatch(/Bulk scan|finding/);
  });

  it("prints the severity words in the recipient's language", async () => {
    const de = await bulkScanCompleteEmail(
      [outcome(1, "completed")],
      HISTORY,
      "de",
    );
    expect(de.html).toContain("Kritisch");
    expect(de.html).not.toContain("Critical");
    const en = await bulkScanCompleteEmail(
      [outcome(1, "completed")],
      HISTORY,
      "en",
    );
    expect(en.html).toContain("Critical");
  });

  it("formats the count the way the recipient's language writes it", async () => {
    const many = Array.from({ length: 1500 }, (_, i) =>
      outcome(i + 1, "completed"),
    );
    const de = await bulkScanCompleteEmail(many, HISTORY, "de");
    const en = await bulkScanCompleteEmail(many, HISTORY, "en");
    expect(de.subject).toContain("3.000 Funde");
    expect(en.subject).toContain("3,000 findings");
  });

  it.each(LOCALES)(
    "renders every part in %s without a missing key",
    async (locale) => {
      const many = Array.from({ length: 30 }, (_, i) =>
        outcome(i + 1, i % 5 === 0 ? "failed" : "completed"),
      );
      const mail = await bulkScanCompleteEmail(many, HISTORY, locale);
      for (const part of [mail.subject, mail.preheader, mail.text, mail.html]) {
        expect(part).not.toMatch(/emailDigest|\{|undefined/);
      }
      expect(mail.text).toContain(HISTORY);
    },
  );
});
