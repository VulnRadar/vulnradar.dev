import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { LegalLanguageNotice } from "./legal-language-notice";
import { LEGAL_OPERATOR_SENTENCE } from "./legal-value";

interface LegalPageHeaderProps {
  title: string;
  /**
   * ISO date (YYYY-MM-DD), from the `TERMS_UPDATED_AT` setting (the terms
   * and acceptable-use pages show the later of it and `TERMS_REVISED_AT`, and
   * the privacy page uses its own `CONFIG_PRIVACY_UPDATED_AT`). Formatted
   * here, in the reader's language and read as UTC so no timezone moves the day.
   */
  lastUpdated: string;
  /**
   * Which document this is. It used to pick a mono kicker above the title
   * ("Legal, Terms of service"); the document tabs above the page say it now,
   * so nothing reads it. Kept so the six page files do not change with it.
   */
  type?:
    | "terms"
    | "privacy"
    | "disclaimer"
    | "acceptable-use"
    | "accessibility"
    | "dmca"
    | "refunds"
    | "support";
}

export function LegalPageHeader({ title, lastUpdated }: LegalPageHeaderProps) {
  return (
    <LegalPageHeading title={title} lastUpdated={lastUpdated}>
      {LEGAL_OPERATOR_SENTENCE}
    </LegalPageHeading>
  );
}

/**
 * Apart from LegalPageHeader so the translator (docs-translate.ts) is handed
 * the title and the operator's sentence, which are legal text, and leaves the
 * date line, which comes from the app's own messages.
 */
export function LegalPageHeading({
  title,
  lastUpdated,
  children,
}: Omit<LegalPageHeaderProps, "type"> & { children: React.ReactNode }) {
  const t = useTranslations("legal");
  const fmt = useFormatters({ timeZone: "UTC" });

  return (
    <div>
      {/* Tier A from CLAUDE.md, matching /pricing and /changelog. */}
      <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-balance text-foreground">
        {title}
      </h1>
      <p className="mt-3 text-[13.5px] text-muted-foreground">
        {t.rich("lastUpdated", {
          date: fmt.longDate(lastUpdated) ?? lastUpdated,
          time: (chunks) => <time dateTime={lastUpdated}>{chunks}</time>,
        })}
      </p>
      <p className="mt-3 max-w-prose text-sm leading-relaxed text-muted-foreground">
        {children}
      </p>
      {/* Under the title, and only for a reader who is not in English: the
          notice used to open every page from LegalShell, above the H1. */}
      <LegalLanguageNotice className="mt-5" />
    </div>
  );
}
