import type { AbstractIntlMessages } from "next-intl";

/**
 * What of a language's words goes to the browser. Every page carries them in
 * its HTML, so a namespace no page shows makes every page heavier.
 *
 * tests/lib/i18n/client-messages.test.ts fails when a component starts reading
 * a namespace from a page that is not sent it.
 */

/** Emails are written on the server. */
const isServerOnly = (namespace: string) => namespace.startsWith("email");

/** Shown by one section alone, whose layout sends them (app/profile). */
export const PROFILE_ONLY = ["profile"];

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
  without(messages, (ns) => isServerOnly(ns) || PROFILE_ONLY.includes(ns));

/** For app/profile/layout.tsx. */
export const profileMessages = (messages: AbstractIntlMessages) =>
  without(messages, isServerOnly);
