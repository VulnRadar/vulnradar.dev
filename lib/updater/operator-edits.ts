/**
 * Keeps an operator's edits to the files they are told to edit
 * (OPERATOR_EDITED_FILES in release-paths.ts) across an update.
 *
 * The copy used to overwrite lib/config/config-values.ts with the release's,
 * so a bare-metal install lost its name, URL and branding on every update and
 * nothing said so. Keeping the operator's copy instead is not an option
 * either: the release changes that file too, at the least its version.
 *
 * So it is a three-way merge against the copy the running release shipped,
 * which is the only way to tell the operator's lines from the release's. The
 * operator's copy is backed up first, whatever happens next, and when both
 * sides changed the same lines the update stops before a file is copied.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

export class OperatorEditConflict extends Error {}

export interface PreservedEdit {
  relPath: string;
  merged: string;
  backupPath: string;
}

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * For each line of `a`, the index of the line of `b` it lines up with in a
 * longest common subsequence, or -1. The common head and tail are matched
 * directly, so the table only covers the lines that changed.
 */
function matchLines(a: string[], b: string[]): Int32Array {
  const match = new Int32Array(a.length).fill(-1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    match[start] = start;
    start++;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
    match[endA] = endB;
  }
  const n = endA - start;
  const m = endB - start;
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] =
        a[start + i] === b[start + j]
          ? lcs[(i + 1) * w + j + 1] + 1
          : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[start + i] === b[start + j]) {
      match[start + i] = start + j;
      i++;
      j++;
    } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) i++;
    else j++;
  }
  return match;
}

function sameLines(x: string[], y: string[]): boolean {
  return x.length === y.length && x.every((line, i) => line === y[i]);
}

/**
 * Line-based three-way merge (diff3): a region only one side changed takes
 * that side, a region both changed the same way takes it once, and a region
 * both changed differently is a conflict, answered with null. Line endings
 * are normalised to \n.
 */
export function mergeThreeWay(
  base: string,
  ours: string,
  theirs: string,
): string | null {
  const o = base.split(/\r?\n/);
  const a = ours.split(/\r?\n/);
  const b = theirs.split(/\r?\n/);
  const toA = matchLines(o, a);
  const toB = matchLines(o, b);
  const out: string[] = [];
  let i = 0;
  let ia = 0;
  let ib = 0;
  for (;;) {
    while (i < o.length && toA[i] === ia && toB[i] === ib) {
      out.push(o[i]);
      i++;
      ia++;
      ib++;
    }
    if (i >= o.length && ia >= a.length && ib >= b.length) break;
    // The next base line both sides still have is where this region ends.
    let j = i;
    while (j < o.length && (toA[j] === -1 || toB[j] === -1)) j++;
    const endA = j < o.length ? toA[j] : a.length;
    const endB = j < o.length ? toB[j] : b.length;
    const was = o.slice(i, j);
    const mine = a.slice(ia, endA);
    const theirsNow = b.slice(ib, endB);
    if (sameLines(mine, was)) out.push(...theirsNow);
    else if (sameLines(theirsNow, was) || sameLines(mine, theirsNow))
      out.push(...mine);
    else return null;
    i = j;
    ia = endA;
    ib = endB;
  }
  return out.join("\n");
}

/**
 * Runs before anything is copied. For each file the operator changed since
 * the running release shipped it, backs their copy up under `backupDir` and
 * returns the merge to write in place of the release's copy. Throws
 * OperatorEditConflict, with nothing copied yet, when the merge cannot be
 * made. A file the operator never touched is left to the normal copy.
 */
export async function planOperatorEdits(opts: {
  files: readonly string[];
  previousRoot: string;
  sourceRoot: string;
  appRoot: string;
  backupDir: string;
  /** Distinguishes this update's backups, e.g. "v4.0.0-to-v4.0.1". */
  label: string;
}): Promise<PreservedEdit[]> {
  const edits: PreservedEdit[] = [];
  for (const relPath of opts.files) {
    const ours = await readOrNull(path.join(opts.appRoot, relPath));
    const base = await readOrNull(path.join(opts.previousRoot, relPath));
    if (ours === null || ours === base) continue;

    // Never .ts: tsconfig includes **/*.ts, so a backup the build could see
    // would fail it on the backup's relative imports.
    const backupPath = path.join(
      opts.backupDir,
      `${path.basename(relPath)}.${opts.label}.bak`,
    );
    await fs.mkdir(opts.backupDir, { recursive: true });
    await fs.writeFile(backupPath, ours);

    const theirs = await readOrNull(path.join(opts.sourceRoot, relPath));
    const merged =
      base === null || theirs === null
        ? null
        : mergeThreeWay(base, ours, theirs);
    if (merged === null) {
      throw new OperatorEditConflict(
        `${relPath} has your own edits on or right next to lines this release also changes, so the update stopped before copying anything. Your copy is saved at ${path.relative(opts.appRoot, backupPath).split(path.sep).join("/")}. Undo the edits on and next to the lines the release changes, run the update again, then make them again by hand.`,
      );
    }
    edits.push({ relPath, merged, backupPath });
  }
  return edits;
}
