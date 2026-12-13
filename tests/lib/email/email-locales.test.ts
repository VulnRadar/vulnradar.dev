import { describe, it, expect, beforeAll, vi } from "vitest";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { buildTemplateCorpus, type RenderedTemplate } from "./_template-corpus";

/**
 * Every template in all six languages.
 *
 * The builders write subject, preheader, body and plain-text part from the
 * catalogs (lib/i18n/messages/<locale>/email*.json) for the recipient's
 * language. This renders the whole corpus in each of them and holds three
 * things: nothing renders a dotted key or a broken message, a translated
 * message carries no English sentence from the catalogs, and the subjects and
 * preheaders are pinned per language by a snapshot.
 */

// Dates print in the runtime's zone; pin it so the snapshot is the same on
// every machine.
process.env.TZ = "UTC";

vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail: vi.fn() }) },
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
}));

const EMAIL_NAMESPACES = [
  "email",
  "emailAccount",
  "emailScan",
  "emailBilling",
  "emailTeam",
  "emailSupport",
] as const;

type Email = typeof import("@/lib/email/email");
let email: Email;
const rendered = new Map<Locale, RenderedTemplate[]>();

beforeAll(async () => {
  email = await import("@/lib/email/email");
  for (const locale of LOCALES) {
    rendered.set(locale, await buildTemplateCorpus(email, locale));
  }
}, 60_000);

function leaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") {
    return Object.values(value).flatMap(leaves);
  }
  return [];
}

/**
 * The literal English runs of three or more words in the email catalogs,
 * with every placeholder and plural block taken out. One of these inside a
 * German message is an English sentence that did not go through the catalog.
 */
function englishFragments(): string[] {
  const out = new Set<string>();
  for (const ns of EMAIL_NAMESPACES) {
    for (const message of leaves(CATALOG.en[ns])) {
      let text = message;
      while (/\{[^{}]*\}/.test(text)) text = text.replace(/\{[^{}]*\}/g, "\0");
      for (const piece of text.split("\0")) {
        const words = piece.trim().split(/\s+/);
        if (words.filter((w) => /\p{L}{2}/u.test(w)).length >= 3) {
          out.add(piece.trim());
        }
      }
    }
  }
  return [...out];
}

function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ");
}

describe("every template in every language", () => {
  it.each([...LOCALES])(
    "%s renders every part with no dotted key and no unformatted message",
    (locale) => {
      const corpus = rendered.get(locale)!;
      expect(corpus.length).toBeGreaterThan(60);
      const broken: string[] = [];
      for (const t of corpus) {
        for (const [part, value] of Object.entries({
          subject: t.subject,
          preheader: t.preheader ?? "",
          text: t.text,
          html: visibleText(t.html),
        })) {
          if (!value.trim() && part !== "preheader") {
            broken.push(`${t.name}.${part}: empty`);
          }
          if (
            /\bemail(?:Account|Scan|Billing|Team|Support)?\.[a-z]+\.[a-zA-Z]/.test(
              value,
            )
          ) {
            broken.push(`${t.name}.${part}: a dotted key`);
          }
          if (/[{}]/.test(value)) {
            broken.push(`${t.name}.${part}: an unformatted message`);
          }
        }
        expect(t.preheader, `${t.name} has a preheader`).toBeTruthy();
      }
      expect(broken).toEqual([]);
    },
  );

  it.each(LOCALES.filter((l) => l !== "en"))(
    "%s carries no English sentence from the catalogs, in the plain text or anywhere else",
    (locale) => {
      const fragments = englishFragments();
      expect(fragments.length).toBeGreaterThan(300);
      const left: string[] = [];
      for (const t of rendered.get(locale)!) {
        const all = [
          t.subject,
          t.preheader ?? "",
          t.text,
          visibleText(t.html),
        ].join("\n");
        for (const fragment of fragments) {
          if (all.includes(fragment)) left.push(`${t.name}: "${fragment}"`);
        }
      }
      expect(left).toEqual([]);
    },
  );

  it.each([...LOCALES])("%s keeps its subjects and preheaders", (locale) => {
    const lines = rendered
      .get(locale)!
      .map((t) => `${t.name}\n  ${t.subject}\n  ${t.preheader ?? ""}`);
    expect(lines.join("\n")).toMatchSnapshot();
  });
});

