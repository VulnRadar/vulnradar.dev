import { describe, expect, it } from "vitest";
import { SCAM_REPORTS_SQL } from "@/lib/database/schema/09-scam-reports.mjs";
import { decisionTarget, siteOf } from "@/lib/scanner/scam/decision-target";
import { SCAM_TYPES, reportableLink } from "@/lib/scanner/scam/report-shared";

const OWN = "our-scanner.example";
const targetOf = (link: string) => {
  const url = new URL(link);
  return decisionTarget(url, url.search !== "", OWN);
};

describe("what one decision covers", () => {
  it.each([
    ["https://www.shop.example/a?b=1", "shop.example"],
    ["https://pay.shop.co.uk/", "shop.co.uk"],
    ["https://shop.example./", "shop.example"],
    ["http://203.0.113.9/x", "203.0.113.9"],
    // A tenant of a platform is its own site, never the platform.
    ["https://sam.github.io/pay", "sam.github.io"],
    ["https://sam.pages.dev/", "sam.pages.dev"],
    ["https://sam.eu.org/", "sam.eu.org"],
  ])("%s: the site %s", (link, target) => {
    expect(targetOf(link)).toEqual({ scope: "site", target });
  });

  it.each([
    ["https://bit.ly/abc", "bit.ly/abc"],
    ["https://github.io/", "github.io"],
    ["https://pages.dev/a/", "pages.dev/a"],
    ["https://eu.org/a", "eu.org/a"],
    ["https://co.uk/", "co.uk"],
    ["https://sites.google.com/view/sam", "sites.google.com/view/sam"],
    [
      "https://docs.google.com/forms/d/1FAIpQLSe0abc/viewform?x=1",
      "docs.google.com/forms/d/1FAIpQLSe0abc/viewform",
    ],
  ])("%s: only that page, never the shared host", (link, target) => {
    expect(targetOf(link)).toEqual({ scope: "link", target });
  });

  it("has nothing to decide where the query named the page", () => {
    expect(targetOf("https://www.youtube.com/watch?v=abc")).toBe("notOnePage");
    expect(targetOf("https://bit.ly/?abc")).toBe("notOnePage");
  });

  it("never covers this server's own site", () => {
    expect(targetOf("https://our-scanner.example/x")).toBe("ownSite");
    expect(targetOf("https://www.our-scanner.example/")).toBe("ownSite");
    expect(siteOf("sam.our-scanner.example").site).toBe(OWN);
  });
});

describe("the part of a link that is reported", () => {
  it.each([
    [
      "https://sam:pw@shop.example/a?token=s3cret#s3cret",
      "https://shop.example/a?",
    ],
    ["https://shop.example/a#s3cret", "https://shop.example/a"],
    ["https://shop.example/a#x?y", "https://shop.example/a"],
  ])("%s", (link, kept) => {
    expect(reportableLink(new URL(link))).toBe(kept);
    expect(reportableLink(new URL(kept))).toBe(kept);
  });
});

it("offers the types the database takes", () => {
  const list = /scam_type IN \(([^)]+)\)/.exec(SCAM_REPORTS_SQL)![1]!;
  expect(list.split(",").map((s) => s.trim().slice(1, -1))).toEqual([
    ...SCAM_TYPES,
  ]);
});
