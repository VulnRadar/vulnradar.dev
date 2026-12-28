import { describe, it, expect } from "vitest";
import { mergeFindingsAcrossPages, checkIdOf } from "@/lib/scanner/crawl-merge";
import { generateId } from "@/lib/scanner/_helpers";
import { runSyncChecks } from "@/lib/scanner/engine";
import type { Vulnerability } from "@/lib/scanner/types";

/**
 * A crawl of a Moodle site came back with 3,177 findings where a single-page
 * scan of the same site reported under a hundred. Every finding was repeated
 * once per crawled page, because a finding's id folds in the page URL and the
 * crawl merged by id alone. These tests pin the merge that replaced it.
 */
function finding(
  checkId: string,
  page: string,
  evidence: string,
  severity: Vulnerability["severity"] = "medium",
): Vulnerability {
  return {
    id: `${checkId}--${Buffer.from(page).toString("base64url").slice(0, 6)}`,
    title: checkId,
    severity,
    category: "headers",
    description: "",
    evidence,
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
  } as Vulnerability;
}

const MAIN = "https://moodle.example.test/";

const PAGES = Array.from(
  { length: 30 },
  (_unused, i) => `https://moodle.example.test/mod/forum/discuss.php?d=${i}`,
);

describe("mergeFindingsAcrossPages", () => {
  it("builds ids from the quote as it was, and never hands that quote on", () => {
    const key = (end: string) => "q8Zr2LpX7vKd93NfTbWc61Hs" + end;
    const comment = (value: string) =>
      `<!doctype html><html><head><title>x</title></head><body><!-- admin password: ${value} --></body></html>`;
    const found = (value: string) =>
      runSyncChecks(MAIN, new Headers(), comment(value)).findings.filter(
        (f) => checkIdOf(f.id) === "sensitive-comments",
      );
    const [page] = found(key("YmJg40Ua"));
    expect(page.evidence).not.toContain(key("YmJg40Ua"));

    const [one] = mergeFindingsAcrossPages(
      [{ url: MAIN, findings: [page] }],
      MAIN,
    );
    const asBefore = finding(
      "sensitive-comments",
      MAIN,
      page.evidence.replace("q8Zr****40Ua", key("YmJg40Ua")),
    );
    expect(one.id).toBe(
      mergeFindingsAcrossPages([{ url: MAIN, findings: [asBefore] }], MAIN)[0]
        .id,
    );
    expect(Object.getOwnPropertySymbols(one)).toEqual([]);
    expect(JSON.stringify([page, one])).not.toContain(key(""));

    // The host's own findings never passed through the page checks' masking.
    const [host] = mergeFindingsAcrossPages(
      [{ url: MAIN, findings: [asBefore] }],
      MAIN,
    );
    expect(host.evidence).toBe(page.evidence);

    // Two passwords that read the same once masked are still two.
    expect(
      mergeFindingsAcrossPages(
        [
          { url: MAIN, findings: found(key("AAAA40Ua")) },
          { url: PAGES[0], findings: found(key("BBBB40Ua")) },
        ],
        MAIN,
      ),
    ).toHaveLength(2);
  });

  it("reports a problem found on every page once, and lists the pages", () => {
    const merged = mergeFindingsAcrossPages(
      PAGES.map((url) => ({
        url,
        findings: [
          finding(
            "csp-missing",
            url,
            "Header 'Content-Security-Policy' is not present in the response.",
            "high",
          ),
          finding(
            "hsts-missing",
            url,
            "Header 'Strict-Transport-Security' is not present in the response.",
            "high",
          ),
        ],
      })),
      MAIN,
    );

    expect(merged).toHaveLength(2);
    for (const f of merged) {
      expect(f.affectedPages).toHaveLength(30);
    }
  });

  it("collapses evidence that only differs by the page's own address", () => {
    const merged = mergeFindingsAcrossPages(
      PAGES.slice(0, 5).map((url) => ({
        url,
        findings: [
          finding("mixed-content", url, `${url} loads http://cdn.example/a.js`),
        ],
      })),
      MAIN,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].affectedPages).toHaveLength(5);
  });

  it("keeps genuinely different findings from the same check apart", () => {
    const merged = mergeFindingsAcrossPages(
      [
        {
          url: PAGES[0],
          findings: [finding("inline-secret", PAGES[0], "token sk_live_AAA")],
        },
        {
          url: PAGES[1],
          findings: [finding("inline-secret", PAGES[1], "token sk_live_BBB")],
        },
      ],
      MAIN,
    );
    expect(merged).toHaveLength(2);
    expect(merged.every((f) => f.affectedPages === undefined)).toBe(true);
  });

  it("gives the same problem the same id whatever order the pages came in", () => {
    const groups = [
      { url: PAGES[0], findings: [finding("x", PAGES[0], "same", "low")] },
      { url: PAGES[1], findings: [finding("x", PAGES[1], "same", "high")] },
      { url: PAGES[2], findings: [finding("y", PAGES[2], "other", "low")] },
    ];
    const forward = mergeFindingsAcrossPages(groups, MAIN);
    // Reversed pages and swapped severities: the first and the most severe
    // instance are now different pages, and neither may move the id.
    const reversed = mergeFindingsAcrossPages(
      [
        { url: PAGES[2], findings: [finding("y", PAGES[2], "other", "high")] },
        { url: PAGES[1], findings: [finding("x", PAGES[1], "same", "low")] },
        { url: PAGES[0], findings: [finding("x", PAGES[0], "same", "high")] },
      ],
      MAIN,
    );
    const idOf = (list: typeof forward, check: string) =>
      list.find((f) => checkIdOf(f.id) === check)!.id;
    expect(idOf(reversed, "x")).toBe(idOf(forward, "x"));
    expect(idOf(reversed, "y")).toBe(idOf(forward, "y"));
    expect(idOf(forward, "x")).not.toBe(idOf(forward, "y"));
  });

  it("reports one problem once when pages only have it a different number of times", () => {
    const crawl = (counts: number[], order = counts.map((_c, i) => i)) =>
      mergeFindingsAcrossPages(
        order.map((i) => ({
          url: PAGES[i],
          findings: [
            finding("inline", PAGES[i], `${counts[i]} elements have a style.`),
          ],
        })),
        MAIN,
      );
    const mixed = crawl([12, 3, 40]);
    expect(mixed).toHaveLength(1);
    expect(mixed[0].affectedPages).toEqual(PAGES.slice(0, 3));
    expect(crawl([12, 3, 40], [2, 0, 1])[0].id).toBe(mixed[0].id);

    // Pages that agree keep the id made from the whole text, so marks stay.
    expect(crawl([3, 3])[0].id).toBe(
      generateId("inline", MAIN, "3 elements have a style."),
    );
  });

  it("still keeps apart findings that name different things after the count", () => {
    const merged = mergeFindingsAcrossPages(
      ["session", "cart"].map((name, i) => ({
        url: PAGES[i],
        findings: [
          finding("cookie", PAGES[i], `1 cookie(s) missing Secure: ${name}`),
        ],
      })),
      MAIN,
    );
    expect(merged).toHaveLength(2);
  });

  it("derives the id from the main URL, so another site cannot share it", () => {
    const groups = [
      { url: PAGES[0], findings: [finding("x", PAGES[0], "same")] },
    ];
    const here = mergeFindingsAcrossPages(groups, MAIN)[0].id;
    const there = mergeFindingsAcrossPages(groups, "https://other.test/")[0].id;
    expect(checkIdOf(here)).toBe("x");
    expect(here).not.toBe(there);
  });

  it("shows the most severe instance when pages disagree on severity", () => {
    const merged = mergeFindingsAcrossPages(
      [
        { url: PAGES[0], findings: [finding("x", PAGES[0], "same", "low")] },
        { url: PAGES[1], findings: [finding("x", PAGES[1], "same", "high")] },
      ],
      MAIN,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].severity).toBe("high");
  });

  it("keeps the highest confidence across pages, with that page's reasons", () => {
    const surest = {
      ...finding("csp-missing", PAGES[1], "same", "medium"),
      confidence: 95,
      confidenceFactors: [
        { source: "evidence" as const, effect: 95, reason: "Read directly." },
      ],
    };
    const merged = mergeFindingsAcrossPages(
      [
        {
          url: PAGES[0],
          findings: [
            {
              ...finding("csp-missing", PAGES[0], "same", "high"),
              confidence: 60,
              confidenceFactors: [
                { source: "evidence", effect: 60, reason: "A guess." },
              ],
            },
          ],
        },
        { url: PAGES[1], findings: [surest] },
        {
          url: PAGES[2],
          findings: [
            { ...finding("csp-missing", PAGES[2], "same"), confidence: 70 },
          ],
        },
      ],
      MAIN,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].severity).toBe("high");
    expect(merged[0].confidence).toBe(95);
    expect(merged[0].confidenceFactors).toEqual(surest.confidenceFactors);
  });

  it("leaves a finding seen on a single page without a page list", () => {
    const merged = mergeFindingsAcrossPages(
      [{ url: PAGES[0], findings: [finding("only-here", PAGES[0], "x")] }],
      MAIN,
    );
    expect(merged[0].affectedPages).toBeUndefined();
  });

  it("reads the check id off a finding id", () => {
    expect(checkIdOf("csp-missing--a1b2c3")).toBe("csp-missing");
    expect(checkIdOf("async-spf-record-uses-soft-fail-all---mjf6oe")).toBe(
      "async-spf-record-uses-soft-fail-all",
    );
    expect(checkIdOf("no-suffix")).toBe("no-suffix");
  });
});
