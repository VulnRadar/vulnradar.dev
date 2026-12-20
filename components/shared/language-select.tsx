"use client";

import { useLocale, useTranslations } from "next-intl";
import { InlineAlert } from "@/components/shared/inline-alert";
import { LOCALES, LOCALE_NAMES, type Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/ui/utils";
import { NATIVE_SELECT_CLASS } from "@/lib/ui/native-select";
import { useSetLanguage } from "@/components/shared/use-set-language";

/**
 * The language this reader gets the site in.
 *
 * Each language is listed in its own words, because someone looking for
 * Japanese is looking for 日本語. Saving refreshes the current route rather
 * than reloading the page: the language is decided server-side per request
 * (lib/i18n/request.ts), so re-rendering is all that is needed, and whatever
 * the reader had open stays open.
 */
export function LanguageSelect({ className }: { className?: string }) {
  const t = useTranslations("language");
  const current = useLocale() as Locale;
  const { setLanguage, busy, error } = useSetLanguage();

  function choose(next: string) {
    if (busy || next === current) return;
    void setLanguage(next as Locale);
  }

  return (
    <div className={className}>
      {/* Busy is aria-busy, not `disabled`: a disabled select cannot hold
          focus, so one that disabled itself while saving would drop a keyboard
          user's focus onto the page body. A second pick while a save is in
          flight is ignored in choose() instead. */}
      <select
        id="language-select"
        value={current}
        onChange={(e) => choose(e.target.value)}
        aria-label={t("select")}
        aria-busy={busy}
        className={cn(
          NATIVE_SELECT_CLASS,
          "w-full text-base sm:w-56 sm:text-sm aria-busy:opacity-60",
        )}
      >
        {LOCALES.map((locale) => (
          <option key={locale} value={locale}>
            {LOCALE_NAMES[locale]}
          </option>
        ))}
      </select>
      {error && (
        <InlineAlert tone="error" className="mt-2">
          {t(error)}
        </InlineAlert>
      )}
    </div>
  );
}
