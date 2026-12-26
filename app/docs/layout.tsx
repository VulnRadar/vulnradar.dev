import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import { DocsShell } from "@/components/docs/docs-shell";
import { FRAME, loadDocsWords } from "@/lib/docs/translations/load";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/config";
import { pageMetadata } from "@/lib/seo/metadata";
import { DOCS_HOME_DESCRIPTION, DOCS_HOME_TITLE } from "./docs-home-meta";

export const metadata: Metadata = pageMetadata({
  title: DOCS_HOME_TITLE,
  description: DOCS_HOME_DESCRIPTION,
  path: "/docs",
  keywords: ["security scanner documentation", "vulnerability scanner docs"],
  // /docs has child routes, so it must pass a title template down or the
  // nested pages render without the site name.
  isSectionRoot: true,
});

// seo: this layout deliberately emits NO JSON-LD. It used to render a
// BreadcrumbList of [Docs] and a TechArticle whose url was /docs, and because
// a layout renders on every route beneath it, each of the 19 child sections
// then carried two BreadcrumbList blocks (one a single-item trail pointing at
// the wrong page) and two TechArticle blocks whose url and headline
// contradicted each other and the page's own canonical. Google treats that as
// malformed and can discard the markup entirely, so every child page lost the
// rich-result eligibility the markup existed for. Each child layout emits its
// own correct pair; nothing belongs here. The /docs home's own page node is
// in app/docs/page.tsx for the same reason.
export default async function DocsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = (await getLocale()) as Locale;
  const words =
    locale === DEFAULT_LOCALE ? undefined : await loadDocsWords(locale, FRAME);
  return (
    <SectionWords section="docs">
      <DocsShell words={words}>{children}</DocsShell>
    </SectionWords>
  );
}
