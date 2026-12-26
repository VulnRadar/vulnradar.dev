import { vi } from "vitest";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";

/**
 * For a suite that renders a translated component with no provider around it
 * (renderToStaticMarkup, renderHook): replaces next-intl's hooks with ones
 * that read the real catalog.
 *
 *   vi.mock("next-intl", async (original) =>
 *     (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
 *   );
 *
 * English unless the suite sets a locale first with setIntlLocale().
 */
let locale: Locale = "en";

export function setIntlLocale(next: Locale) {
  locale = next;
}

type Original = typeof import("next-intl");

export function intlHooks(original: Original) {
  // The real hook returns the same function until the language changes, and a
  // component may list it in an effect's dependencies, so this one does too.
  const cache = new Map<string, ReturnType<Original["createTranslator"]>>();
  return {
    ...original,
    useLocale: () => locale,
    useTranslations: (namespace?: string) => {
      const key = `${locale}:${namespace ?? ""}`;
      let translator = cache.get(key);
      if (!translator) {
        translator = original.createTranslator({
          locale,
          messages: CATALOG[locale],
          namespace,
        } as Parameters<Original["createTranslator"]>[0]);
        cache.set(key, translator);
      }
      return translator;
    },
  };
}

/**
 * The same for an async server component, whose words come from
 * getTranslations and getLocale:
 *
 *   vi.mock("next-intl/server", async () =>
 *     (await import("../../_helpers/intl-hooks")).intlServer(),
 *   );
 */
export async function intlServer() {
  const original = await vi.importActual<Original>("next-intl");
  const hooks = intlHooks(original);
  return {
    getLocale: async () => locale,
    getTranslations: async (namespace?: string) =>
      hooks.useTranslations(namespace),
    getMessages: async () => CATALOG[locale],
  };
}
