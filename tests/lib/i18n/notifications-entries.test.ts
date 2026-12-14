import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/config";
import { flatten, loadLocale } from "./_messages";

/**
 * The entries the three notification creators name (createUserNotification's
 * key). The bell reads `<key>.title` and `<key>.message`; a locale missing one
 * would show English for that row, and a placeholder a creator does not pass
 * would show a raw key path, so the placeholders are pinned too.
 */
const ENTRIES: Record<string, { params: string[] }> = {
  teamInvite: { params: ["team"] },
  supportReply: { params: ["ticketId", "subject"] },
  domainReverifyFailed: { params: ["domain", "app"] },
  referralEarned: { params: ["amount"] },
  referralReversed: { params: ["amount", "reason"] },
};

describe("the keyed notification entries", () => {
  for (const locale of LOCALES) {
    it(`${locale} has every entry, using only the params its creator passes`, () => {
      const flat = flatten(loadLocale(locale));
      for (const [key, { params }] of Object.entries(ENTRIES)) {
        for (const field of ["title", "message"]) {
          const text = flat.get(`notifications.${key}.${field}`);
          expect(text, `${locale} notifications.${key}.${field}`).toBeTruthy();
          for (const used of text!.matchAll(/\{(\w+)\}/g)) {
            expect(
              params,
              `${locale} ${key}.${field} uses {${used[1]}}`,
            ).toContain(used[1]);
          }
        }
      }
    });
  }
});
