import { useTranslations } from "next-intl";

/**
 * A check category's word in the reader's language (`scan.category.<id>.label`),
 * falling back to the raw key the way finding-search.ts's categoryLabel does.
 */
export function useCategoryLabel(): (category: string) => string {
  const t = useTranslations("scan");
  return (category) =>
    t.has(`category.${category}.label`)
      ? t(`category.${category}.label`)
      : category.replace(/-/g, " ");
}
