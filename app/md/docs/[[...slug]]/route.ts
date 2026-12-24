import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { readKnowledgeFile } from "@/lib/ai/knowledge-files";
import { APP_URL } from "@/lib/config/constants";
import {
  markdownNotFound,
  canonicalLink,
  markdownResponse,
} from "@/lib/seo/markdown-twin";

// Served at /docs/<page>.md (and /docs.md), rewritten here by middleware.ts.
// The text is the page's section of lib/ai/docs-knowledge.md, which
// `npm run build:knowledge` compiles from the page's own TSX and CI fails on
// when it is stale, so the twin follows the page without a second copy.
//
// Not force-static: it names this deployment's URL, which an image learns when
// it starts, not when it is built.
export const dynamic = "force-dynamic";

let sections: string[] | undefined;

function docsMarkdown(href: string): string | null {
  // Split once per process: the file is hundreds of kilobytes.
  sections ??= readKnowledgeFile("lib", "ai", "docs-knowledge.md").split(
    /^(?=## .*\nRoute: )/m,
  );
  const section = sections.find(
    (part) => part.split("\n", 2)[1] === `Route: ${href}`,
  );
  if (!section) return null;
  const [heading, , ...body] = section.trimEnd().split("\n");
  return [`# ${heading.slice(3)}`, "", `${APP_URL}${href}`, ...body, ""].join(
    "\n",
  );
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug?: string[] }> },
): Promise<Response> {
  const { slug = [] } = await params;
  const href = ["/docs", ...slug].join("/");
  const body = DOCS_PAGES.some((page) => page.href === href)
    ? docsMarkdown(href)
    : null;
  return body
    ? markdownResponse(body, undefined, canonicalLink(`${APP_URL}${href}`))
    : markdownNotFound();
}
