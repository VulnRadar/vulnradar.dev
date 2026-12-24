/**
 * The API v3 sunset notice, written in the recipient's language.
 *
 * Not in campaigns.ts: that file is client-safe (the admin composer imports
 * it), and a translator reads the message catalogs and the database, which a
 * client bundle must never pull in. The stages, the audience and the date
 * helpers stay there; the message itself is built here, for the one server
 * caller (lib/admin/v3-sunset-notice.ts).
 */

import { APP_NAME } from "@/lib/config/client-constants";
import { serverAppUrl } from "@/lib/config/server-app-url";
import {
  emailBulletList,
  emailButton,
  emailHeading,
  emailLead,
  emailLink,
  emailNote,
  emailPanel,
  emailParagraph,
  emailStrong,
} from "@/lib/email/layout";
import { htmlToText } from "@/lib/email/html-to-text";
import { MIGRATION_GUIDE_PATH } from "@/lib/api/deprecation";
import { PREFIX } from "@/lib/api/route-registry";
import {
  sunsetDay,
  type V3SunsetKey,
  type V3SunsetStageId,
} from "@/lib/email/campaigns";
import type { Locale } from "@/lib/i18n/config";
import { createFormatters } from "@/lib/i18n/format";
import { getTranslator } from "@/lib/i18n/translate";
import { getSetting } from "@/lib/config/runtime-config";
import { supportEmail } from "@/lib/config/support-email";

// The key is built from a namespace and a name, so the typed catalog cannot
// check it here; the per-locale render tests fail on any missing one.
type TranslationKey = Parameters<Awaited<ReturnType<typeof getTranslator>>>[0];

/**
 * The notice for one owner and the keys of theirs that put them in the
 * audience. `sunset` is the date API v3 stops answering (CONFIG_API_V3_SUNSET);
 * the caller refuses to send while it is empty. `locale` is the recipient's
 * and has no default.
 *
 * Key names and client strings are the owner's and the caller's text, so they
 * reach the markup only through emailBulletList, which escapes. The guide link
 * is built from serverAppUrl().
 */
export async function v3SunsetNotice(
  stageId: V3SunsetStageId,
  { sunset, keys }: { sunset: string; keys: readonly V3SunsetKey[] },
  locale: Locale,
): Promise<{
  subject: string;
  html: string;
  text: string;
  preheader: string;
  template: string;
  locale: Locale;
}> {
  await getSetting("SUPPORT_EMAIL");
  const t = await getTranslator(locale);
  const k = (key: string, values?: Record<string, string | number>) =>
    t(`emailDigest.v3Sunset.${key}` as TranslationKey, values);

  const date =
    createFormatters(locale).date(sunsetDay(sunset)) ??
    sunsetDay(sunset).toDateString();
  const reminder = stageId !== "t0";
  const last = stageId === "t-30d";
  const values = { app: APP_NAME, date, count: keys.length };

  const keyLine = (key: V3SunsetKey): string => {
    const label = `${key.keyName} (${key.keyPrefix})`;
    if (key.lastUsedApiVersion === "v4") return k("keyOnV4", { label });
    if (key.lastUsedApiVersion === null) return k("keyNoVersion", { label });
    return key.lastUsedClient
      ? k("keyLastCalled", { label, client: key.lastUsedClient })
      : k("keyLastCalledUnnamed", { label });
  };

  const html = `
      ${emailHeading(k(reminder ? "headingReminder" : "headingFirst"))}
      ${emailLead(k(reminder ? "leadReminder" : "leadFirst", values))}
      ${emailPanel(k("keysPanel", values), emailBulletList(keys.map(keyLine)))}
      ${reminder ? "" : emailParagraph(k("nothingToDo"))}
      ${emailParagraph(k("clients"))}
      ${emailParagraph(
        k("script", {
          from: emailStrong(`${PREFIX.V3}/`),
          to: emailStrong(`${PREFIX.V4}/`),
        }),
      )}
      ${emailButton((await serverAppUrl()) + MIGRATION_GUIDE_PATH, k("button"))}
      ${emailNote(
        k("note", {
          app: APP_NAME,
          support: emailLink(`mailto:${supportEmail()}`, supportEmail()),
        }),
      )}
    `;

  return {
    subject: k(
      last ? "subjectLast" : reminder ? "subjectReminder" : "subjectFirst",
      values,
    ),
    html,
    text: htmlToText(html),
    preheader: k("preheader", values),
    template: `v3-sunset-notice-${stageId}`,
    locale,
  };
}
