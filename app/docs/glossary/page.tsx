import Link from "next/link";

import { APP_NAME } from "@/lib/config/constants";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import { DOCS_PAGES, DocsHero, DocsSection } from "@/components/docs";
import { DOCS_ANCHOR_OFFSET } from "@/components/docs/docs-prose";
import { GLOSSARY } from "./glossary-data";

/** The page a glossary link lands on, by its label, so the link names where it goes. */
function pageLabel(href: string): string {
  const path = href.split("#")[0];
  return DOCS_PAGES.find((page) => page.href === path)?.label ?? path;
}

export default function GlossaryDocsPage() {
  return (
    <DocsBody page="glossary">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Glossary"
        description={`One line for each term these docs use about ${APP_NAME}, in alphabetical order. Each links to the page that explains it properly.`}
      />

      <DocsSection id="terms" title="Terms">
        <dl className="divide-y divide-border/50 border-y border-border/50">
          {GLOSSARY.map((entry) => (
            <div
              key={entry.id}
              id={entry.id}
              className={`${DOCS_ANCHOR_OFFSET} grid gap-1 py-3 sm:grid-cols-[11rem_1fr] sm:gap-x-6`}
            >
              <dt className="text-[15px] font-medium text-foreground">
                {entry.term}
              </dt>
              <dd className="min-w-0 space-y-1">
                <p className="text-[15px] leading-relaxed text-foreground/85">
                  {entry.meaning}
                </p>
                <Link
                  href={entry.href}
                  className="-my-1.5 block w-fit rounded-sm py-1.5 text-[13px] text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {pageLabel(entry.href)}
                </Link>
              </dd>
            </div>
          ))}
        </dl>
      </DocsSection>

      <DocsSection id="see-also" title="See also">
        <ul>
          <li>
            <Link href="/docs/results">How a scan is scored</Link>, for the
            terms that describe a result.
          </li>
          <li>
            <Link href="/docs/billing">Plans and Billing</Link>, for the plan
            and credit terms.
          </li>
        </ul>
      </DocsSection>
    </DocsBody>
  );
}
