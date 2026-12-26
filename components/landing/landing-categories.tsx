import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { groupNumbers } from "@/lib/i18n/format";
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
  const t = useTranslations("landing");
  const locale = useLocale();
  const counts = getCategoryCounts();
  // CATEGORY_META is the English source and also feeds the AI prompt; this
  // page reads the same keys from the catalog so each language gets its own.
  const keys = Object.keys(CATEGORY_META) as Category[];
  const label = (key: Category) => t(`categories.items.${key}.label`);

  return (
    <section id="categories" className="py-8 sm:py-20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] gap-6 lg:gap-14 items-start">
          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-3 text-balance">
              {t("categories.heading")}
            </h2>
            <p className="text-muted-foreground max-w-[36ch] leading-relaxed">
              {t("categories.intro")}
            </p>
            {/* The rounded label, never the live exact total. Both of these
                used to print the summed registry count, which is the one form
                the owner does not want in user-facing copy and which
                contradicted the same page's hero and metadata. The
                per-category numbers below stay exact: those are a breakdown,
                not the headline claim. */}
            <p className="mt-4 text-sm text-muted-foreground tabular-nums">
              {t.rich("categories.countLine", {
                checks: groupNumbers(TOTAL_CHECKS_LABEL, locale),
                categories: keys.length,
                n: (chunks) => (
                  <span className="font-mono font-semibold text-foreground">
                    {chunks}
                  </span>
                ),
              })}
            </p>
            {/* This table describes roughly 750 pages under /checks and used to
                link to none of them, so every row is a link now, and this is
                the index. py-1.5 with the margin pulled back by the same
                amount keeps the link at the 24px floor without moving it. */}
            <Link
              href="/checks"
              className="-mb-1.5 inline-block rounded-sm py-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("categories.browse")}
            </Link>
          </div>

          {/* Two columns of name and count on a phone: the blurbs are on each
              category's own page, and 18 stacked cards were three screens. */}
          <ul className="sm:hidden grid grid-cols-2 gap-x-5">
            {keys.map((key) => {
              const isFlagship = key === FLAGSHIP_CATEGORY;
              return (
                <li key={key}>
                  <Link
                    href={`/checks/category/${key}`}
                    className={cn(
                      "flex min-h-11 items-center justify-between gap-2 rounded-sm border-t border-border/60 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                      isFlagship ? "text-primary" : "text-foreground",
                    )}
                  >
                    <span>{label(key)}</span>
                    <span className="font-mono text-[13px] tabular-nums">
                      {counts[key] ?? 0}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="relative hidden sm:block overflow-x-auto rounded-xl border border-border/60">
            <table className="w-full min-w-[560px] text-sm border-collapse">
              <caption className="sr-only">{t("categories.caption")}</caption>
              <thead>
                <tr className="border-b border-border/60 bg-muted/30 text-left">
                  <th
                    scope="col"
                    className="px-4 sm:px-5 py-3 font-medium text-muted-foreground w-[26%]"
                  >
                    {t("categories.colCategory")}
                  </th>
                  <th
                    scope="col"
                    className="px-4 sm:px-5 py-3 font-medium text-muted-foreground"
                  >
                    {t("categories.colLooksAt")}
                  </th>
                  <th
                    scope="col"
                    className="px-4 sm:px-5 py-3 font-medium text-muted-foreground text-right whitespace-nowrap"
                  >
                    {t("categories.colChecks")}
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
                          className="-my-1.5 block w-fit rounded-sm py-1.5 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {label(key)}
                        </Link>
                      </th>
                      <td className="px-4 sm:px-5 py-3 text-muted-foreground leading-relaxed align-top">
                        {t(`categories.items.${key}.blurb`)}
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
      </div>
    </section>
  );
}
