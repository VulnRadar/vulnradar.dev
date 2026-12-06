/**
 * Every <Progress> has a name (ux-a11y-9).
 *
 * It renders role="progressbar", and without aria-label or aria-labelledby a
 * screen reader says "progress bar, 62 percent" and nothing about what. The
 * primitive warns in development; this reads the real JSX so a call site added
 * without a name fails here too.
 *
 * UNNAMED is the call sites that predate this, counted per file. Their owning
 * clusters name them and lower the entry; it never grows.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { hasAccessibleName } from "@/components/ui/progress";
import { ROOT } from "./_contrast";

const UNNAMED: Record<string, number> = {
  "components/profile/tabs/developer/api-keys-section.tsx": 1,
  "components/scanner/subdomain-discovery.tsx": 1,
};

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(ROOT, dir), {
    withFileTypes: true,
  })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) tsxFiles(rel, out);
    else if (e.name.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

function progressBars(rel: string): { named: boolean; line: number }[] {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  if (!src.includes("<Progress")) return [];
  const sf = ts.createSourceFile(
    rel,
    src,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: { named: boolean; line: number }[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(sf) === "Progress"
    ) {
      const names = node.attributes.properties.map((p) =>
        ts.isJsxAttribute(p) ? p.name.getText(sf) : "...",
      );
      found.push({
        // A spread may carry the name; it cannot be checked from the source.
        named:
          names.includes("aria-label") ||
          names.includes("aria-labelledby") ||
          names.includes("..."),
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const FILES = [...tsxFiles("app"), ...tsxFiles("components")].filter(
  (f) => f !== "components/ui/progress.tsx",
);
const BARS = Object.fromEntries(
  FILES.map((f) => [f, progressBars(f)]).filter(([, b]) => b.length > 0),
) as Record<string, { named: boolean; line: number }[]>;

describe("hasAccessibleName", () => {
  it("wants a label or a labelledby", () => {
    expect(hasAccessibleName({})).toBe(false);
    expect(hasAccessibleName({ "aria-label": "Scans used" })).toBe(true);
    expect(hasAccessibleName({ "aria-labelledby": "usage-heading" })).toBe(
      true,
    );
  });
});

describe("<Progress> call sites", () => {
  it("finds them, so the test is not checking nothing", () => {
    const total = Object.values(BARS).reduce((n, b) => n + b.length, 0);
    expect(total).toBeGreaterThanOrEqual(6);
  });

  it("none beyond the baseline is unnamed", () => {
    const offenders = Object.entries(BARS)
      .map(([rel, bars]) => ({
        rel,
        unnamed: bars.filter((b) => !b.named),
      }))
      .filter(({ rel, unnamed }) => unnamed.length > (UNNAMED[rel] ?? 0))
      .map(
        ({ rel, unnamed }) => `${rel}:${unnamed.map((b) => b.line).join(",")}`,
      );
    expect(offenders).toEqual([]);
  });

  it("the baseline names no file that is already clean", () => {
    const stale = Object.keys(UNNAMED).filter(
      (rel) => !(BARS[rel] ?? []).some((b) => !b.named),
    );
    expect(stale).toEqual([]);
  });

  it("the primitive says so in development when the name is missing", () => {
    const src = fs.readFileSync(
      path.join(ROOT, "components/ui/progress.tsx"),
      "utf8",
    );
    expect(src).toContain('process.env.NODE_ENV !== "production"');
    expect(src).toContain("hasAccessibleName(");
  });
});