/**
 * One template per surface in German, checked against words that exist only
 * in the German catalog, so a builder that wrote its own English (or read
 * another language's file) fails here and not in an inbox.
 */
describe("the strings come from the catalog (de)", () => {
  const de = () => new Map(rendered.get("de")!.map((t) => [t.name, t]));

  it("account: the password reset", () => {
    const mail = de().get("passwordReset")!;
    expect(mail.subject).toBe("Setze dein VulnRadar-Passwort zurück");
    expect(mail.text).toContain("Neues Passwort wählen");
    expect(mail.html).toContain("Oder füge diesen Link in deinen Browser ein:");
  });

  it("security: the new sign-in notice and its device row", () => {
    const mail = de().get("newLogin")!;
    expect(mail.subject).toBe("Neue Anmeldung bei deinem VulnRadar-Konto");
    expect(mail.text).toContain("Gerät: Firefox 155 unter Windows");
    expect(mail.html).toContain("Aktive Sitzungen prüfen");
  });

  it("scan: the HTML strip and finding rows name severities in German", () => {
    for (const name of [
      "scanComplete",
      "criticalFindings",
      "scheduledScanComplete",
      "postureDigest",
    ]) {
      const html = de().get(name)!.html;
      expect(html, name).toContain("Kritisch");
      expect(html, name).not.toMatch(/>\s*(Critical|High)\s*</);
      expect(html, name).not.toMatch(/ (Critical|High)<\/span>/);
    }
  });

  it("scan: the scan report, with its severities in German", () => {
    const mail = de().get("scanComplete")!;
    expect(mail.subject).toMatch(/Scan abgeschlossen, \d+ Funde/);
    expect(mail.text).toContain("Kritisch");
    expect(mail.text).not.toMatch(/\bCritical\b/);
  });

  it("billing: the payment receipt, with the amount in German format", () => {
    const mail = de().get("paymentReceipt")!;
    expect(mail.subject).toBe("Deine VulnRadar-Zahlungsbestätigung");
    expect(mail.html).toContain("Zahlung erhalten");
    expect(mail.text).toMatch(/Betrag: \d+,\d{2}\s?\$/);
  });

  it("team: the invitation", () => {
    const mail = de().get("teamInvite")!;
    expect(mail.text).toContain("Einladung annehmen");
    expect(mail.text).toMatch(/Die Einladung läuft in \d+ Tagen ab\./);
  });

  it("support: the ticket reply", () => {
    const mail = de().get("supportTicketReply")!;
    expect(mail.html).toContain("Der Support hat auf dein Ticket geantwortet");
    expect(mail.text).toContain("Ansehen und antworten:");
  });

  it("shell: the header label, the footer reason and the recipient line", async () => {
    const sendMail = vi.fn();
    vi.resetModules();
    vi.doMock("nodemailer", () => ({
      default: { createTransport: () => ({ sendMail }) },
    }));
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_USER = "user@example.com";
    process.env.SMTP_PASS = "app-password";
    const fresh: Email = await import("@/lib/email/email");
    await fresh.sendEmail({
      to: "sam@example.dev",
      ...(await fresh.apiKeyCreatedEmail("de", "ci", "vr_live_ab", {
        ipAddress: "203.0.113.42",
        userAgent: "curl/8.0",
      })),
      unsubscribeToken: "tok",
      unsubscribeColumn: "email_api_keys",
    });
    const { html, text } = sendMail.mock.calls[0][0];
    expect(html).toContain('lang="de"');
    expect(html).toContain("Sicherheit");
    expect(html).toContain(
      "Du erhältst diese E-Mail, weil API-Schlüssel-Warnungen für dein Konto aktiviert sind.",
    );
    expect(html).toContain("Gesendet an");
    expect(text).toContain("E-Mail-Einstellungen verwalten:");
  });
});
