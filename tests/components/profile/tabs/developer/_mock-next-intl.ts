import { createTranslator } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";

const MESSAGES = {
  en: await getMessages("en"),
  de: await getMessages("de"),
};

/**
 * next-intl with the real catalog behind its hooks and no provider.
 *
 * For the suites that stand React's own useState in with a slot per call: a
 * provider's hooks would take slots of their own and shift every index those
 * suites count from. Use it as
 *
 *   vi.mock("next-intl", async (importOriginal) =>
 *     (await import("./_mock-next-intl")).mockNextIntl(
 *       await importOriginal<typeof import("next-intl")>(),
 *     ),
 *   );
 */
export function mockNextIntl(
  actual: typeof import("next-intl"),
  locale: keyof typeof MESSAGES = "en",
) {
  return {
    ...actual,
    useLocale: () => locale,
    useTranslations: (namespace?: string) =>
      createTranslator({
        locale,
        messages: MESSAGES[locale],
        namespace: namespace as never,
      }),
  };
}
