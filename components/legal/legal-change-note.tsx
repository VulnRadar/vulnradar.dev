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
  const formatted = new Date(`${effectiveDate}T00:00:00Z`).toLocaleDateString(
    "en-US",
    { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" },
  );
  return (
    <LegalCallout variant="info" title="What changed">
      <p>
        <strong>Effective date:</strong>{" "}
        <time dateTime={effectiveDate}>{formatted}</time>
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </LegalCallout>
  );
}
