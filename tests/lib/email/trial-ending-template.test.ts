/**
 * The reminder before a free trial charges (trialEndingEmail). The subject,
 * preheader and size bar it shares with every template is in email.test.ts
 * through the corpus; this is what only it promises: the date, the card and
 * the amount of the first charge, the referral discount when there is one, a
 * single button that opens the cancel confirm without cancelling, and no
 * unsubscribe footer because it is the notice of a charge.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOCALES } from "@/lib/i18n/config";

vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail: vi.fn() }) },
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
}));

type Email = typeof import("@/lib/email/email");
let e: Email;

beforeEach(async () => {
  e = await import("@/lib/email/email");
});

const input = {
  planName: "Pro Supporter",
  days: 7,
  trialEnd: new Date("2026-09-08T00:00:00Z"),
  amountCents: 1000,
  currency: "usd",
  interval: "month",
  cardLast4: "4242",
  discountCents: 0,
};

describe("trialEndingEmail", () => {
  it("says when, which card and how much, for the first month", async () => {
    const mail = await e.trialEndingEmail("en", input);
    const lead =
      "Your 7-day trial of Pro Supporter ends on Sep 8, 2026. On that day your card ending 4242 is charged $10.00 for the first month, unless you cancel before then.";
    expect(mail.text).toContain(lead);
    expect(mail.html).toContain(lead);
    expect(mail.subject).toBe(
      "Your VulnRadar Pro Supporter trial ends on Sep 8, 2026",
    );
    expect(mail.preheader).toBe(
      "$10.00 is charged on Sep 8, 2026 unless you cancel before then.",
    );
    expect(mail.text).not.toContain("referral discount");
  });

  it("names the first year for a yearly plan and says 'your card' without one to name", async () => {
    const mail = await e.trialEndingEmail("en", {
      ...input,
      interval: "year",
      cardLast4: null,
    });
    expect(mail.text).toContain(
      "On that day your card is charged $10.00 for the first year",
    );
    expect(mail.text).not.toContain("ending");
  });

  it("adds the referral discount line when the first invoice has one", async () => {
    const mail = await e.trialEndingEmail("en", {
      ...input,
      amountCents: 500,
      discountCents: 500,
    });
    expect(mail.text).toContain(
      "is charged $5.00 for the first month, unless you cancel before then. Your referral discount of $5.00 is already taken off that amount.",
    );
    expect(mail.html).toContain(
      "Your referral discount of $5.00 is already taken off that amount.",
    );
  });

  it("has one button, and it opens the billing section with the cancel confirm", async () => {
    const mail = await e.trialEndingEmail("en", input);
    const links = mail.html.match(/href="https?:\/\/[^"]*\/profile[^"]*"/g);
    expect(new Set(links)).toHaveProperty("size", 1);
    expect(links?.[0]).toContain("/profile?tab=billing&amp;cancel=1");
    expect(mail.text).toContain("Review or cancel");
    expect(mail.text).toContain("/profile?tab=billing&cancel=1");
  });

  it("escapes the plan name and a date it could not format", async () => {
    const mail = await e.trialEndingEmail("en", {
      ...input,
      planName: `<img src=x onerror=alert(1)>`,
      trialEnd: "<script>alert(1)</script>",
    });
    expect(mail.html).not.toContain("<img");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;img");
  });

  it("never prints a card value that is not four digits", async () => {
    const mail = await e.trialEndingEmail("en", {
      ...input,
      cardLast4: "<b>1</b>",
    });
    expect(mail.text).toContain("your card is charged");
    expect(mail.html).not.toContain("<b>1</b>");
  });

  it.each(LOCALES)(
    "renders in %s with the amount and the date",
    async (locale) => {
      const mail = await e.trialEndingEmail(locale, {
        ...input,
        discountCents: 250,
      });
      expect(mail.locale).toBe(locale);
      expect(mail.text).toContain("4242");
      expect(mail.text).toMatch(/10[.,]00/);
      expect(mail.text).toContain("2026");
      expect(mail.text).not.toMatch(/\{(plan|date|amount|last4|interval)\}/);
    },
  );

  it("goes out with no unsubscribe footer", async () => {
    const mail = await e.trialEndingEmail("en", input);
    // The template hands sendEmail no unsubscribe token, which is what puts
    // the footer and the List-Unsubscribe header on optional mail.
    expect(Object.keys(mail)).not.toContain("unsubscribeToken");
    expect(mail.text).not.toMatch(/unsubscribe/i);
  });
});
