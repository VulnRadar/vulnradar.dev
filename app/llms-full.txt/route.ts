import {
  APP_NAME,
  APP_URL,
  SEO_TAGLINE,
  SEO_LICENSE,
  SEO_GITHUB_URL,
  TOTAL_CHECKS_LABEL,
} from "@/lib/config/constants";
import { EXACT_CHECK_CATEGORY_COUNT } from "@/lib/config/check-stats.generated";
import {
  SEO_CATEGORIES,
  getAllChecks,
  getChecksInCategory,
  getCategoryLabel,
  getCategorySeo,
} from "@/lib/seo/checks-content";
import { languagesSection } from "@/lib/seo/llms-languages";

// Served at /llms-full.txt. The detailed companion to /llms.txt: the same
// site map, but with every check that has a remediation guide enumerated under
// its category and linked to that guide, so an AI answer engine grounding a
// "how do I fix X" answer can reach the exact page. Built from the same
// loaders (checks-content.ts) as the sitemap and the pages, so it stays in
// sync with what ships.
//
// Not force-static: every link carries this deployment's URL, which an image
// learns when it starts, not when it is built. Rendered once per process.
export const dynamic = "force-dynamic";

let body: string | undefined;

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function abs(path: string): string {
  return `${APP_URL}${path}`;
}

/** The page's Markdown twin (lib/seo/markdown-twin.ts), as a link after the page's own. */
function md(path: string): string {
  return `([Markdown](${abs(`${path}.md`)}))`;
}

function clamp(text: string, max = 160): string {
  const clean = oneLine(text);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(" "))}...`;
}

function buildLlmsFullTxt(): string {
  const fixGuides = getAllChecks().length;

  const lines: string[] = [];

  lines.push(`# ${APP_NAME}: full check catalog`);
  lines.push("");
  lines.push(
    `> ${APP_NAME}, an open-source (${SEO_LICENSE}) ${SEO_TAGLINE.toLowerCase()}, runs ${TOTAL_CHECKS_LABEL} security checks against a URL across ${EXACT_CHECK_CATEGORY_COUNT} categories. This file lists the ${fixGuides} with a fix guide, each entry linking to a page explaining the risk and the exact fix.`,
  );
  lines.push("");
  lines.push(
    `This is the detailed companion to [/llms.txt](${abs("/llms.txt")}). Source: ${SEO_GITHUB_URL}`,
  );
  lines.push("");
  lines.push(
    `Each guide is also served as Markdown at its URL plus .md, linked after it below, or at the page URL to a request whose Accept header prefers text/markdown.`,
  );
  lines.push("");

  for (const cat of SEO_CATEGORIES) {
    const checks = getChecksInCategory(cat);
    if (checks.length === 0) continue;
    const seo = getCategorySeo(cat);
    lines.push(
      `## ${getCategoryLabel(cat)} (${checks.length} with a fix guide)`,
    );
    lines.push("");
    lines.push(oneLine(seo.intro));
    lines.push("");
    for (const check of checks) {
      lines.push(
        `- [How to fix: ${check.title}](${abs(`/checks/${check.id}`)}) ${md(`/checks/${check.id}`)}: ${check.severity} severity. ${clamp(check.description)}`,
      );
    }
    lines.push("");
  }

  lines.push(...languagesSection());

  return lines.join("\n");
}

export function GET(): Response {
  body ??= buildLlmsFullTxt();
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, must-revalidate",
    },
  });
}
