import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { MOVED_ANCHORS, resolveMovedAnchor } from "@/lib/docs/moved-anchors";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const read = (file: string) => readFileSync(file, "utf8");
const page = read("app/docs/triage/page.tsx");
const flat = page.replace(/\s+/g, " ");

describe("/docs/triage as a guide", () => {
  const entry = DOCS_PAGES.find((item) => item.href === "/docs/triage");

  it("renders the guide closers and no reference components", () => {
    expect(page).toContain("<DocsRelated");
    expect(page).toContain("<DocsNextSteps");
    expect(page).not.toMatch(/<(EndpointCard|ParamTable)\b/);
  });

  it("keeps #false-positives and the personal-checklist callout from wave 2", () => {
    expect(flat).toContain('id="false-positives"');
    expect(flat).toContain(
      "Remediation is a personal checklist, not a team task board",
    );
  });

  it("says a low confidence score weighs less and only a false-positive mark takes a finding out", () => {
    const at = flat.indexOf('id="false-positives"');
    const section = flat.slice(at, flat.indexOf('id="compare"'));
    expect(section).toContain("A low confidence score is not a verdict");
    expect(section).toContain("only weighs less");
    expect(section).toContain("own false-positive mark takes it out");
    expect(section).toContain("/docs/results#confidence");
  });

  it("keeps the remediation API heading with only the sentence and the link", () => {
    const at = page.indexOf('id="remediation-api"');
    expect(page.slice(at, page.indexOf("</DocsSubSection>", at))).toContain(
      "<InternalOnlyNote />",
    );
    expect(page).not.toContain("internalPath");
    expect(page).not.toContain("CodeBlock");
  });

  it("lists every anchor of the registry's table of contents", () => {
    expect(entry?.toc.map((item) => item.id)).toEqual(
      expect.arrayContaining(["compare", "limits", "next", "false-positives"]),
    );
    for (const item of entry!.toc) expect(flat).toContain(`id="${item.id}"`);
  });

  it("carries no code path, column name or internal type", () => {
    const copy = page.slice(page.indexOf("export default function"));
    expect(copy).not.toMatch(/lib\/|finding_id|scan_history|fnvHash/);
  });
});

describe("#compare moved in from sharing", () => {
  it("forwards the old sharing anchor to it", () => {
    expect(resolveMovedAnchor("/docs/sharing", "#compare")).toBe(
      "/docs/triage#compare",
    );
    expect(MOVED_ANCHORS["/docs/sharing"].compare).toBe("/docs/triage#compare");
    expect(read("app/docs/sharing/page.tsx")).not.toContain('id="compare"');
  });

  it("names the four groups the Compare page really shows", () => {
    const list = read("components/compare/compare-findings-list.tsx");
    const groups = {
      New: "groupNew",
      Fixed: "groupFixed",
      "Severity changed": "groupChanged",
      Unchanged: "groupUnchanged",
    };
    for (const [label, key] of Object.entries(groups)) {
      expect(CATALOG.en.compare[key as keyof typeof CATALOG.en.compare]).toBe(
        label,
      );
      expect(list).toContain(`t("${key}")`);
      expect(flat).toContain(`group: "${label}"`);
    }
  });

  it("says findings are matched by id, as the diff does", () => {
    expect(read("lib/history/compare-diff.ts")).toContain(
      "Keyed by finding id",
    );
    expect(flat).toContain("matched by their id, not by their title");
    expect(flat).not.toContain("matched by title");
  });
});
