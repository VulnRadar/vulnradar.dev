/**
 * The knowledge tools. Search, check lookups and release notes run for real
 * against the committed check registry and knowledge files; only the changelog
 * is swapped out where a case needs an unreleased first entry.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

let changelogFixture: string | null = null;
vi.mock("@/lib/ai/knowledge-files", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/ai/knowledge-files")>();
  return {
    ...actual,
    readKnowledgeFile: (...segments: string[]) =>
      changelogFixture !== null && segments.at(-1) === "changelog-knowledge.md"
        ? changelogFixture
        : actual.readKnowledgeFile(...segments),
  };
});

const tools = await import("@/lib/ai/chat/knowledge-tools");

beforeEach(() => {
  changelogFixture = null;
});

describe("getCheck", () => {
  it("returns the real definition, fix steps included", () => {
    const out = tools.getCheck("hsts-missing");
    expect(out.found).toBe(true);
    if (!out.found) return;
    expect(out.title).toMatch(/Strict Transport Security/);
    expect(out.fixSteps.length).toBeGreaterThan(0);
    expect(out.page).toBe("/checks/hsts-missing");
  });

  it("accepts the id a scan reports, with its hash", () => {
    const out = tools.getCheck("hsts-missing--1a2b3c4d");
    expect(out.found).toBe(true);
    if (!out.found) return;
    expect(out.id).toBe("hsts-missing");
  });

  it("maps an async finding id to the check documented for it", async () => {
    const { ASYNC_CHECK_PAGE_IDS } =
      await import("@/lib/seo/check-page-ids.generated");
    const { getCheckDef } = await import("@/lib/scanner/registry");
    const asyncId = Object.keys(ASYNC_CHECK_PAGE_IDS).find((id) =>
      getCheckDef(ASYNC_CHECK_PAGE_IDS[id]),
    );
    expect(asyncId).toBeTruthy();
    const out = tools.getCheck(`${asyncId}--0a1b2c3d`);
    expect(out.found).toBe(true);
    if (!out.found) return;
    expect(out.id).toBe(ASYNC_CHECK_PAGE_IDS[asyncId!]);
  });

  it("links a page only for a check that has one", async () => {
    const { allCheckDefs } = await import("@/lib/scanner/registry");
    const { getCheckById } = await import("@/lib/seo/checks-content");
    for (const def of allCheckDefs) {
      const out = tools.getCheck(def.id);
      if (!out.found) throw new Error(`${def.id} not found`);
      if (getCheckById(def.id)) {
        expect(out.page, def.id).toBe(`/checks/${def.id}`);
      } else {
        // Null, or the legacy sibling this check merges into. Never a path
        // the check page would 404.
        expect(
          out.page === null || getCheckById(out.page.replace("/checks/", "")),
          `${def.id} -> ${out.page}`,
        ).toBeTruthy();
      }
    }
  });

  it("gives a PageCheck that merges into a legacy check the legacy check's page", async () => {
    const { pageCheckGroups } =
      await import("@/lib/scanner/checks/page-checks");
    const { LEGACY_DEDUPE_GROUPS } = await import("@/lib/scanner/dedupe");
    const { getCheckById } = await import("@/lib/seo/checks-content");
    const grouped = Object.keys(pageCheckGroups).filter(
      (id) =>
        !getCheckById(id) &&
        Object.entries(LEGACY_DEDUPE_GROUPS).some(
          ([legacyId, group]) =>
            group === pageCheckGroups[id] && getCheckById(legacyId),
        ),
    );
    expect(grouped.length).toBeGreaterThan(0);
    const out = tools.getCheck(grouped[0]);
    if (!out.found) throw new Error("not found");
    expect(out.page).toMatch(/^\/checks\/[a-z0-9-]+$/);
    expect(out.page).not.toBe(`/checks/${grouped[0]}`);
  });

  it("offers real ids for a near miss instead of a dead end", () => {
    const out = tools.getCheck("hsts");
    expect(out.found).toBe(false);
    if (out.found) return;
    expect(out.similar).toContain("hsts-missing");
  });

  it("offers ids for a near miss written as a finding id", () => {
    const out = tools.getCheck("hsts--1a2b3c4d");
    if (out.found) throw new Error("found");
    expect(out.similar).toContain("hsts-missing");
  });
});

describe("searchKnowledge", () => {
  it("only returns hits from the source asked for", () => {
    const out = tools.searchKnowledge(
      "terms of service account termination",
      "legal",
    );
    expect(out.found).toBe(true);
    if (!out.found) return;
    expect(out.hits.every((h) => h.source === "legal")).toBe(true);
  });

  it("never returns the checks source when no source is asked for", () => {
    for (const q of [
      "content security policy header",
      "cookie secure flag",
      "csp unsafe inline",
    ]) {
      const out = tools.searchKnowledge(q);
      if (!out.found) continue;
      expect(out.hits.map((h) => h.source)).not.toContain("checks");
    }
  });

  it("gives each hit a ref, a short snippet and the top hit's text, within budget", () => {
    const out = tools.searchKnowledge("how do I self host vulnradar");
    expect(out.found).toBe(true);
    if (!out.found) return;
    expect(out.hits.length).toBeLessThanOrEqual(6);
    for (const hit of out.hits) {
      expect(hit.ref).toMatch(new RegExp(`^${hit.source}/`));
      expect(hit.snippet.length).toBeLessThanOrEqual(220);
      expect(hit.snippet).not.toMatch(/^#/);
    }
    expect(out.top?.ref).toBe(out.hits[0].ref);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(5_500);
  });

  it("returns one hit per page", () => {
    const out = tools.searchKnowledge("self hosting docker compose", "docs");
    if (!out.found) throw new Error("nothing matched");
    const pages = out.hits.map((h) => h.ref.split(" > ")[0]);
    expect(new Set(pages).size).toBe(pages.length);
  });

  it("returns the top hit's text when it is shorter than the smallest cut", () => {
    // The header name, not "rate limit": the v4 reference's demo-scan card
    // also talks about a remaining budget and outranks the short section.
    const out = tools.searchKnowledge("X-RateLimit-Remaining header", "docs");
    if (!out.found) throw new Error("nothing matched");
    expect(out.hits[0].chars).toBeLessThan(400);
    expect(out.top?.ref).toBe(out.hits[0].ref);
    expect(out.top?.text).toHaveLength(out.hits[0].chars);
  });

  it("keeps every result under the size budget for a spread of questions", () => {
    for (const q of [
      "what is new in version 3.9.0",
      "how do I export a pdf report",
      "who can see my scan results",
      "api rate limit",
      "webhook slack discord",
      "privacy policy data retention",
    ]) {
      const out = tools.searchKnowledge(q);
      expect(JSON.stringify(out).length, q).toBeLessThanOrEqual(5_500);
    }
  });

  it("honours the limit", () => {
    // A word in more than half the sections (such as "scan") weighs nothing
    // and matches nothing, so the query is one that has more than two hits.
    const all = tools.searchKnowledge("webhook");
    if (!all.found) throw new Error("nothing matched");
    expect(all.hits.length).toBeGreaterThan(2);
    const out = tools.searchKnowledge("webhook", undefined, 2);
    if (!out.found) throw new Error("nothing matched");
    expect(out.hits.length).toBe(2);
  });

  it("says nothing matched rather than returning noise", () => {
    const out = tools.searchKnowledge("zzqxv qqqzzx");
    expect(out.found).toBe(false);
  });
});

describe("readKnowledge", () => {
  it("opens a hit by the ref the search gave it", () => {
    const search = tools.searchKnowledge(
      "pterodactyl pelican node egg",
      "docs",
    );
    if (!search.found) throw new Error("nothing matched");
    const out = tools.readKnowledge(search.hits[0].ref);
    if (!out.found) throw new Error("not found");
    expect(out.ref).toBe(search.hits[0].ref);
    expect(out.text).toHaveLength(search.hits[0].chars);
    expect(out.text).toContain("Pterodactyl");
  });

  it("pages through a whole page and says how to continue", () => {
    const first = tools.readKnowledge("docs/Self-Hosting");
    if (!first.found) throw new Error("not found");
    expect(first.parts).toBeGreaterThan(1);
    expect(first.more).toMatch(/part 2/);
    const last = tools.readKnowledge("docs/Self-Hosting", first.parts);
    if (!last.found) throw new Error("not found");
    expect(last.part).toBe(first.parts);
    expect(last).not.toHaveProperty("more");
  });

  it("says so for a ref or a part that does not exist", () => {
    expect(tools.readKnowledge("docs/No Such Page").found).toBe(false);
    expect(tools.readKnowledge("docs/Self-Hosting", 99).found).toBe(false);
  });
});

const entry = (n: number) =>
  `- [Code] **[FIXED]** **Change ${n}**\n  ${"detail ".repeat(60)}`;

function changelog(unreleasedFirst: boolean) {
  const long = Array.from({ length: 30 }, (_, i) => entry(i)).join("\n");
  return [
    "# Changelog",
    "---",
    ...(unreleasedFirst
      ? ["## v9.0.0 - Unreleased **(highlights)**\n### Changes\n" + entry(99)]
      : []),
    "## v8.1.0 - June 1, 2026 **(highlights)**\n### Changes\n" + long,
    "## v8.0.0 - May 1, 2026\n### Changes\n" + entry(1),
  ].join("\n\n");
}

describe("getReleaseNotes", () => {
  it("returns the latest published release, not the unreleased one above it", () => {
    changelogFixture = changelog(true);
    const out = tools.getReleaseNotes();
    if (!out.found) throw new Error("not found");
    expect(out.releases[0].version).toBe("8.1.0");
    expect(out.releases[0].published).toBe(true);
    expect(out.unreleasedVersions).toEqual(["9.0.0"]);
    expect(out.olderVersions).toEqual(["8.0.0"]);
    expect(out.releases[0].notes).not.toContain("Change 99");
  });

  it("returns one release, in a part under the cap, and says how to continue", () => {
    changelogFixture = changelog(true);
    const out = tools.getReleaseNotes();
    if (!out.found) throw new Error("not found");
    expect(out.releases[0].notes.length).toBeLessThanOrEqual(4_000);
    expect(out.part).toBe(1);
    expect(out.parts).toBeGreaterThan(1);
    expect(out.more).toMatch(/part 2/);
  });

  it("pages through a long release without losing or cutting an entry", () => {
    changelogFixture = changelog(false);
    const first = tools.getReleaseNotes("8.1.0");
    if (!first.found) throw new Error("not found");
    const pieces: string[] = [];
    for (let p = 1; p <= first.parts; p++) {
      const out = tools.getReleaseNotes("8.1.0", p);
      if (!out.found) throw new Error("not found");
      expect(out.releases[0].notes.length).toBeLessThanOrEqual(4_000);
      pieces.push(out.releases[0].notes);
    }
    const all = pieces.join("\n");
    for (let i = 0; i < 30; i++) expect(all).toContain(`**Change ${i}**`);
    // A part starts on an entry or a heading, never mid-entry.
    for (const piece of pieces.slice(1)) expect(piece).toMatch(/^(- |#)/);
  });

  it("clamps a part past the end to the last one", () => {
    changelogFixture = changelog(false);
    const out = tools.getReleaseNotes("8.1.0", 999);
    if (!out.found) throw new Error("not found");
    expect(out.part).toBe(out.parts);
  });

  it("says so when the release asked for is not published yet", () => {
    changelogFixture = changelog(true);
    const out = tools.getReleaseNotes("9.0.0");
    if (!out.found) throw new Error("not found");
    expect(out.releases[0].published).toBe(false);
    expect(out.note).toMatch(/not been published/);
    expect(out.instanceVersion).toBeTruthy();
  });

  it("finds a release by number, with or without the v", () => {
    for (const v of ["3.9.0", "v3.9.0"]) {
      const out = tools.getReleaseNotes(v);
      expect(out.found).toBe(true);
      if (!out.found) return;
      expect(out.releases[0].heading).toMatch(/^v3\.9\.0/);
    }
  });

  it("answers the default call inside the size budget on the real changelog", () => {
    const out = tools.getReleaseNotes();
    if (!out.found) throw new Error("not found");
    expect(out.releases[0].published).toBe(true);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(5_500);
  });

  it("lists real versions when the one asked for does not exist", () => {
    const out = tools.getReleaseNotes("0.0.1");
    expect(out.found).toBe(false);
    expect("knownVersions" in out && out.knownVersions!.length).toBeGreaterThan(
      0,
    );
  });
});

describe("the knowledge tools as the model sees them", () => {
  it("names exactly the tools it builds", () => {
    expect(Object.keys(tools.buildKnowledgeTools()).sort()).toEqual(
      [...tools.KNOWLEDGE_TOOL_NAMES].sort(),
    );
  });

  it("does not offer checks as a search source", () => {
    const schema = tools.buildKnowledgeTools().search_knowledge
      .inputSchema as import("zod").ZodType;
    expect(schema.safeParse({ query: "x", source: "checks" }).success).toBe(
      false,
    );
    expect(schema.safeParse({ query: "x", source: "docs" }).success).toBe(true);
  });

  it("accepts the last part of the longest release and the longest docs page", () => {
    const { read_knowledge, get_release_notes } = tools.buildKnowledgeTools();
    const release = tools.getReleaseNotes("4.0.0");
    const page = tools.readKnowledge("docs/Configuration");
    if (!release.found || !page.found) throw new Error("not found");
    expect(release.parts).toBeGreaterThan(60);
    expect(page.parts).toBeGreaterThan(20);
    expect(
      (get_release_notes.inputSchema as import("zod").ZodType).safeParse({
        version: "4.0.0",
        part: release.parts,
      }).success,
    ).toBe(true);
    expect(
      (read_knowledge.inputSchema as import("zod").ZodType).safeParse({
        ref: "docs/Configuration",
        part: page.parts,
      }).success,
    ).toBe(true);
  });

  it("trims strings and coerces numbers a small model sent as text", () => {
    const { get_release_notes, find_checks, read_knowledge } =
      tools.buildKnowledgeTools();
    expect(
      (read_knowledge.inputSchema as import("zod").ZodType).parse({
        ref: " docs/Self-Hosting ",
        part: "3",
      }),
    ).toEqual({ ref: "docs/Self-Hosting", part: 3 });
    expect(
      (get_release_notes.inputSchema as import("zod").ZodType).parse({
        version: " 3.9.0 ",
        part: "2",
      }),
    ).toEqual({ version: "3.9.0", part: 2 });
    expect(
      (find_checks.inputSchema as import("zod").ZodType).parse({
        query: " cookies ",
        limit: "5",
      }),
    ).toEqual({ query: "cookies", limit: 5 });
  });
});
