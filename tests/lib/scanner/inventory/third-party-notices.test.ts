import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints";

/**
 * Owner decision T7: rules may be cherry-picked from webappanalyzer (GPL-3.0),
 * and each one is recorded in THIRD_PARTY_NOTICES.md. The rule's `source`
 * field is the record in the code; the notice is the record a reader sees.
 * This keeps the two from drifting in either direction.
 */

const NOTICES = readFileSync(
  path.join(process.cwd(), "THIRD_PARTY_NOTICES.md"),
  "utf8",
);

/** The "- Name" lines under "### Technologies taken" in the webappanalyzer section. */
function listedTechnologies(text: string): string[] {
  const section = /^## webappanalyzer\b[\s\S]*?(?=^## |(?![\s\S]))/m.exec(text);
  if (!section) return [];
  const list = /^### Technologies taken\s*$([\s\S]*?)(?=^#|(?![\s\S]))/m.exec(
    section[0],
  );
  if (!list) return [];
  return list[1]
    .split(/\r?\n/)
    .map((line) => /^- (.+)$/.exec(line.trim())?.[1]?.trim())
    .filter((name): name is string => !!name);
}

function technologiesInRules(): Set<string> {
  const names = new Set<string>();
  for (const fingerprint of FINGERPRINTS) {
    for (const rule of fingerprint.rules) {
      if (rule.source?.upstream === "webappanalyzer") {
        names.add(rule.source.technology);
      }
    }
  }
  return names;
}

describe("THIRD_PARTY_NOTICES.md: webappanalyzer", () => {
  const listed = listedTechnologies(NOTICES);
  const used = technologiesInRules();

  it("names the upstream repository and its license", () => {
    expect(NOTICES).toContain("https://github.com/enthec/webappanalyzer");
    expect(NOTICES).toMatch(/General Public License v3\.0/);
  });

  it("is read from the notice at all", () => {
    expect(used.size).toBeGreaterThan(0);
    expect(listed.length).toBeGreaterThan(0);
  });

  it("lists every technology a rule was taken from", () => {
    expect([...used].filter((name) => !listed.includes(name))).toEqual([]);
  });

  it("lists no technology that no rule carries", () => {
    expect(listed.filter((name) => !used.has(name))).toEqual([]);
  });

  it("lists each technology once", () => {
    expect(listed.length).toBe(new Set(listed).size);
  });

  it("reads the list the way the notice writes it", () => {
    expect(
      listedTechnologies(
        "## webappanalyzer x\n\ntext\n\n### Technologies taken\n\n- A\n- B C\n\n## Next\n\n- D\n",
      ),
    ).toEqual(["A", "B C"]);
  });
});
