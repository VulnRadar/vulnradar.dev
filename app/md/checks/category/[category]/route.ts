import { APP_URL } from "@/lib/config/constants";
import {
  SEO_CATEGORIES,
  getCategoryLabel,
  getCategorySeo,
  getChecksInCategory,
} from "@/lib/seo/checks-content";
import { mdText } from "@/lib/reports/md-escape";
import type { Category } from "@/lib/scanner/types";
import {
  markdownNotFound,
  canonicalLink,
  markdownResponse,
} from "@/lib/seo/markdown-twin";

// Served at /checks/category/<category>.md, rewritten here by middleware.ts,
// from the loaders app/checks/category/[category]/page.tsx uses.
//
// Not force-static: it names this deployment's URL, which an image learns when
// it starts, not when it is built.
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ category: string }> },
): Promise<Response> {
  const { category } = await params;
  if (!(SEO_CATEGORIES as string[]).includes(category)) {
    return markdownNotFound();
  }
  const cat = category as Category;
  const seo = getCategorySeo(cat);
  const checks = getChecksInCategory(cat);
  const lines = [
    `# ${seo.heading}`,
    "",
    `${APP_URL}/checks/category/${cat}`,
    "",
    mdText(seo.intro),
    "",
    `## ${getCategoryLabel(cat)}: ${checks.length} checks with a fix guide`,
    "",
    ...checks.map(
      (check) =>
        `- [${mdText(check.title)}](${APP_URL}/checks/${check.id}.md): ${check.severity}. ${mdText(check.description.replace(/\s+/g, " ").trim())}`,
    ),
    "",
  ];
  return markdownResponse(
    lines.join("\n"),
    undefined,
    canonicalLink(`${APP_URL}/checks/category/${category}`),
  );
}
