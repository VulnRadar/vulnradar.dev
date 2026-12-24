import { APP_URL } from "@/lib/config/constants";
import { isGeneratedFiller } from "@/lib/seo/check-meta";
import { getCategoryLabel, getCheckById } from "@/lib/seo/checks-content";
import { mdFenced, mdText } from "@/lib/reports/md-escape";
import {
  markdownNotFound,
  canonicalLink,
  markdownResponse,
} from "@/lib/seo/markdown-twin";

// Served at /checks/<id>.md, rewritten here by middleware.ts. The same
// loader and the same sections as app/checks/[id]/page.tsx.
//
// Not force-static: it names this deployment's URL, which an image learns when
// it starts, not when it is built.
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const check = getCheckById(id);
  if (!check) return markdownNotFound();

  const facts = [
    `Severity: ${check.severity}`,
    `Category: ${getCategoryLabel(check.category)}`,
    check.cwe ? `CWE: ${check.cwe}` : null,
    check.owasp ? `OWASP Top 10: ${check.owasp}` : null,
    `Check id: ${check.id}`,
  ].filter(Boolean);

  const lines = [
    `# How to fix: ${mdText(check.title)}`,
    "",
    `${APP_URL}/checks/${check.id}`,
    "",
    ...facts.map((fact) => `- ${fact}`),
    "",
    mdText(check.description),
    "",
    "## Why it matters",
    "",
    mdText(check.riskImpact),
    "",
  ];
  if (
    check.explanation &&
    check.explanation !== check.riskImpact &&
    check.explanation !== check.description &&
    !isGeneratedFiller(check.explanation)
  ) {
    lines.push(mdText(check.explanation), "");
  }
  if (check.fixSteps.length > 0) {
    lines.push("## How to fix it", "");
    check.fixSteps.forEach((step, i) =>
      lines.push(`${i + 1}. ${mdText(step)}`),
    );
    lines.push("");
  }
  if (check.codeExamples.length > 0) {
    lines.push("## Code examples", "");
    for (const example of check.codeExamples) {
      lines.push(
        mdText(example.label),
        "",
        `\`\`\`${example.language}`,
        mdFenced(example.code),
        "```",
        "",
      );
    }
  }
  if (check.references.length > 0) {
    lines.push("## References", "");
    for (const ref of check.references) lines.push(`- ${ref}`);
    lines.push("");
  }
  return markdownResponse(
    lines.join("\n"),
    undefined,
    canonicalLink(`${APP_URL}/checks/${id}`),
  );
}
