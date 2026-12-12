import { createTranslator } from "next-intl";
import en from "@/lib/i18n/messages/en/profileDeveloper.json";
import type { DevTranslator } from "./types";

/**
 * The English catalog as a translator, for a caller that has not moved to
 * passing the reader's own yet.
 *
 * getConfirmCopy and scheduleStatus are read from outside this folder (the
 * Profile tab shell, the dashboard's watched-sites panel). Those callers are
 * translated by their own clusters; until each one passes its `t` they keep
 * the English they always printed instead of failing to compile. Nothing in
 * this folder relies on it: every component here passes the translator it got
 * from useTranslations.
 */
export const englishDevT = createTranslator({
  locale: "en",
  messages: { profileDeveloper: en },
  namespace: "profileDeveloper",
}) as unknown as DevTranslator;
