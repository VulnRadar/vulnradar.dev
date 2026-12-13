import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(__dirname, "..", "..");

/** Every .ts and .tsx file under `dir`, as absolute paths. */
export function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Every .tsx file under `dir`, as absolute paths. */
export function tsxFiles(dir: string): string[] {
  return sourceFiles(dir).filter((file) => file.endsWith(".tsx"));
}

/** Drops block comments and whole-line or trailing // comments (not a // inside a URL). */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
}

export function relativePath(file: string): string {
  return path.relative(ROOT, file).split(path.sep).join("/");
}

/** Calls `visit` with the text and repo-relative path of every source file under `dirs`. */
export function forEachSource(
  dirs: string[],
  visit: (src: string, file: string) => void,
): void {
  for (const dir of dirs) {
    for (const file of sourceFiles(path.join(ROOT, dir))) {
      visit(readFileSync(file, "utf8"), relativePath(file));
    }
  }
}

/** Counts per repo-relative path for every file under `dirs` where `count` finds something. */
export function countByFile(
  dirs: string[],
  count: (src: string, file: string) => number,
): Record<string, number> {
  const found: Record<string, number> = {};
  forEachSource(dirs, (src, file) => {
    const n = count(src, file);
    if (n > 0) found[file] = n;
  });
  return found;
}

/** Ratchet verdicts: keys over their allowance, and baseline entries that no longer hold. */
export function ratchet(
  actual: Record<string, number>,
  baseline: Record<string, number>,
): { over: string[]; stale: string[] } {
  const over = Object.entries(actual)
    .filter(([key, n]) => n > (baseline[key] ?? 0))
    .map(([key, n]) => `${key}: ${n}, allowed ${baseline[key] ?? 0}`);
  const stale = Object.entries(baseline)
    .filter(([key, n]) => (actual[key] ?? 0) < n)
    .map(([key, n]) => `${key}: allowed ${n}, now ${actual[key] ?? 0}`);
  return { over, stale };
}
