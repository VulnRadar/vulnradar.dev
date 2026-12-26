import { use, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { DEFAULT_LOCALE, isLocale } from "@/lib/i18n/config";
import { loadDocsWords } from "@/lib/docs/translations/load";
import { translateDocsText } from "@/lib/docs/translations/lookup";
import { translateDocsTree } from "./docs-translate";

/**
 * The body of a docs page or a legal page, in the reader's language where it is
 * translated. English is returned as it was written.
 *
 * A server component, and not in the components/docs barrel: a client file
 * that imported it would carry every language into the browser.
 */
export function DocsBody({
  page,
  className = "space-y-12 sm:space-y-16",
  as: Tag = "div",
  children,
}: {
  /** The name of its file in lib/docs/translations/<locale>. */
  page: string;
  className?: string;
  /** "article" on a legal page, whose layout is set on that element. */
  as?: "div" | "article";
  children: ReactNode;
}) {
  const locale = useLocale();
  if (locale === DEFAULT_LOCALE || !isLocale(locale)) {
    return <Tag className={className}>{children}</Tag>;
  }
  const words = use(loadDocsWords(locale, page));
  return (
    <Tag className={className}>
      {translateDocsTree(children, (english) =>
        translateDocsText(words, locale, english),
      )}
    </Tag>
  );
}
