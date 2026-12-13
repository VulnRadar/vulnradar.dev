import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * A Next layout wraps every route under it. A docs layout that renders a
 * breadcrumb or article block while a child page directory exists sends the
 * block twice on the child, with the parent's path. The block belongs in the
 * section root's page.tsx (see app/docs/api/layout.tsx).
 */
const ROOT = path.resolve(__dirname, "../..");

function layouts(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(ROOT, dir), {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory()) continue;
    const rel = `${dir}/${entry.name}`;
    if (existsSync(path.join(ROOT, rel, "layout.tsx"))) out.push(rel);
    out.push(...layouts(rel));
  }
  return out;
}

function hasChildPage(dir: string): boolean {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).some(
    (e) =>
      e.isDirectory() &&
      (existsSync(path.join(ROOT, dir, e.name, "page.tsx")) ||
        hasChildPage(`${dir}/${e.name}`)),
  );
}

describe("docs layouts and structured data", () => {
  const sectionRoots = layouts("app/docs").filter(hasChildPage);

  it("finds the section roots", () => {
    expect(sectionRoots).toContain("app/docs/api");
    expect(sectionRoots).toContain("app/docs/self-hosting");
  });

  it.each(sectionRoots)("%s layout renders no structured data", (dir) => {
    const src = readFileSync(path.join(ROOT, dir, "layout.tsx"), "utf8");
    expect(src).not.toMatch(/StructuredData/);
  });
});
