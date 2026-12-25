import { APP_NAME } from "@/lib/config/constants";
import {
  emailCodeBlock,
  emailHeading,
  emailLead,
  emailNote,
  emailStrong,
} from "@/lib/email/layout";
import type { Locale } from "@/lib/i18n/config";
import { getTranslator } from "@/lib/i18n/translate";

/**
 * The two codes mailed to someone who is already signed in: the step-up a
 * password-less account enters before a security change, and the
 * confirmation that proves the inbox works before email codes are turned on.
 *
 * Not the sign-in code template. That one tells the reader "if you didn't try
 * to sign in, change your password", which is the wrong advice for both: the
 * reader is signed in, and a password-less account has no password to change.
 * If someone else asked for one of these, they already hold a session, so the
 * advice is to end every session.
 */
export type SignedInCodePurpose = "reauth" | "setup";

/** `locale` is the recipient's and has no default. */
export async function signedInCodeEmail(
  locale: Locale,
  purpose: SignedInCodePurpose,
  code: string,
  minutes: number,
) {
  const t = await getTranslator(locale);
  const key = `emailAccount.confirmCode.${purpose}` as const;
  const lead = t(`${key}.lead`);
  const neverShare = t("emailAccount.signInCode.neverShare");
  const note = t(`${key}.note`, { app: APP_NAME });
  return {
    template: purpose === "reauth" ? "stepUpCode" : "emailCodesSetupCode",
    locale,
    preheader: t("emailAccount.signInCode.preheader", { minutes }),
    // Never the code itself: a subject shows on the lock screen and in search.
    subject: t(`${key}.subject`, { app: APP_NAME }),
    text: `${lead}\n\n${t("emailAccount.confirmCode.textCode", { code, minutes })}\n\n${neverShare} ${note}`,
    html: `
      ${emailHeading(t(`${key}.heading`))}
      ${emailLead(lead)}
      ${emailCodeBlock(code, t("emailAccount.signInCode.caption", { minutes }))}
      ${emailNote(`${emailStrong(neverShare)} ${note}`, "warn")}
    `,
  };
}
