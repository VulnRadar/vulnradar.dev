import type { AbstractIntlMessages } from "next-intl";

/**
 * What of a language's words goes to the browser. Every page carries them in
 * its HTML, so a namespace no page shows makes every page heavier.
 *
 * tests/lib/i18n/client-messages.test.ts fails when a component starts reading
 * a namespace from a page that is not sent it.
 */

/** Read by server components only, so no browser needs them. */
const SERVER_PAGES = ["about", "alternatives", "hallOfFame"];

/** Fetched with the report writer (lib/reports/language.ts). */
const DOWNLOADED = ["reports"];

/** Emails and those pages are written on the server. */
const isServerOnly = (namespace: string) =>
  namespace.startsWith("email") ||
  SERVER_PAGES.includes(namespace) ||
  DOWNLOADED.includes(namespace);

/** Shown by one section alone, whose layout sends them (app/profile). */
export const PROFILE_ONLY = ["profile"];
export const CHANGELOG_ONLY = ["changelog"];
export const CHECKS_ONLY = ["checks"];
export const BRAND_ONLY = ["brand"];
export const PLAYGROUND_ONLY = ["playground"];
export const STAFF_INVITE_ONLY = ["staffInvite"];
export const ADMIN_ONLY = [
  "adminShell",
  "adminPeople",
  "adminActivity",
  "adminEvents",
  "adminSystem",
  "adminContent",
];

const SECTION_ONLY = [
  ...PROFILE_ONLY,
  ...CHANGELOG_ONLY,
  ...CHECKS_ONLY,
  ...BRAND_ONLY,
  ...PLAYGROUND_ONLY,
  ...STAFF_INVITE_ONLY,
  ...ADMIN_ONLY,
];

function without(
  messages: AbstractIntlMessages,
  leaveOut: (namespace: string) => boolean,
): AbstractIntlMessages {
  return Object.fromEntries(
    Object.entries(messages).filter(([namespace]) => !leaveOut(namespace)),
  );
}

/** For the root layout: what every page may need. */
export const sharedMessages = (messages: AbstractIntlMessages) =>
  without(messages, (ns) => isServerOnly(ns) || SECTION_ONLY.includes(ns));

/** For a section's layout: the shared words and the section's own. */
export const sectionMessages = (
  messages: AbstractIntlMessages,
  own: readonly string[],
) =>
  without(
    messages,
    (ns) =>
      isServerOnly(ns) || (SECTION_ONLY.includes(ns) && !own.includes(ns)),
  );

/** For app/profile/layout.tsx. */
export const profileMessages = (messages: AbstractIntlMessages) =>
  sectionMessages(messages, PROFILE_ONLY);
