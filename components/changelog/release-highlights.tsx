import Link from "next/link";
import type {
  HighlightItem,
  ReleaseHighlights,
} from "@/lib/changelog/highlights";

const H2 = "text-lg font-semibold tracking-tight text-foreground";
const LINK =
  "rounded-sm text-primary underline underline-offset-2 decoration-primary/40 hover:decoration-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

function ItemList({ items }: { items: HighlightItem[] }) {
  return (
    <ol className="mt-4 max-w-[68ch] list-decimal space-y-4 pl-6 text-[14.5px] leading-relaxed text-muted-foreground marker:text-muted-foreground/70">
      {items.map((item) => (
        <li key={item.title} className="pl-1">
          <Link
            href={item.href}
            className={`${LINK} font-medium text-foreground`}
          >
            {item.title}
          </Link>
          <span className="block">{item.body}</span>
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
  const { apiMigration } = highlights;
  return (
    <div className="mb-10 space-y-10 border-b border-border/50 pb-10">
      <section aria-labelledby="whats-new-heading">
        <h2 id="whats-new-heading" className={H2}>
          What&apos;s new
        </h2>
        <p className="mt-3 max-w-[68ch] text-[15px] leading-relaxed text-muted-foreground">
          {highlights.lead}
        </p>
        <ItemList items={highlights.items} />
      </section>

      <section aria-labelledby="breaking-heading">
        <h2 id="breaking-heading" className={H2}>
          Breaking changes
        </h2>
        <ItemList items={highlights.breaking} />
      </section>

      <section aria-labelledby="api-migration-heading">
        <h2 id="api-migration-heading" className={H2}>
          Upgrading from API v3
        </h2>
        <p className="mt-3 max-w-[68ch] text-[14.5px] leading-relaxed text-muted-foreground">
          {apiMigration.intro}
        </p>
        <ol className="mt-4 max-w-[68ch] list-decimal space-y-2 pl-6 text-[14.5px] leading-relaxed text-muted-foreground marker:text-muted-foreground/70">
          {apiMigration.steps.map((step) => (
            <li key={step} className="pl-1">
              {step}
            </li>
          ))}
        </ol>
        <p className="mt-4 max-w-[68ch] text-[14.5px] text-muted-foreground">
          <Link href={apiMigration.href} className={LINK}>
            The full v3 to v4 migration guide
          </Link>{" "}
          lists every difference and what to change in each client. Everything
          else in this release is below.
        </p>
      </section>
    </div>
  );
}
