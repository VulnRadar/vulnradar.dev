/**
 * Every <h2 className> is one of the three documented tiers (CLAUDE.md, "H2
 * tiers"), and none is an uppercase eyebrow.
 *
 *   marketing   text-2xl sm:text-3xl font-semibold tracking-tight text-balance
 *   group       text-lg font-semibold tracking-tight text-foreground
 *   panel       text-base font-semibold tracking-tight text-foreground
 *
 * There were 85 H2s in more than twenty spellings of those three jobs, so the
 * same heading rendered at four or five sizes across /pricing, /checkout,
 * /billing and /badge, and four panels on the host report were uppercase
 * 12px labels that put a heading in the screen-reader outline for what is
 * only a caption. A caption is a <p> or a <span>.
 *
 * A className conforms when it carries every token of one tier and none of the
 * tokens that set a different size or weight. Margin, flex and hover tokens
 * are the call site's own business and are left alone. Class names built at
 * runtime (an identifier, a function call) cannot be read from source and are
 * skipped; the string literals inside a cn() call are read.
 *
 * BASELINE_TIER and BASELINE_UPPERCASE are the files other owners have not
 * brought across yet, by count, and only shrink. The modal title in
 * components/ui/modal-shell.tsx and the dialogs that mirror it are a fourth
 * thing on purpose: a title that labels a dialog, sized to the dialog.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(__dirname, "..", "..", "..");

const TIERS: string[][] = [
  [
    "text-2xl",
    "sm:text-3xl",
    "font-semibold",
    "tracking-tight",
    "text-balance",
  ],
  ["text-lg", "font-semibold", "tracking-tight", "text-foreground"],
  ["text-base", "font-semibold", "tracking-tight", "text-foreground"],
];

/** A token that sets a size or weight no tier uses, or an eyebrow's styling. */
const OFF_TIER =
  /^(?:font-(?:bold|medium|normal|mono)|text-(?:xs|sm|xl|3xl|4xl|\[[^\]]+\])|sm:text-(?:xl|2xl|4xl)|uppercase|leading-tight)$/;

/** Files whose H2s are not on a tier yet, by count. Only shrinks. */
const BASELINE_TIER: Record<string, number> = {
  "app/alternatives/[competitor]/page.tsx": 4,
  "app/checkout/[productId]/page.tsx": 2,
  "app/checks/[id]/page.tsx": 7,
  "app/checks/category/[category]/page.tsx": 1,
  "app/compare/page.tsx": 1,
  "app/dev/modals/workbench.tsx": 3,
  "app/shared/[token]/page.tsx": 1,
  "components/admin/shared/admin-mobile-toc.tsx": 1,
  "components/admin/shared/panel-header.tsx": 1,
  "components/badge/badge-preview.tsx": 2,
  "components/badge/badge-scan-list.tsx": 1,
  "components/billing/credit-topup.tsx": 2,
  "components/billing/credits-overview.tsx": 1,
  "components/changelog/changelog-release.tsx": 1,
  "components/compare/compare-findings-list.tsx": 1,
  "components/docs/docs-mobile-nav.tsx": 1,
  "components/docs/docs-section.tsx": 1,
  "components/docs/docs-sidebar.tsx": 2,
  "components/docs/docs-toc.tsx": 1,
  "components/legal/legal-section.tsx": 1,
  "components/repos/github-scan-result-modal.tsx": 1,
  "components/scanner/ai-verify-result-modal.tsx": 1,
  "components/scanner/issue-detail.tsx": 2,
  "components/scanner/scan-summary.tsx": 1,
  "components/shared/tour/tour-callout.tsx": 1,
  "components/ui/modal-shell.tsx": 1,
};
/** Files with an uppercase H2 still, by count. Only shrinks. */
const BASELINE_UPPERCASE: Record<string, number> = {
  "app/alternatives/[competitor]/page.tsx": 1,
  "app/dev/modals/workbench.tsx": 3,
  "app/shared/[token]/page.tsx": 1,
  "components/admin/shared/admin-mobile-toc.tsx": 1,
  "components/docs/docs-mobile-nav.tsx": 1,
  "components/docs/docs-toc.tsx": 1,
};

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsxFiles(full));
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/** The class text of an <h2>, or null when it is built at runtime. */
function classTextOf(
  opening: ts.JsxOpeningLikeElement,
  sf: ts.SourceFile,
): string | null | undefined {
  const attr = opening.attributes.properties.find(
    (p): p is ts.JsxAttribute =>
      ts.isJsxAttribute(p) && p.name.getText(sf) === "className",
  );
  if (!attr) return undefined;
  const init = attr.initializer;
  if (init && ts.isStringLiteral(init)) return init.text;
  if (init && ts.isJsxExpression(init) && init.expression) {
    const expr = init.expression;
    if (ts.isNoSubstitutionTemplateLiteral(expr) || ts.isStringLiteral(expr)) {
      return expr.text;
    }
    if (ts.isCallExpression(expr)) {
      const parts: string[] = [];
      const visit = (n: ts.Node) => {
        if (ts.isStringLiteralLike(n)) parts.push(n.text);
        ts.forEachChild(n, visit);
      };
      expr.arguments.forEach(visit);
      return parts.join(" ");
    }
  }
  return null;
}

