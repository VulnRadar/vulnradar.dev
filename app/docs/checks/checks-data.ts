import { CATEGORY_META } from "@/lib/scanner/category-meta";
import { getCategoryCounts } from "@/lib/scanner/registry";
import type { Category } from "@/lib/scanner/types";

/** One row per category, in the order the catalogue declares them. */
export function categoryRows() {
  const counts = getCategoryCounts();
  return (Object.keys(CATEGORY_META) as Category[]).map((id) => ({
    id,
    label: CATEGORY_META[id].label,
    blurb: CATEGORY_META[id].blurb,
    count: counts[id] ?? 0,
  }));
}
