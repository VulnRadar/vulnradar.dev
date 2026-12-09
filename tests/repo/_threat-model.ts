import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Reads the "## Threat model" section of SECURITY.md into its threats, and
 * says what is wrong with them. Kept apart from the test so the test can feed
 * it a fixture and prove that a missing file is caught.
 *
 * The shape it reads: each threat starts at `#### T<n>. <title>`, and carries
 * `Mitigation:` and `Tests:` fields (and optionally `Who:` and `Open:`). A
 * field runs until the next field label or a blank line. Only backticked
 * tokens that look like paths count: they contain a `/` or end in a file
 * extension, so a backticked function name such as `safeRedirect` is prose. A
 * path with `[id]` in it is a literal directory name, the way Next names
 * route segments on disk.
 */

export type Threat = {
  id: string;
  title: string;
  mitigation: string[];
  tests: string[];
  open: string | null;
};

const SECTION_HEADING = /^## Threat model[ \t]*$/m;
const NEXT_SECTION = /^## /m;
const THREAT_HEADING = /^#### (T\d+)\. (.+)$/gm;
const FIELD = /^(Who|Mitigation|Tests|Open):/;
const PATH_LIKE = /\/|\.(?:ts|tsx|mjs|js|json|yml|yaml|toml|md)$/;
const TEST_FILE = /\.test\.tsx?$/;

/** The text between "## Threat model" and the next "## " heading, or null. */
export function threatModelSection(md: string): string | null {
  const text = md.replace(/\r\n/g, "\n");
  const start = text.search(SECTION_HEADING);
  if (start === -1) return null;
  const body = text.slice(start).replace(SECTION_HEADING, "");
  const end = body.search(NEXT_SECTION);
  return end === -1 ? body : body.slice(0, end);
}

function fields(block: string): Map<string, string> {
  const out = new Map<string, string>();
  let current: string | null = null;
  for (const line of block.split("\n")) {
    const label = FIELD.exec(line);
    if (label) {
      current = label[1];
      out.set(current, line.slice(label[0].length).trim());
    } else if (line.trim() === "") {
      current = null;
    } else if (current) {
      out.set(current, `${out.get(current)} ${line.trim()}`);
    }
  }
  return out;
}

function paths(field: string | undefined): string[] {
  if (!field) return [];
  return [...field.matchAll(/`([^`]+)`/g)]
    .map((m) => m[1].trim())
    .filter((token) => PATH_LIKE.test(token) && !/\s/.test(token));
}

export function parseThreatModel(md: string): Threat[] {
  const section = threatModelSection(md);
  if (section === null) return [];
  const heads = [...section.matchAll(THREAT_HEADING)];
  return heads.map((head, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : section.length;
    const block = section.slice(head.index + head[0].length, end);
    const f = fields(block);
    return {
      id: head[1],
      title: head[2].trim(),
      mitigation: paths(f.get("Mitigation")),
      tests: paths(f.get("Tests")),
      open: f.get("Open") ?? null,
    };
  });
}

/** The named paths that are not on disk under `root`. */
export function missingFiles(root: string, named: string[]): string[] {
  return named.filter((p) => !existsSync(path.join(root, p)));
}

/** Every problem with one threat, each message naming the threat id. */
export function threatProblems(root: string, t: Threat): string[] {
  const problems: string[] = [];
  if (t.mitigation.length === 0) {
    problems.push(`${t.id} names no file on its Mitigation: line`);
  }
  if (!t.tests.some((p) => TEST_FILE.test(p))) {
    problems.push(`${t.id} names no test file on its Tests: line`);
  }
  for (const p of t.tests) {
    if (!p.startsWith("tests/")) {
      problems.push(`${t.id} names ${p} on its Tests: line, outside tests/`);
    }
  }
  for (const p of missingFiles(root, [...t.mitigation, ...t.tests])) {
    problems.push(`${t.id} names ${p}, which does not exist`);
  }
  return problems;
}
