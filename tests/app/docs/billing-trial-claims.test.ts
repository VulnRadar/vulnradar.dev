import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

import { toc } from "@/components/docs/toc/billing";

const prose = (file: string) =>
  readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{" "\}/g, " ")
    .replace(/&rsquo;/g, "’")
    .replace(/\s+/g, " ");

const billing = prose("app/docs/billing/page.tsx");
const referral = prose("app/legal/referral-program/page.tsx");

describe("/docs/billing free trial section", () => {
  it("is a section in the page and in the table of contents", () => {
    expect(billing).toContain('<DocsSection id="free-trial"');
    expect(toc.map((item) => item.id)).toContain("free-trial");
  });

  it("names the operator switches", () => {
    expect(billing).toContain("<InlineCode>TRIALS_ENABLED</InlineCode>");
    expect(billing).toContain("<InlineCode>TRIAL_DAYS</InlineCode>");
  });

  it("says the trial needs a card, runs on any plan and is one per person", () => {
    expect(billing).toContain("any paid plan can be tried first");
    expect(billing).toContain("A card is required before the trial starts");
    expect(billing).toContain("One trial per person, across all plans");
    expect(billing).toContain(
      "the account, its email address (normalised, so plus-addressing and dots do not make a new one) and the card",
    );
  });

  it("says cancelling is free and switching plan keeps the end date", () => {
    expect(billing).toContain("nothing is charged");
    expect(billing).toContain("Switching plan keeps the end date.");
  });

  it("no longer claims there is no trial of a paid plan", () => {
    expect(billing).not.toContain("There is no free trial of a paid plan");
  });

  it("says the referral discount comes off the first paid invoice", () => {
    expect(billing).toContain("it comes off the first paid invoice");
  });
});

describe("referral program terms and trials", () => {
  it("says the discount comes off the first paid invoice after a free trial", () => {
    expect(referral).toContain(
      "After a free trial, the discount comes off the first paid invoice",
    );
  });
});
