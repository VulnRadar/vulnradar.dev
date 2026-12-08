import Link from "next/link";
import { getCategoryCounts } from "@/lib/scanner/registry";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import type { Category } from "@/lib/scanner/types";
import { TOTAL_CHECKS_LABEL } from "@/lib/config/constants";
import { cn } from "@/lib/ui/utils";

/**
 * The one category this table calls out with colour: it is the product's
 * named differentiator (see the FAQ and hero copy), not an arbitrary pick,
 * so it earns the accent every other row deliberately doesn't get.
 */
const FLAGSHIP_CATEGORY: Category = "vibe-code";

export function LandingCategories() {
  const counts = getCategoryCounts();
  const keys = Object.keys(CATEGORY_META) as Category[];

  return (
    <section id="categories" className="py-16 sm:py-20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-8">
          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-2 text-balance">
              The whole check list
            </h2>
            <p className="text-muted-foreground max-w-lg leading-relaxed">
              Every check is gated to the URL types it applies to, so a static
              site is not marked down for missing an API rate-limit header.
            </p>
          </div>
          <div className="shrink-0 sm:text-right">
            {/* The rounded label, never the live exact total. Both of these
                used to print the summed registry count, which is the one form
                the owner does not want in user-facing copy and which
                contradicted the same page's hero and metadata two sections
                up. The per-category numbers in the table below stay exact:
                those are a breakdown, not the headline claim. */}
            <p className="text-sm text-muted-foreground tabular-nums">
              <span className="font-mono font-semibold text-foreground">
                {TOTAL_CHECKS_LABEL}
              </span>{" "}
              checks in {keys.length} categories
            </p>
            {/* This table describes roughly 750 pages under /checks and used to
                link to none of them, so the site's strongest page sent no
                traffic into the surface it was describing. Every row is a link
                now, and this is the index. */}
            {/* py-1.5 with the margins pulled back by the same amount, so the
                link keeps its place: a bare text-sm anchor is 20px tall, under
                the 24px floor, and this is the link the whole section exists
                to send people through. */}
            <Link
              href="/checks"
              className="-mt-0.5 -mb-1.5 inline-block py-1.5 text-sm text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
            >
              Browse every check
            </Link>
          </div>
        </div>

        <div className="sm:hidden space-y-2.5">
          {keys.map((key) => {
            const isFlagship = key === FLAGSHIP_CATEGORY;
            return (
              <Link
                key={key}
                href={`/checks/category/${key}`}
                className={cn(
                  "block rounded-lg border p-4 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                  isFlagship
                    ? "border-primary/25 bg-primary/5 hover:bg-primary/10"
                    : "border-border/60 bg-card hover:bg-muted/40",
                )}
              >
                <div className="flex items-baseline justify-between gap-3 mb-1.5">
                  <span
                    className={cn(
                      "font-semibold",
                      isFlagship ? "text-primary" : "text-foreground",
                    )}
                  >
                    {CATEGORY_META[key].label}
                  </span>
                  <span
                    className={cn(
                      "font-mono text-sm tabular-nums shrink-0",
                      isFlagship ? "text-primary" : "text-foreground",
                    )}
                  >
                    {counts[key] ?? 0}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {CATEGORY_META[key].blurb}
                </p>
              </Link>
            );
          })}
        </div>

        <div className="relative hidden sm:block overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full min-w-[560px] text-sm border-collapse">
            <caption className="sr-only">
              Scanner categories and how many checks each one contains
            </caption>
            <thead>
              <tr className="border-b border-border/60 bg-muted/30 text-left">
                <th
                  scope="col"
                  className="px-4 sm:px-5 py-3 font-medium text-muted-foreground w-[26%]"
                >
                  Category
                </th>
                <th
                  scope="col"
                  className="px-4 sm:px-5 py-3 font-medium text-muted-foreground"
                >
                  What it looks at
                </th>
                <th
                  scope="col"
                  className="px-4 sm:px-5 py-3 font-medium text-muted-foreground text-right w-[92px]"
                >
                  Checks
                </th>
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => {
                const isFlagship = key === FLAGSHIP_CATEGORY;
                return (
                  <tr
                    key={key}
                    className={cn(
                      "border-b border-border/40 last:border-0 transition-colors",
                      isFlagship
                        ? "bg-primary/5 hover:bg-primary/10"
                        : "hover:bg-muted/20",
                    )}
                  >
                    <th
                      scope="row"
                      className={cn(
                        "px-4 sm:px-5 py-3 font-semibold text-left align-top",
                        isFlagship ? "text-primary" : "text-foreground",
                      )}
                    >
                      {/* The row is 44px and the text is 20px. Padding on the
                          anchor, pulled back so the row keeps its height. */}
                      <Link
                        href={`/checks/category/${key}`}
                        className="-my-1.5 block w-fit py-1.5 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                      >
                        {CATEGORY_META[key].label}
                      </Link>
                    </th>
                    <td className="px-4 sm:px-5 py-3 text-muted-foreground leading-relaxed align-top">
                      {CATEGORY_META[key].blurb}
                    </td>
                    <td
                      className={cn(
                        "px-4 sm:px-5 py-3 text-right align-top font-mono tabular-nums",
                        isFlagship ? "text-primary" : "text-foreground",
                      )}
                    >
                      {counts[key] ?? 0}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
