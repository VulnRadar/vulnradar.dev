import { LEGAL_OPERATOR_SENTENCE } from "@/lib/config/client-constants";
import { LegalLanguageNotice } from "./legal-language-notice";

interface LegalPageHeaderProps {
  title: string;
  /**
   * ISO date (YYYY-MM-DD), from the `TERMS_UPDATED_AT` setting (the terms
   * and acceptable-use pages show the later of it and `TERMS_REVISED_AT`, and
   * the privacy page uses its own `CONFIG_PRIVACY_UPDATED_AT`). Formatted for display here rather than in
   * every page, so there is exactly one place that turns "2026-03-16" into
   * "March 16, 2026".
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

/** "December 20, 2026" from a YYYY-MM-DD string, read as UTC so no timezone moves the day. */
export function formatLegalDate(isoDay: string): string {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function LegalPageHeader({ title, lastUpdated }: LegalPageHeaderProps) {
  const formatted = formatLegalDate(lastUpdated);

  return (
    <div>
      {/* Tier A from CLAUDE.md, matching /pricing and /changelog. */}
      <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-balance text-foreground">
        {title}
      </h1>
      <p className="mt-3 text-[13.5px] text-muted-foreground">
        Last updated <time dateTime={lastUpdated}>{formatted}</time>
      </p>
      <p className="mt-3 max-w-prose text-sm leading-relaxed text-muted-foreground">
        {LEGAL_OPERATOR_SENTENCE}
      </p>
      {/* Under the title, and only for a reader who is not in English: the
          notice used to open every page from LegalShell, above the H1. */}
      <LegalLanguageNotice className="mt-5" />
    </div>
  );
}