function onATier(classText: string): boolean {
  const tokens = classText.split(/\s+/).filter(Boolean);
  // A visually hidden heading has no size to be on a tier.
  if (tokens.includes("sr-only")) return true;
  return TIERS.some((tier) => {
    if (!tier.every((t) => tokens.includes(t))) return false;
    return !tokens.some((t) => OFF_TIER.test(t) && !tier.includes(t));
  });
}

interface Found {
  file: string;
  line: number;
  classText: string;
}

function h2sIn(file: string): Found[] {
  const source = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: Found[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(sf) === "h2"
    ) {
      const classText = classTextOf(node, sf);
      if (typeof classText === "string") {
        found.push({
          file: path.relative(ROOT, file).replace(/\\/g, "/"),
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          classText,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const all = ["app", "components"].flatMap((d) =>
  tsxFiles(path.join(ROOT, d)).flatMap(h2sIn),
);

function countBy(rows: Found[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.file] = (counts[r.file] ?? 0) + 1;
  return counts;
}

function over(
  counts: Record<string, number>,
  baseline: Record<string, number>,
): string[] {
  return Object.entries(counts)
    .filter(([file, n]) => n > (baseline[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} (allowed ${baseline[file] ?? 0})`);
}

describe("H2 tiers", () => {
  it("has headings to check", () => {
    expect(all.length).toBeGreaterThan(60);
  });

  it("puts every <h2 className> on one of the three tiers", () => {
    const counts = countBy(all.filter((h) => !onATier(h.classText)));
    expect(over(counts, BASELINE_TIER)).toEqual([]);
  });

  it("has no uppercase eyebrow H2", () => {
    const counts = countBy(
      all.filter((h) => /\buppercase\b/.test(h.classText)),
    );
    expect(over(counts, BASELINE_UPPERCASE)).toEqual([]);
  });

  it("keeps the pages this was written for clean", () => {
    const owned = [
      "app/pricing/page.tsx",
      "app/checks/page.tsx",
      "app/tools/page.tsx",
      "app/alternatives/page.tsx",
      "components/landing/landing-faq.tsx",
      "components/landing/landing-use-cases.tsx",
      "components/pricing/pricing-faq.tsx",
      "components/host/danger-score-trend.tsx",
    ];
    const bad = all.filter(
      (h) => owned.includes(h.file) && !onATier(h.classText),
    );
    expect(bad).toEqual([]);
  });

  it("recognises the tiers and the drift", () => {
    expect(
      onATier(
        "text-2xl sm:text-3xl font-semibold tracking-tight mb-6 text-balance",
      ),
    ).toBe(true);
    expect(
      onATier("text-lg font-semibold tracking-tight text-foreground"),
    ).toBe(true);
    expect(
      onATier(
        "text-base font-semibold tracking-tight text-foreground flex gap-2",
      ),
    ).toBe(true);
    expect(
      onATier("text-lg sm:text-xl font-semibold tracking-tight mb-4"),
    ).toBe(false);
    expect(
      onATier(
        "text-xs font-semibold uppercase tracking-wide text-muted-foreground",
      ),
    ).toBe(false);
    expect(onATier("text-2xl font-semibold tracking-tight mb-3")).toBe(false);
  });
});
