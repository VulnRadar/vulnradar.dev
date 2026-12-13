/**
 * The refreshed email shell and blocks (wave 8f4, ui-refresh-emails): the
 * severity strip, the finding rows, the note with its rail, the one button,
 * the footer's reason and recipient, and what a hostile hostname, ticket
 * subject or team name can and cannot do in the templates that print one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  emailButton,
  emailCodeBlock,
  emailDetailPanel,
  emailFindingRows,
  emailLayout,
  emailNote,
  emailRowList,
  severityStrip,
} from "@/lib/email/layout";
import { buildTemplateCorpus } from "./_template-corpus";

const sendMailMock = vi.fn();
vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail: sendMailMock }) },
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
}));

const TOKEN = "11111111-2222-3333-4444-555555555555";

const shell = {
  content: "<p>body</p>",
  appName: "VulnRadar",
  appUrl: "https://vulnradar.dev",
  logoSrc: "https://vulnradar.dev/email-logo.png",
  supportEmail: "support@vulnradar.dev",
};

describe("severityStrip", () => {
  it("draws a dot, a count and a word for every severity it was given", () => {
    const html = severityStrip(
      { critical: 1, high: 2, medium: 0, low: 4, info: 0 },
      "7 findings in this scan",
    );
    for (const word of ["Critical", "High", "Medium", "Low", "Info"]) {
      expect(html).toContain(` ${word}</span>`);
    }
    expect(html).toContain("7 findings in this scan");
    // Colour is never the only carrier: a zero is a hollow dot, a count is a
    // filled one, and both sit next to their number.
    expect(html.match(/&#9679;/g)).toHaveLength(3);
    expect(html.match(/&#9675;/g)).toHaveLength(2);
  });

  it("draws only the severities it was told about", () => {
    const html = severityStrip({ critical: 1, high: 2 }, "3 new");
    expect(html).toContain(" Critical</span>");
    expect(html).toContain(" High</span>");
    expect(html).not.toContain("Medium");
    expect(html).not.toContain("Info");
  });

  it("gives the bar one segment per non-zero severity, summing to the track", () => {
    const html = severityStrip(
      { critical: 1, high: 2, medium: 3, low: 4, info: 0 },
      "10",
    );
    const widths = [...html.matchAll(/<td width="(\d+)%" height="6"/g)].map(
      (m) => Number(m[1]),
    );
    expect(widths).toHaveLength(4);
    expect(widths.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("has no bar at all when nothing was found", () => {
    const html = severityStrip({ critical: 0, high: 0 }, "0 findings");
    expect(html).not.toContain('height="6"');
    expect(html).toContain("&#9675;");
  });

  it("stacks the word under its number on a phone", () => {
    const html = emailLayout({
      ...shell,
      content: severityStrip({ critical: 1 }, "1"),
    });
    expect(html).toContain(".sv-l{display:block!important");
  });
});

describe("emailFindingRows", () => {
  const rows = [
    { severity: "critical", title: "A", context: "/.git/config" },
    { severity: "high", title: "B" },
  ];

  it("titles the list with its count and gives each row a severity word", () => {
    const html = emailFindingRows("New since your last scan", 2, rows);
    expect(html).toContain("New since your last scan");
    expect(html).toContain(">2</span>");
    expect(html).toContain("&#9679;</span> Critical");
    expect(html).toContain("&#9679;</span> High");
    expect(html).toContain("/.git/config");
  });

  it("accepts a count that is a phrase, for a list cut short", () => {
    const html = emailFindingRows("New", "showing 3 of 10", rows);
    expect(html).toContain("showing 3 of 10");
  });

  it("escapes a severity it does not know instead of trusting it", () => {
    const html = emailFindingRows("x", 1, [
      { severity: "<img src=x onerror=1>", title: "t" },
    ]);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
  });

  it("treats a prototype key as unknown, not as a severity", () => {
    expect(() =>
      emailFindingRows("x", 1, [{ severity: "toString", title: "t" }]),
    ).not.toThrow();
  });
});

describe("the one button", () => {
  it("is the brand blue under the dark text, and never the salmon one", () => {
    const html = emailButton("https://vulnradar.dev/x", "Open");
    expect(html).toContain("#60a5fa");
    expect(html).not.toMatch(/#fca5a5/i);
    // Outlook still gets its VML button.
    expect(html).toContain("<v:roundrect");
    expect(html).toContain("<w:anchorlock/>");
  });

  it("escapes the href it writes into an attribute", () => {
    const html = emailButton('https://x.test/?a=1&b="><script>', "Go");
    expect(html).not.toContain('"><script>');
    expect(html).toContain("&amp;b=&quot;&gt;&lt;script&gt;");
  });
});

describe("emailNote", () => {
  it("is a neutral panel with a 3px rail, not a tinted box", () => {
    const html = emailNote("Careful", "bad");
    expect(html).toContain('width="3"');
    expect(html).toContain("v-fl-bad");
    // The old red fill and its edge are gone.
    expect(html).not.toContain("#3d0f12");
    expect(html).not.toContain("#5c1a1e");
  });
});

describe("panels", () => {
  it("separates detail rows with hairlines and collapses them on a phone", () => {
    const html = emailDetailPanel([
      { label: "A", value: "1" },
      { label: "B", value: "2" },
    ]);
    expect(html.match(/border-top:1px solid/g)).toHaveLength(2);
    const doc = emailLayout({ ...shell, content: html });
    expect(doc).toContain(".v-dd{padding-top:2px!important");
  });

  it("escapes the names in a row list and mutes a row that did not finish", () => {
    const html = emailRowList([
      { name: "https://a.test/?x=<b>", value: "3 findings" },
      { name: "https://b.test/", value: "Did not finish", dim: true },
    ]);
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("Did not finish");
  });

  it("captions a code under the code", () => {
    const html = emailCodeBlock("482913", "Works for 10 minutes, once");
    expect(html).toContain("482913");
    expect(html).toContain("Works for 10 minutes, once");
  });
});

describe("the shell", () => {
  it("puts the kind of message across from the logo", () => {
    const html = emailLayout({ ...shell, label: "Scan alert" });
    expect(html).toContain("Scan alert</td>");
  });

  it("draws no label cell when there is none", () => {
    const html = emailLayout(shell);
    expect(html).not.toContain('align="right" class="v-t2"');
  });

  it("names the switch only on mail that has a preferences link", () => {
    const gated = emailLayout({
      ...shell,
      unsubscribeUrl: "https://vulnradar.dev/unsubscribe?token=t",
      reasonHtml: "scan reports are on for your account.",
    });
    expect(gated).toContain("scan reports are on for your account.");
    expect(gated).toContain("Manage email preferences");

    const service = emailLayout({
      ...shell,
      reasonHtml: "scan reports are on for your account.",
    });
    expect(service).not.toContain("scan reports are on");
    expect(service).not.toContain("Manage email preferences");
    expect(service).toContain("has no unsubscribe link");
  });

  it("prints and escapes the recipient", () => {
    const html = emailLayout({ ...shell, recipient: "a<b>@example.test" });
    expect(html).toContain("Sent to a&lt;b&gt;@example.test");
    expect(html).not.toContain("a<b>@");
  });

  it("links the footer in the brand blue", () => {
    const html = emailLayout(shell);
    expect(html).toMatch(
      /<a href="mailto:support@vulnradar\.dev" class="v-a" style="color:#60a5fa/,
    );
  });
});

describe("rendered through sendEmail", () => {
  beforeEach(() => {
    vi.resetModules();
    sendMailMock.mockReset();
    sendMailMock.mockResolvedValue({ messageId: "x" });
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_USER = "user@example.com";
    process.env.SMTP_PASS = "pw";
  });

  async function send(
    mail: { subject: string; text: string; html: string } & Record<
      string,
      unknown
    >,
    extra: Record<string, unknown> = {},
  ) {
    const { sendEmail } = await import("@/lib/email/email");
    await sendEmail({
      to: "sam@example.test",
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      template: mail.template as string | undefined,
      ...extra,
    });
    return sendMailMock.mock.calls[0][0] as { html: string; text: string };
  }

  it("labels a scan alert, names its switch and says who it went to", async () => {
    const email = await import("@/lib/email/email");
    const mail = await email.criticalFindingsEmail(
      "en",
      "https://shop.example.test/",
      [{ title: "T", severity: "critical" }],
      [],
    );
    const sent = await send(mail, {
      unsubscribeToken: TOKEN,
      unsubscribeColumn: "email_critical_findings",
    });
    expect(sent.html).toContain("Scan alert</td>");
    expect(sent.html).toContain(
      "critical findings alerts are on for your account",
    );
    expect(sent.html).toContain("Sent to sam@example.test");
    expect(sent.html).toContain("Manage email preferences");
  });

  it("gives a security notice no switch and no preferences link", async () => {
    const email = await import("@/lib/email/email");
    const mail = await email.newLoginEmail(
      "en",
      { kind: "newSession" },
      "203.0.113.24",
      {
        ipAddress: "203.0.113.24",
        userAgent: "Mozilla/5.0 Chrome/120",
      },
    );
    const sent = await send(mail);
    expect(sent.html).toContain("Security</td>");
    expect(sent.html).toContain("has no unsubscribe link");
    expect(sent.html).not.toContain("Manage email preferences");
    expect(sent.html).not.toContain("are on for your account");
  });

  it("uses no salmon fill on any button in the whole corpus", async () => {
    const email = await import("@/lib/email/email");
    const corpus = await buildTemplateCorpus(email);
    for (const t of corpus) {
      expect(t.html, t.name).not.toMatch(/fillcolor="#fca5a5"/i);
      expect(t.html, t.name).not.toMatch(/background-color:#fca5a5/i);
    }
  });

  it("escapes a hostile host in every scan report that prints one", async () => {
    const email = await import("@/lib/email/email");
    const { bulkScanCompleteEmail } =
      await import("@/lib/email/bulk-scan-email");
    const hostile = `https://x.test/"><img src=x onerror=alert(1)>`;
    const summary = {
      critical: 1,
      high: 1,
      medium: 0,
      low: 0,
      info: 0,
      total: 2,
    };
    const mails = [
      await email.scanCompleteEmail("en", hostile, summary, 2800),
      await email.scanCompleteEmail(
        "en",
        "<img src=x onerror=alert(1)>",
        summary,
        2800,
      ),
      await email.scheduledScanCompleteEmail(
        "en",
        `<b>name</b>`,
        hostile,
        summary,
        3100,
      ),
      await email.criticalFindingsEmail(
        "en",
        hostile,
        [{ title: "<script>x</script>", severity: "critical" }],
        [{ title: "<script>y</script>", severity: "high" }],
      ),
      await email.postureDigestEmail("en", {
        siteCount: 1,
        newFindings: [
          { title: "<script>x</script>", severity: "high", url: hostile },
        ],
        newFindingsTotal: 1,
        newCriticalCount: 0,
        newHighCount: 1,
        currentOpenCount: 1,
        previousOpenCount: 0,
        trend: "up",
        windowDays: 7,
      }),
      await bulkScanCompleteEmail(
        [
          {
            scanId: 1,
            url: hostile,
            status: "completed",
            summary,
          },
          { scanId: 2, url: hostile, status: "failed", summary: null },
        ],
        "https://vulnradar.dev/history",
        "en",
      ),
    ];
    for (const m of mails) {
      expect(m.html).not.toContain("<img src=x");
      expect(m.html).not.toContain("<script>");
      expect(m.html).not.toContain("<b>name</b>");
      expect(m.subject.length).toBeGreaterThan(0);
      expect(m.text.length).toBeGreaterThan(0);
    }
  });

  it("escapes a hostile ticket subject, team name and plan name", async () => {
    const email = await import("@/lib/email/email");
    const evil = `<img src=x onerror=alert(1)>`;
    const mails = [
      await email.supportTicketReplyEmail("en", {
        ticketId: 7,
        subject: evil,
        body: evil,
      }),
      await email.supportTicketReceivedEmail("en", {
        ticketId: 7,
        subject: evil,
        category: evil,
        body: evil,
      }),
      await email.teamMemberRemovedEmail("en", evil),
      await email.teamDeletedEmail("en", evil),
      await email.accountDeletedEmail("en", evil),
    ];
    for (const m of mails) {
      expect(m.html).not.toContain("<img src=x");
    }
  });

  it("keeps the reset, verify and sign-in links exactly as they were given", async () => {
    const email = await import("@/lib/email/email");
    const reset = "https://vulnradar.dev/reset-password?token=a1b2c3d4e5f6&x=1";
    const verify = "https://vulnradar.dev/verify-email?token=6f1c0b9e4a2d";
    const resetMail = await email.passwordResetEmail("en", reset);
    const verifyMail = await email.emailVerificationEmail("en", "Sam", verify);
    const signIn = await email.signupAttemptOnExistingAccountEmail(
      "en",
      "Sam",
      "https://vulnradar.dev/login",
      "https://vulnradar.dev/forgot-password",
    );
    expect(resetMail.html).toContain(reset.replace("&", "&amp;"));
    expect(resetMail.text).toContain(reset);
    expect(verifyMail.html).toContain(verify);
    expect(verifyMail.text).toContain(verify);
    expect(signIn.html).toContain('href="https://vulnradar.dev/login"');
  });
});

describe("the account-deleted notice", () => {
  beforeEach(() => vi.resetModules());

  it("no longer sends anyone to support about a deletion that cannot be undone", async () => {
    const email = await import("@/lib/email/email");
    const mail = await email.accountDeletedEmail("en", "Sam");
    for (const part of [mail.html, mail.text]) {
      expect(part).not.toContain("email support");
      expect(part).not.toContain("right away");
      expect(part).toContain("Didn't do this?");
      expect(part).toContain("Someone had your password");
    }
    expect(mail.html).not.toContain("v-fl-bad");
  });
});
