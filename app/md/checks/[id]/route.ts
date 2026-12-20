import { APP_URL } from "@/lib/config/constants";
import { isGeneratedFiller } from "@/lib/seo/check-meta";
import {
  getAllChecks,
  getCategoryLabel,
  getCheckById,
} from "@/lib/seo/checks-content";
import { mdFenced } from "@/lib/reports/md-escape";
import {
  markdownNotFound,
  canonicalLink,
  markdownResponse,
} from "@/lib/seo/markdown-twin";

// Served at /checks/<id>.md, rewritten here by middleware.ts. The same
// loader and the same sections as app/checks/[id]/page.tsx.
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return getAllChecks().map((check) => ({ id: check.id }));
}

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
    `# How to fix: ${check.title}`,
    "",
    `${APP_URL}/checks/${check.id}`,
    "",
    ...facts.map((fact) => `- ${fact}`),
    "",
    check.description,
    "",
    "## Why it matters",
    "",
    check.riskImpact,
    "",
  ];
  if (
    check.explanation &&
    check.explanation !== check.riskImpact &&
    check.explanation !== check.description &&
    !isGeneratedFiller(check.explanation)
  ) {
    lines.push(check.explanation, "");
  }
  if (check.fixSteps.length > 0) {
    lines.push("## How to fix it", "");
    check.fixSteps.forEach((step, i) => lines.push(`${i + 1}. ${step}`));
    lines.push("");
  }
  if (check.codeExamples.length > 0) {
    lines.push("## Code examples", "");
    for (const example of check.codeExamples) {
      lines.push(
        example.label,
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
