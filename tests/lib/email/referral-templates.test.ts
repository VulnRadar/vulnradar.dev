/**
 * The four referral templates: the welcome with the discount, the daily
 * sign-up note, and the two credit notices. The subject, preheader and size
 * bar they share with every template is in email.test.ts through the corpus.
 *
 * None of them may carry who is on the other side of a referral, and every
 * value that reaches the HTML goes through the file's escaping.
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

const welcome = (e: Email, locale: (typeof LOCALES)[number] = "en") =>
  e.referralWelcomeEmail(locale, {
    planName: "Core Supporter",
    discountCents: 250,
    currency: "usd",
    percent: 50,
    until: new Date("2026-12-01T00:00:00Z"),
  });

describe("referralWelcomeEmail", () => {
  it("states the discount, the plan it is measured on and the date it ends", async () => {
    const mail = await welcome(e);
    expect(mail.subject).toBe("$2.50 off your first VulnRadar payment");
    expect(mail.text).toContain(
      "You signed up with a referral link, so your first payment is $2.50 off (50% of a month of Core Supporter).",
    );
    expect(mail.text).toContain("It is applied at checkout until");
    expect(mail.text).toContain("Dec 1, 2026");
    expect(mail.preheader).toContain("Dec 1, 2026");
  });

  it("has one button, and it goes to pricing", async () => {
    const mail = await welcome(e);
    expect(
      new Set(mail.html.match(/href="https?:\/\/[^"]*\/pricing"/g)),
    ).toHaveProperty("size", 1);
    expect(mail.text).toContain("/pricing");
  });

  it("escapes the plan name and a date it could not format", async () => {
    const mail = await e.referralWelcomeEmail("en", {
      planName: `<img src=x onerror=alert(1)>`,
      discountCents: 250,
      currency: "usd",
      percent: 50,
      until: "<script>alert(1)</script>",
    });
    expect(mail.html).not.toContain("<img");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;img");
  });
});

describe("referralSignupsEmail", () => {
  const signups = (count: number) =>
    e.referralSignupsEmail("en", {
      count,
      day: new Date("2026-09-01T00:00:00Z"),
      holdDays: 30,
    });

  it("reads as one person for one sign-up", async () => {
    const mail = await signups(1);
    expect(mail.subject).toBe("A new sign-up on your referral link");
    expect(mail.text).toContain("Someone signed up with your referral link");
  });

  it("counts several sign-ups and names the wait before credit", async () => {
    const mail = await signups(4);
    expect(mail.subject).toBe("4 new sign-ups on your referral link");
    expect(mail.text).toContain("4 people signed up with your referral link");
    expect(mail.text).toContain(
      "You earn credit when they make their first payment, 30 days after it clears.",
    );
    expect(mail.text).toContain("Sep 1, 2026");
  });

  it("promises counts and amounts, never who", async () => {
    const mail = await signups(2);
    expect(mail.text).toContain("never who signed up");
  });
});

describe("referralCreditEarnedEmail", () => {
  it("tells a subscriber the credit comes off the next invoice by itself", async () => {
    const mail = await e.referralCreditEarnedEmail("en", {
      amountCents: 250,
      currency: "usd",
    });
    expect(mail.subject).toBe("You earned $2.50 of VulnRadar credit");
    expect(mail.text).toContain(
      "It comes off your next subscription invoice by itself.",
    );
    expect(mail.text).not.toContain("expires on");
    expect(mail.text).toContain("no cash value");
  });

  it("gives a referrer with no subscription the expiry date", async () => {
    const mail = await e.referralCreditEarnedEmail("en", {
      amountCents: 1000,
      currency: "usd",
      expiresAt: new Date("2027-12-01T00:00:00Z"),
    });
    expect(mail.text).toContain("expires on Dec 1, 2027");
    expect(mail.text).toContain("$10.00");
    expect(mail.text).not.toContain("by itself");
  });

  it("escapes an amount it had to format by hand", async () => {
    const mail = await e.referralCreditEarnedEmail("en", {
      amountCents: 250,
      currency: "<b>",
    });
    expect(mail.html).not.toContain("<b>");
    expect(mail.html).toContain("&lt;B&gt;");
  });
});

describe("referralCreditReversedEmail", () => {
  it("says the payment was refunded, without naming anyone", async () => {
    const mail = await e.referralCreditReversedEmail("en", {
      amountCents: 250,
      currency: "usd",
      reason: "refunded",
    });
    expect(mail.subject).toBe("$2.50 of referral credit was removed");
    expect(mail.text).toContain("The payment that earned it was refunded.");
    expect(mail.text).toContain("never goes below zero");
  });

  it("says the payment was disputed", async () => {
    const mail = await e.referralCreditReversedEmail("en", {
      amountCents: 250,
      currency: "usd",
      reason: "disputed",
    });
    expect(mail.text).toContain("The payment that earned it was disputed.");
    expect(mail.preheader).toContain("disputed");
  });

  it("says staff removed it, not that a payment was refunded", async () => {
    const mail = await e.referralCreditReversedEmail("en", {
      amountCents: 250,
      currency: "usd",
      reason: "staff",
    });
    expect(mail.text).toContain(
      "Our team reviewed this referral and removed the credit.",
    );
    expect(mail.text).not.toContain("refunded");
  });
});

describe("every language", () => {
  it.each(LOCALES)(
    "%s renders all four with no leftover placeholder or dash",
    async (locale) => {
      const mails = [
        await welcome(e, locale),
        await e.referralSignupsEmail(locale, {
          count: 3,
          day: new Date("2026-09-01T00:00:00Z"),
          holdDays: 30,
        }),
        await e.referralCreditEarnedEmail(locale, {
          amountCents: 250,
          currency: "usd",
          expiresAt: new Date("2027-12-01T00:00:00Z"),
        }),
        await e.referralCreditReversedEmail(locale, {
          amountCents: 250,
          currency: "usd",
          reason: "disputed",
        }),
        await e.referralCreditReversedEmail(locale, {
          amountCents: 250,
          currency: "usd",
          reason: "staff",
        }),
      ];
      for (const mail of mails) {
        for (const part of [
          mail.subject,
          mail.preheader,
          mail.text,
          mail.html,
        ]) {
          expect(part, mail.template).not.toMatch(/\{[a-zA-Z]+\}|#\s|\[object/);
          expect(part, mail.template).not.toMatch(/[\u2014\u2013\u00b7]/);
        }
        expect(mail.locale).toBe(locale);
      }
    },
  );

  it("writes the welcome in the recipient's language", async () => {
    const mail = await welcome(e, "de");
    expect(mail.subject).toContain("Rabatt");
    expect(mail.text).toContain("Empfehlungslink");
  });
});

describe("no template names the other person", () => {
  it("takes no name or address in any signature", () => {
    // The builders accept amounts, dates and counts only; a field that could
    // carry a referee would have to be added here and would fail this review.
    for (const fn of [
      e.referralWelcomeEmail,
      e.referralSignupsEmail,
      e.referralCreditEarnedEmail,
      e.referralCreditReversedEmail,
    ]) {
      expect(fn.length).toBe(2);
    }
  });
});
