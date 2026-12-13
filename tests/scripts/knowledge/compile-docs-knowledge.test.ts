import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";
import { UI_PATHS } from "@/lib/docs/ui-paths";
import {
  compileDocs,
  extractFromPage,
  splitParagraph,
  uiPathLabels,
} from "../../../scripts/knowledge/compile-docs-knowledge.mjs";
import {
  createResolver,
  fileScope,
  findElements,
  stripJsx,
} from "../../../scripts/knowledge/docs-source.mjs";
import {
  checkTables,
  extractDocsTables,
} from "../../../scripts/knowledge/docs-tables.mjs";
import { readSettings } from "../../../scripts/knowledge/settings-reader.mjs";

const ROOT = path.resolve(__dirname, "../../..");

let compiled: ReturnType<typeof compileDocs>;
beforeAll(() => {
  compiled = compileDocs({ root: ROOT });
}, 60_000);

/** A page-shaped source, so the extractors can be tried on something small. */
function extract(source: string, route = "/docs/x", snapshot: unknown[] = []) {
  const ctx = {
    ...fileScope(source, () => undefined),
    route,
    unresolved: new Set<string>(),
  };
  return extractFromPage(source, ctx, snapshot);
}

describe("the real docs pages compile cleanly", () => {
  it("reports no problems: no leftover token, no unextracted table, no missing page", () => {
    expect(compiled.problems).toEqual([]);
  });

  it("names and orders pages from the docs registry, one heading per page", () => {
    const headings = [...compiled.markdown.matchAll(/^## (.+)$/gm)].map(
      (m) => m[1],
    );
    expect(headings).toEqual(DOCS_PAGES.map((p) => p.label));
    expect(compiled.pages.length).toBeGreaterThanOrEqual(DOCS_PAGES.length);
  });

  it("emits no level-1 hero heading and no debug summary table", () => {
    const outsideFences = compiled.markdown.replace(/^```[\s\S]*?^```/gm, "");
    expect(outsideFences).not.toMatch(/^# (?!VulnRadar Public Docs)/m);
    expect(compiled.markdown).not.toContain("Extraction summary");
  });

  it("labels every DocsUiPath key, quoted in the source or not", () => {
    const labels = uiPathLabels(ROOT);
    for (const [key, path] of Object.entries(UI_PATHS)) {
      expect(labels.get(key), key).toBe(path.segments.join(" > "));
    }
  });

  it("resolves the constants the pages are written in terms of", () => {
    for (const token of [
      "${APP_NAME}",
      "${APP_URL}",
      "${APP_VERSION}",
      "${EXACT_CHECK_COUNT}",
      "${ENGINE_VERSION}",
      "${APP_REPO}",
      "{APP_NAME}",
    ]) {
      expect(compiled.markdown, token).not.toContain(token);
    }
    expect(compiled.markdown).toContain("VulnRadar documentation");
  });

  it("keeps the numbers in the troubleshooting timeout sentence", () => {
    const fetchMax = SETTINGS_REGISTRY.SCAN_FETCH_TIMEOUT_MS.max / 1000;
    const crawlMax = SETTINGS_REGISTRY.CRAWL_PAGE_FETCH_TIMEOUT_MS.max / 1000;
    expect(compiled.markdown).toContain(
      `up to ${fetchMax} and ${crawlMax} seconds`,
    );
    expect(compiled.markdown).not.toContain("up to and seconds");
  });

  it("gives the API reference its notes and errors", () => {
    const start = compiled.markdown.indexOf("## API Reference");
    const api = compiled.markdown.slice(
      start,
      compiled.markdown.indexOf("\n## ", start + 1),
    );
    expect(api).toContain("- **Notes:**");
    expect(api).toContain("- **Errors:**");
    expect(api).toContain("- **Path parameters:**");
    expect(api).toContain("- **Query parameters:**");
  });

  it("carries a literal table, a table built at render time, and the settings", () => {
    expect(compiled.markdown).toContain("**Table: The three scan modes");
    expect(compiled.markdown).toContain("**Table: Team role capability matrix");
    const groups = new Set(
      Object.values(SETTINGS_REGISTRY).map((s) => s.group),
    );
    for (const group of groups) {
      expect(compiled.markdown, group).toContain(`### Settings: ${group}`);
    }
  });

  it("writes a search record for every page and every table-of-contents anchor", () => {
    const records = JSON.parse(compiled.searchIndex) as {
      href: string;
      page: string;
      section: string;
      audience: string;
      heading?: string;
      text?: string;
    }[];
    const hrefs = new Set(records.map((r) => r.href));
    for (const page of DOCS_PAGES) {
      expect(hrefs, page.href).toContain(page.href);
      for (const entry of page.toc)
        expect(hrefs).toContain(`${page.href}#${entry.id}`);
    }
    for (const r of records) {
      expect(r.href.startsWith("/docs")).toBe(true);
      expect(r.page).toBeTruthy();
      expect(r.section).toBeTruthy();
      expect(["use", "build", "run", "shared"]).toContain(r.audience);
      expect((r.text ?? "").length).toBeLessThanOrEqual(283);
    }
    expect(records.some((r) => r.heading && r.text)).toBe(true);
  });
});

describe("no paragraph of a docs page is missing from the knowledge", () => {
  const flat = (s: string) => s.replace(/\s+/g, " ");

  it("keeps every paragraph of every page, long ones split at sentences", () => {
    const missing: string[] = [];
    let long = 0;
    const markdown = flat(compiled.markdown);
    const resolver = createResolver(ROOT);
    const labels = uiPathLabels(ROOT);
    for (const page of compiled.pages) {
      const source = readFileSync(page.disk.path, "utf8");
      const ctx = resolver.scopeFor(page.disk.path, {
        route: page.href,
        uiPathLabels: labels,
      });
      for (const el of findElements(source, "p")) {
        const text = flat(stripJsx(el.body, ctx)).trim();
        if (text.length < 31 || /^[{<]/.test(text)) continue;
        if (text.length > 600) long++;
        for (const chunk of splitParagraph(text)) {
          if (!markdown.includes(chunk))
            missing.push(`${page.href}: ${chunk.slice(0, 80)}`);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(
      long,
      "the fixture of this test is paragraphs of 600+ characters",
    ).toBeGreaterThan(0);
  });

  it("does not stop at ten paragraphs a page", () => {
    const start = compiled.markdown.indexOf("## Command-line interface (CLI)");
    const cli = compiled.markdown.slice(
      start,
      compiled.markdown.indexOf("\n## ", start + 1),
    );
    const notes = cli.slice(cli.indexOf("### Notes"));
    expect(
      notes.split("\n").filter((l) => l.startsWith("- ")).length,
    ).toBeGreaterThan(10);
  });
});

describe("splitParagraph", () => {
  const sentence = (n: number) =>
    `Sentence number ${n} says something of about this length.`;

  it("leaves a short paragraph alone", () => {
    expect(splitParagraph("One short sentence.")).toEqual([
      "One short sentence.",
    ]);
  });

  it("splits a long one between sentences and loses nothing", () => {
    const text = Array.from({ length: 30 }, (_, i) => sentence(i)).join(" ");
    const parts = splitParagraph(text, 200);
    expect(parts.length).toBeGreaterThan(5);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(200);
      expect(p).toMatch(/\.$/);
    }
    expect(parts.join(" ")).toBe(text);
  });

  it("never cuts inside a sentence that is longer than the limit", () => {
    const text = `${"word ".repeat(200).trim()}. Next one.`;
    expect(splitParagraph(text, 100)).toEqual([
      `${"word ".repeat(200).trim()}.`,
      "Next one.",
    ]);
  });
});

describe("endpoint arrays", () => {
  const page = `
const endpoints: Endpoint[] = [
  {
    id: "get-thing",
    method: "GET",
    path: "/thing/{id}",
    title: "Get a thing",
    description: \`Returns one thing, up to \${MAX} of them.\`,
    pathParams: [{ name: "id", type: "string", required: true, description: "The id." }],
    queryParams: [{ name: "limit", type: "number", description: "Page size.", default: "100" }],
    notes: [
      "A plain note.",
      { tone: "warning", body: <>A <b>JSX</b> note.</> },
    ],
    errors: [{ code: 404, description: "No such thing" }],
    responseExample: \`{ "ok": true }\`,
  },
];
export default function P() { return null; }`;

  it("emits notes, errors, query parameters and path parameters", () => {
    const [e] = extract(page).endpoints as unknown as {
      notes: string[];
      errors: unknown[];
      pathParams: unknown[];
      queryParams: unknown[];
      description: string;
    }[];
    expect(e.notes).toEqual(["A plain note.", "A JSX note."]);
    expect(e.errors).toEqual([{ code: 404, description: "No such thing" }]);
    expect(e.pathParams).toEqual([
      {
        name: "id",
        type: "string",
        required: true,
        default: undefined,
        description: "The id.",
      },
    ]);
    expect(e.queryParams[0]).toMatchObject({
      name: "limit",
      default: "100",
      required: false,
    });
    expect(e.description).toContain("<value>");
  });
});

describe("DocsTable extraction", () => {
  const ctxFor = () => ({
    ...fileScope(source, () => undefined),
    route: "/docs/x",
  });
  const source = `
const ROWS = [{ a: "1", b: "one, two" }, { a: "2", b: "three" }];
export default function P() {
  return (
    <>
      <DocsTable caption="Literal" columns={[{ key: "a", header: "A" }, { key: "b", header: "B" }]}
        data={[{ a: "x", b: <>don't <b>stop</b></> }]} />
      <DocsTable caption="Constant" columns={[{ key: "a", header: "A" }, { key: "b", header: "B" }]} data={ROWS} />
      <DocsTable caption="Built" columns={[{ key: "a", header: "A" }]} data={LIST.map((a) => ({ a }))} />
      <DocsTable columns={[{ key: "a", header: "A" }]} data={LIST.map((a) => ({ a }))} />
    </>
  );
}`;

  it("reads literal tables and tables over a constant, and sets the rest aside", () => {
    const { literal, generated } = extractDocsTables(source, ctxFor());
    expect(literal).toEqual([
      { caption: "Literal", headers: ["A", "B"], rows: [["x", "don't stop"]] },
      {
        caption: "Constant",
        headers: ["A", "B"],
        rows: [
          ["1", "one, two"],
          ["2", "three"],
        ],
      },
    ]);
    expect(generated.map((g: { caption?: string }) => g.caption)).toEqual([
      "Built",
      undefined,
    ]);
  });

  it("fails the guard for a generated table that is neither in the snapshot nor allowlisted", () => {
    const { generated } = extractDocsTables(source, ctxFor());
    const problems = checkTables("/docs/x", { generated }, []);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('"Built"');
    expect(problems[1]).toContain('"table 2"');
  });

  it("passes the guard once the snapshot has the table, or the table is allowlisted", () => {
    const { generated } = extractDocsTables(source, ctxFor());
    const snapshot = [{ route: "/docs/x", headers: ["A"], rows: [["q"]] }];
    expect(checkTables("/docs/x", { generated }, snapshot)).toEqual([]);
    expect(
      checkTables(
        "/docs/x",
        { generated },
        [],
        new Set(["/docs/x|Built", "/docs/x|table 2"]),
      ),
    ).toEqual([]);
  });

  it("has every table of the real pages either read from source or in the snapshot", () => {
    const tableProblems = compiled.problems.filter((p: string) =>
      p.includes("<DocsTable>"),
    );
    expect(tableProblems).toEqual([]);
  });
});

describe("the settings reader", () => {
  it("agrees with the registry it reads", () => {
    const { settings } = readSettings(ROOT);
    expect(settings.map((s: { key: string }) => s.key).sort()).toEqual(
      Object.keys(SETTINGS_REGISTRY).sort(),
    );
    let withDefault = 0;
    for (const s of settings) {
      const real = (
        SETTINGS_REGISTRY as Record<string, Record<string, unknown>>
      )[s.key];
      for (const field of [
        "tier",
        "type",
        "group",
        "label",
        "help",
        "min",
        "max",
      ]) {
        expect(s[field], `${s.key}.${field}`).toEqual(real[field]);
      }
      if (!s.computed) {
        withDefault++;
        expect(s.default, `${s.key}.default`).toEqual(real.default);
      }
    }
    expect(withDefault).toBeGreaterThan(
      Object.keys(SETTINGS_REGISTRY).length * 0.9,
    );
  });
});
