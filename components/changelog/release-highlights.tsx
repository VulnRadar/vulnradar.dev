import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import type {
  HighlightItem,
  ReleaseHighlights,
} from "@/lib/changelog/highlights";
import { releaseText } from "@/lib/changelog/words";

const H2 = "text-lg font-semibold tracking-tight text-foreground";
const LINK =
  "rounded-sm text-primary underline underline-offset-2 decoration-primary/40 hover:decoration-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

function ItemList({ items }: { items: HighlightItem[] }) {
  const locale = useLocale();
  return (
    <ol className="mt-4 max-w-[68ch] list-decimal space-y-4 pl-6 text-[14.5px] leading-relaxed text-muted-foreground marker:text-muted-foreground/70">
      {items.map((item) => (
        <li key={item.title} className="pl-1">
          <Link
            href={item.href}
            className={`${LINK} font-medium text-foreground`}
          >
            {releaseText(locale, item.title)}
          </Link>
          <span className="block">{releaseText(locale, item.body)}</span>
        </li>
      ))}
    </ol>
  );
}

/** The curated summary above a release's full list. Absent for most versions. */
export function ReleaseHighlightsSummary({
  highlights,
}: {
  highlights: ReleaseHighlights;
}) {
  const t = useTranslations("changelog");
  const locale = useLocale();
  const { apiMigration } = highlights;
  return (
    <div className="mb-10 space-y-10 border-b border-border/50 pb-10">
      <section aria-labelledby="whats-new-heading">
        <h2 id="whats-new-heading" className={H2}>
          {t("whatsNew")}
        </h2>
        <p className="mt-3 max-w-[68ch] text-[15px] leading-relaxed text-muted-foreground">
          {releaseText(locale, highlights.lead)}
        </p>
        <ItemList items={highlights.items} />
      </section>

      <section aria-labelledby="breaking-heading">
        <h2 id="breaking-heading" className={H2}>
          {t("breakingChanges")}
        </h2>
        <ItemList items={highlights.breaking} />
      </section>

      <section aria-labelledby="api-migration-heading">
        <h2 id="api-migration-heading" className={H2}>
          {t("upgrading")}
        </h2>
        <p className="mt-3 max-w-[68ch] text-[14.5px] leading-relaxed text-muted-foreground">
          {releaseText(locale, apiMigration.intro)}
        </p>
        <ol className="mt-4 max-w-[68ch] list-decimal space-y-2 pl-6 text-[14.5px] leading-relaxed text-muted-foreground marker:text-muted-foreground/70">
          {apiMigration.steps.map((step) => (
            <li key={step} className="pl-1">
              {releaseText(locale, step)}
            </li>
          ))}
        </ol>
        <p className="mt-4 max-w-[68ch] text-[14.5px] text-muted-foreground">
          {t.rich("migration", {
            link: (chunks) => (
              <Link href={apiMigration.href} className={LINK}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      </section>
    </div>
  );
}
