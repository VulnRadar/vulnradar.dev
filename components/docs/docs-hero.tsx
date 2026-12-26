"use client";

import { usePathname } from "next/navigation";
import { cn } from "@/lib/ui/utils";
import { useDocsText } from "./docs-context";
import { DOCS_ANCHOR_OFFSET } from "./docs-prose";
import { docsPageContext } from "./docs-nav";
import type { QuickStat } from "./docs-types";

interface DocsHeroProps {
  id?: string;
  title: string;
  description: string;
  stats?: QuickStat[];
  className?: string;
}

/**
 * The one <h1> on a docs page. The tag above it comes from the registry
 * during render, like the contents rail, so it is in the server's HTML. It is
 * never free text: the section names the audience, and a numbered path adds
 * the step, so the page cannot call itself something the sidebar does not.
 */
export function DocsHero({
  id = "overview",
  title,
  description,
  stats,
  className,
}: DocsHeroProps) {
  const pathname = usePathname();
  const t = useDocsText();
  const { section, stepIndex } = docsPageContext(pathname);
  const kicker =
    section && stepIndex
      ? t("{section}: step {step} of {total}", {
          section: t(section.title),
          step: stepIndex,
          total: section.items.length,
        })
      : section && t(section.title);

  return (
    <section id={id} className={cn(DOCS_ANCHOR_OFFSET, className)}>
      {/* A tag in the brand tint, the one tag shape the product has, in the
          page's normal case. It was a tracked mono caps kicker, which was a
          different register from every other label on the page. text-primary
          rather than text-primary/70: the opacity form does not hit the
          .text-primary remap in globals.css, so in light mode it was painting
          the non-AA --primary at 70%. */}
      {kicker && (
        <p className="mb-3">
          <span className="inline-flex items-center rounded-md bg-primary/12 px-2 py-0.5 text-[11.5px] font-medium text-primary">
            {kicker}
          </span>
        </p>
      )}
      {/* Tier A from CLAUDE.md. */}
      <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-3.5 text-balance text-foreground">
        {title}
      </h1>
      <p className="max-w-[60ch] text-base leading-[1.55] text-muted-foreground sm:text-[17px]">
        {description}
      </p>

      {stats && stats.length > 0 && (
        // Independent counts, so a calm line: the number in the foreground
        // colour, the label muted, one row that wraps as a pair and never
        // mid-pair. The pairs are a <dl> because that is what they are.
        <dl className="mt-5 flex flex-wrap gap-x-7 gap-y-2.5 border-b border-border/70 pb-4 text-[13px]">
          {stats.map((stat, i) => (
            <div
              key={i}
              className="flex min-w-0 flex-row-reverse items-baseline justify-end gap-1.5"
            >
              <dt className="text-muted-foreground">{stat.label}</dt>
              <dd className="text-[15px] font-semibold tabular-nums text-foreground">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
