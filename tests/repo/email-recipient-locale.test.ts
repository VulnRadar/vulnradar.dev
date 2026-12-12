import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ROOT,
  forEachSource,
  relativePath,
  sourceFiles,
  stripComments,
} from "./_source-files";

/**
 * Mail is written in the language of the person it goes TO.
 *
 * The request's language is the sender's: the admin resetting a password, the
 * teammate sending an invite, the staff member answering a ticket. A worker
 * has no request at all. So two things are held here, mechanically:
 *
 *   1. A file that sends mail does not read the request's language, unless it
 *      is listed below with the reason the request's language IS the
 *      recipient's.
 *   2. Nothing renders mail without a resolved locale: sendEmail looks the
 *      recipient up when the builder did not say, and no builder in
 *      lib/email defaults its locale, since a default is how a caller forgets
 *      to look the recipient up.
 */

/** A call that sends mail, directly or through the notification gate. */
const SENDS_MAIL =
  /\b(?:sendEmail|sendNotificationEmail|sendEmailVerification)\s*\(/;

/** Reading the language off the request: the cookie, the header, next-intl. */
const READS_REQUEST_LOCALE =
  /\.get\(\s*LOCALE_COOKIE\s*\)|\bresolveLocale\s*\(|\bnegotiateLocale\s*\(|\bgetLocale\s*\(|["']accept-language["']/i;

/**
 * Files that both send mail and read the request's language, each with why
 * that is the recipient's language and not a sender's.
 */
const READS_REQUEST_LOCALE_ON_PURPOSE: Record<string, string> = {
  "app/api/internal/auth/signup/route.ts":
    "the person signing up is the recipient: their browser's language is saved as the new account's own setting, and the verification mail uses that saved value",
  "app/api/v3/auth/oauth/[provider]/callback/route.ts":
    "saves the browser's language as a new account's own setting; every mail sent here is to that same person, and is resolved by sendEmail from the account",
};

describe("mail in the recipient's language", () => {
  it("never reads the request's language in a file that sends mail", () => {
    const offenders: string[] = [];
    forEachSource(["app", "lib"], (src, file) => {
      const code = stripComments(src);
      if (!SENDS_MAIL.test(code) || !READS_REQUEST_LOCALE.test(code)) return;
      if (READS_REQUEST_LOCALE_ON_PURPOSE[file]) return;
      offenders.push(file);
    });
    expect(
      offenders,
      "These send mail and read the language of the request, which is the sender's. Resolve the recipient's with resolveRecipientLocale (lib/i18n/recipient-locale.ts), or leave locale out and let sendEmail do it.",
    ).toEqual([]);
  });

  it("has no stale entries in its list of deliberate readers", () => {
    const stale = Object.keys(READS_REQUEST_LOCALE_ON_PURPOSE).filter(
      (file) => {
        let code: string;
        try {
          code = stripComments(readFileSync(path.join(ROOT, file), "utf8"));
        } catch {
          return true;
        }
        return !SENDS_MAIL.test(code) || !READS_REQUEST_LOCALE.test(code);
      },
    );
    expect(stale).toEqual([]);
  });

  it("resolves the recipient's locale in sendEmail when the builder gave none", () => {
    const src = stripComments(
      readFileSync(path.join(ROOT, "lib/email/email.ts"), "utf8"),
    );
    const start = src.indexOf("export async function sendEmail(");
    expect(start).toBeGreaterThan(-1);
    const signature = src.slice(
      start,
      src.indexOf("}: SendEmailOptions", start),
    );
    expect(signature).not.toMatch(/\blocale\s*=/);
    const body = src.slice(start, src.indexOf("\nexport ", start + 1));
    expect(body).toMatch(/resolveRecipientLocale\(\{\s*email:\s*to\s*\}\)/);
  });

  it("gives no builder in lib/email a default locale", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(path.join(ROOT, "lib/email"))) {
      const code = stripComments(readFileSync(file, "utf8"));
      if (/\blocale\??\s*:\s*Locale\s*=/.test(code)) {
        offenders.push(relativePath(file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never pins a message to English at the call site", () => {
    const offenders: string[] = [];
    forEachSource(["app", "lib"], (src, file) => {
      const code = stripComments(src);
      if (!SENDS_MAIL.test(code)) return;
      if (/\blocale\s*:\s*(?:DEFAULT_LOCALE|["']en["'])/.test(code)) {
        offenders.push(file);
      }
    });
    expect(offenders).toEqual([]);
  });
});
