import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { LegalCallout } from "./legal-callout";

/**
 * The effective date and a plain list of what changed, under a legal page's
 * header. The date is TERMS_REVISED_AT (or the privacy date, which reads the
 * same constant), so one edit at release moves both pages.
 */
export function LegalChangeNote({
  effectiveDate,
  items,
}: {
  /** YYYY-MM-DD. */
  effectiveDate: string;
  items: React.ReactNode[];
}) {
  const t = useTranslations("legal");
  const fmt = useFormatters({ timeZone: "UTC" });
  return (
    <LegalCallout variant="info" title={t("whatChanged")}>
      <p>
        {t.rich("effectiveDate", {
          date: fmt.longDate(effectiveDate) ?? effectiveDate,
          b: (chunks) => <strong>{chunks}</strong>,
          time: (chunks) => <time dateTime={effectiveDate}>{chunks}</time>,
        })}
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </LegalCallout>
  );
}
