import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { scrollBehavior } from "@/lib/ui/scroll-behavior";
import { REPO_ROOT } from "../../_helpers/api-routes";

/**
 * ux-a11y-16: a literal smooth scroll ignores prefers-reduced-motion, so the
 * profile error banner and the admin jump list animated long jumps for people
 * who had turned animation off.
 */
describe("scrollBehavior", () => {
  afterEach(() => vi.unstubAllGlobals());

  const withReducedMotion = (reduce: boolean) =>
    vi.stubGlobal("window", {
      matchMedia: (query: string) => ({
        matches: reduce && query === "(prefers-reduced-motion: reduce)",
      }),
    });

  it("is instant under reduced motion", () => {
    withReducedMotion(true);
    expect(scrollBehavior()).toBe("auto");
  });

  it("is smooth otherwise", () => {
    withReducedMotion(false);
    expect(scrollBehavior()).toBe("smooth");
  });

  it("is instant where there is no window to ask", () => {
    expect(scrollBehavior()).toBe("auto");
  });
});

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("no literal smooth scroll outside the helper", () => {
  it("every programmatic scroll asks scrollBehavior()", () => {
    const offenders: string[] = [];
    for (const top of ["app", "components", "lib"]) {
      for (const file of sourceFiles(join(REPO_ROOT, top))) {
        const lines = readFileSync(file, "utf8").split("\n");
        lines.forEach((line, i) => {
          const code = line.trim();
          // A comment may name the literal to explain why it is gone.
          if (code.startsWith("*") || code.startsWith("//")) return;
          if (/behavior:\s*["'`]smooth["'`]/.test(code)) {
            offenders.push(
              `${relative(REPO_ROOT, file).split(sep).join("/")}:${i + 1}`,
            );
          }
        });
      }
    }
    expect(offenders).toEqual([]);
  }, 60_000);
});
