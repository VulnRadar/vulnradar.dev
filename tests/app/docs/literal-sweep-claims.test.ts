import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { SCANNER_UA } from "@/lib/scanner/user-agent";

/**
 * Claims the docs sweep makes about the pages it touched: the session-only
 * endpoint tables are gone from six guides, the new switch is documented, the
 * contributor checklist exists, and the traffic table lists every request that
 * sends the scanner's page-fetch User-Agent.
 */

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const flat = (rel: string) => read(rel).replace(/\s+/g, " ");

/**
 * Webhooks was the sixth. Its endpoints section is gone altogether now (the
 * management sentence lives in the overview), so it is checked on its own below.
 */
const SIX_GUIDES = [
  ["teams", "endpoints"],
  ["scheduled-scans", "api"],
  ["triage", "remediation-api"],
  ["github", "endpoints"],
  ["ai", "endpoints"],
] as const;

describe("session-only endpoint tables (owner decision D6)", () => {
  describe.each(SIX_GUIDES)("/docs/%s", (guide, id) => {
    const source = read(`app/docs/${guide}/page.tsx`);

    it("lists no endpoint cards or tables", () => {
      expect(source).not.toContain("<EndpointCard");
      expect(source).not.toContain("<EndpointTable");
      expect(source).not.toContain("type Endpoint");
    });

    it("keeps its heading id and says where to manage this", () => {
      const at = source.indexOf(`id="${id}"`);
      expect(at, `${guide} keeps #${id}`).toBeGreaterThan(-1);
      const section = source.slice(at, source.indexOf("</Docs", at));
      // Schedules have public endpoints since 4.1; the others are app only.
      expect(section).toContain(
        guide === "scheduled-scans"
          ? "/docs/api#get-schedules"
          : "<InternalOnlyNote",
      );
    });
  });

  it("has no endpoints section on /docs/webhooks, and still says to manage it in the app", () => {
    const source = read("app/docs/webhooks/page.tsx");
    expect(source).not.toContain('id="endpoints"');
    expect(source).not.toContain("<EndpointCard");
    expect(flat("app/docs/webhooks/page.tsx")).toContain(
      "there is no public API for it yet",
    );
  });

  it("says the one sentence and links the internal section of the API reference", () => {
    const note = flat("app/docs/internal-only-note.tsx");
    expect(note).toContain(
      "Manage this in the app. There is no public API for it yet.",
    );
    expect(note).toContain('href="/docs/api#moved-to-internal"');
  });

  it("has the section that link lands on, and lists it in the table of contents", () => {
    const api = read("app/docs/api/page.tsx");
    expect(api).toMatch(/<DocsSection\s+id="moved-to-internal"/);
    expect(read("components/docs/toc/api.ts")).toContain(
      'id: "moved-to-internal"',
    );
  });

  it("leaves no link to an API reference anchor that wave 8 removes", () => {
    for (const rel of [
      "app/docs/config/page.tsx",
      "app/docs/webhooks/page.tsx",
    ]) {
      expect(read(rel)).not.toMatch(
        /\/docs\/api#(?:post-browser-sessions|post-webhooks-rotate-secret)/,
      );
    }
  });
});

describe("API_V3_SUNSET_ENFORCE", () => {
  const config = flat("app/docs/config/page.tsx");
  const selfHosting = flat("app/docs/self-hosting/page.tsx");

  it("is read by the middleware exactly as the docs say", () => {
    expect(read("middleware.ts")).toContain(
      'process.env.API_V3_SUNSET_ENFORCE === "true"',
    );
  });

  it("is documented as opt-in on the config and self-hosting pages", () => {
    for (const text of [config, selfHosting]) {
      expect(text).toContain("API_V3_SUNSET_ENFORCE");
      expect(text).toContain("410");
    }
    expect(config).toContain("and off unless you set it");
    expect(config).toContain("Without it nothing is ever switched off");
    expect(selfHosting).toContain("Nothing on your instance is switched off");
  });

  it("is listed under the operations flags the config page keeps", () => {
    const ops = config.slice(config.indexOf('id="operations-env"'));
    expect(ops.indexOf("API_V3_SUNSET_ENFORCE")).toBeGreaterThan(-1);
    expect(ops.indexOf("API_V3_SUNSET_ENFORCE")).toBeLessThan(
      ops.indexOf('id="contact-overrides"'),
    );
  });
});

describe("the developer checklist for a new API route", () => {
  const page = read("app/docs/contributing/page.tsx");
  const section = page.slice(
    page.indexOf('id="adding-an-api-route"'),
    page.indexOf('id="pitfalls"'),
  );

  it("sits in its own section, with an id the architecture page links to", () => {
    expect(section.length).toBeGreaterThan(500);
    expect(read("app/docs/architecture/page.tsx")).toContain(
      "/docs/contributing#adding-an-api-route",
    );
  });

  it("covers the three spaces, the registry rows and the reviewers", () => {
    for (const term of [
      "PREFIX.V4",
      "PREFIX.INTERNAL",
      "PREFIX.V3",
      "V4_ROUTES",
      "OP_NAMES",
      "INTERNAL_ANONYMOUS",
      "PERMALINKS",
      "FROZEN",
      "versioned(op, handler)",
      "CODEOWNERS",
    ]) {
      expect(section, term).toContain(term);
    }
  });

  it("names rows and files that exist", () => {
    const registry = read("lib/api/route-registry.ts");
    for (const name of [
      "V4_ROUTES",
      "PERMALINKS",
      "INTERNAL_ANONYMOUS",
      "INTERNAL_MAINTENANCE",
    ]) {
      expect(registry).toContain(`export const ${name}`);
    }
    expect(read("lib/api/v4/types.ts")).toContain("OP_NAMES");
    expect(read(".github/CODEOWNERS")).toContain("/lib/api/route-registry.ts");
  });
});

describe("/docs/troubleshooting traffic table", () => {
  const page = read("app/docs/troubleshooting/page.tsx");

  it("lists the AI verification probe with the page fetch's User-Agent", () => {
    const table = page.slice(page.indexOf('id="recognising-traffic"'));
    const row = table.slice(table.indexOf("The live probe of AI finding"));
    expect(row.slice(0, 260)).toContain("agent: SCANNER_UA,");
    // The probe sends exactly that string, so the row is true.
    expect(read("lib/ai/verify-probe.ts")).toContain(
      '"User-Agent": SCANNER_UA,',
    );
    expect(SCANNER_UA).toContain("Mozilla/5.0 (compatible; ");
  });
});

describe("the registry still points at every page", () => {
  it("has the pages this sweep edited", () => {
    const hrefs = new Set(DOCS_PAGES.map((page) => page.href));
    for (const href of [
      "/docs/architecture",
      "/docs/contributing",
      "/docs/config",
      "/docs/self-hosting",
    ]) {
      expect(hrefs.has(href), href).toBe(true);
    }
  });
});
