import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import nextConfig from "../../../next.config.mjs";
import { DOCS_REDIRECTS } from "@/lib/docs/redirects";
import { MOVED_ANCHORS, resolveMovedAnchor } from "@/lib/docs/moved-anchors";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { ROUTES } from "@/lib/config/client-constants";

/**
 * A docs page that is retired keeps answering: its address is a 308 to the page
 * that took over, and its section anchors, which never reach the server, are
 * forwarded by the shell from the destination page. Both halves are held here
 * against what exists, so a rename on the destination cannot strand them.
 */

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const pageFile = (route: string) => path.join(ROOT, `app${route}/page.tsx`);

/** An id the page's source gives an element, the shapes the docs pages use. */
function hasAnchor(route: string, id: string): boolean {
  const source = read(`app${route}/page.tsx`);
  return (
    source.includes(`id="${id}"`) ||
    source.includes(`id: "${id}"`) ||
    // DocsHero's id defaults to "overview" when the page does not set one.
    (id === "overview" && /<DocsHero\b(?![^>]*\bid=)/.test(source))
  );
}

/** "/docs/teams#roles" names a page that exists and a section it has. */
function targetExists(href: string): boolean {
  const [route, hash] = href.split("#");
  if (!existsSync(pageFile(route))) return false;
  return !hash || hasAnchor(route, hash);
}

describe("the docs redirects", () => {
  it("are read by next.config.mjs and answer 308, not 301", async () => {
    const rows = (await nextConfig.redirects!()).filter((r) =>
      r.source.startsWith("/docs"),
    );
    expect(rows).toEqual(
      DOCS_REDIRECTS.map(({ source, destination, permanent }) => ({
        source,
        destination,
        permanent,
      })),
    );
    for (const row of rows) {
      // Next answers 308 for permanent: true, and 301 only when a row says so.
      expect(row.permanent, row.source).toBe(true);
      expect(row, row.source).not.toHaveProperty("statusCode");
    }
  });

  it("retire exactly the setup guide and the developer page", () => {
    expect(DOCS_REDIRECTS.map((r) => [r.source, r.destination])).toEqual([
      ["/docs/setup", "/docs/self-hosting"],
      ["/docs/developers", "/docs/contributing"],
    ]);
  });

  it.each(DOCS_REDIRECTS.map((r) => [r.source, r.destination]))(
    "%s goes to a page that exists, in the registry",
    (source, destination) => {
      expect(destination).not.toContain("#");
      expect(existsSync(pageFile(destination)), destination).toBe(true);
      expect(DOCS_PAGES.map((p) => p.href)).toContain(destination);
      // The old page is gone from disk and from the registry, and nothing
      // chains: a redirect to a redirect costs a round trip and can loop.
      expect(existsSync(pageFile(source)), source).toBe(false);
      expect(DOCS_PAGES.map((p) => p.href)).not.toContain(source);
      expect(DOCS_REDIRECTS.map((r) => r.source)).not.toContain(destination);
    },
  );

  it("leave no link constant, footer entry or layout behind", () => {
    const values: unknown[] = Object.values(ROUTES);
    for (const row of DOCS_REDIRECTS) expect(values).not.toContain(row.source);
    expect(ROUTES.DOCS_SELF_HOSTING).toBe("/docs/self-hosting");
    expect(ROUTES.DOCS_CONTRIBUTING).toBe("/docs/contributing");
    expect(read("components/scanner/footer.tsx")).toContain(
      "ROUTES.DOCS_SELF_HOSTING",
    );
    expect(read("lib/seo/seo-ui.tsx")).toContain('href="/docs/contributing"');
    for (const row of DOCS_REDIRECTS) {
      expect(existsSync(path.join(ROOT, `app${row.source}/layout.tsx`))).toBe(
        false,
      );
    }
  });
});

describe("the moved anchors", () => {
  const rows = Object.entries(MOVED_ANCHORS).flatMap(([from, hashes]) =>
    Object.entries(hashes).map(([hash, target]) => [from, hash, target]),
  );

  it("are keyed on a page that exists", () => {
    for (const from of Object.keys(MOVED_ANCHORS)) {
      expect(existsSync(pageFile(from)), from).toBe(true);
    }
  });

  it.each(rows)("%s#%s lands on %s", (_from, _hash, target) => {
    expect(targetExists(target), target).toBe(true);
  });

  it("never shadow a section the page still has", () => {
    // A row is the answer for an anchor the page no longer has. Where the
    // destination already has an id of that name, its own section wins.
    for (const [from, hash] of rows) {
      expect(
        hasAnchor(from, hash),
        `${from}#${hash} is still on the page`,
      ).toBe(false);
    }
  });

  it("do not forward in a circle", () => {
    for (const [from, hash, target] of rows) {
      const [route, next] = target.split("#");
      expect(route === from && next === hash, `${from}#${hash}`).toBe(false);
      expect(resolveMovedAnchor(route, `#${next}`), `${target} chains on`).toBe(
        undefined,
      );
    }
  });

  it("forward a hash to where its section went", () => {
    expect(resolveMovedAnchor("/docs/self-hosting", "#backups")).toBe(
      "/docs/self-hosting/upgrades#backups",
    );
    expect(resolveMovedAnchor("/docs/self-hosting", "#nothing-here")).toBe(
      undefined,
    );
    expect(resolveMovedAnchor("/docs/contributing", "#finding-types")).toBe(
      "/docs/sdk#finding-types",
    );
  });
});

describe("every anchor of the retired pages is accounted for", () => {
  // The tables of contents of /docs/setup and /docs/developers when they were
  // retired, which is every id a bookmark can name. A visitor arrives at the
  // destination of the 308 with the hash intact.
  const SETUP = [
    "overview",
    "prerequisites",
    "installation",
    "database",
    "environment",
    "config",
    "running",
    "verification",
    "health",
    "troubleshooting",
    "deployment",
    "docker",
    "migration",
    "version",
  ];
  const DEVELOPERS = [
    "overview",
    "finding-types",
    "building-sdks",
    "sdk-checklist",
    "development",
    "prerequisites",
    "node-version-policy",
    "quick-start",
    "scripts",
    "tests",
    "linting",
    "typecheck",
    "commits",
    "pull-requests",
    "structure",
    "adding-an-api-route",
    "pitfalls",
    "debugging",
    "contributing",
  ];

  function accounted(destination: string, ids: string[]): string[] {
    return ids.filter(
      (id) =>
        !hasAnchor(destination, id) &&
        !(id in (MOVED_ANCHORS[destination] ?? {})),
    );
  }

  it("setup: the destination has it or a row sends it on", () => {
    expect(accounted("/docs/self-hosting", SETUP)).toEqual([]);
  });

  it("developers: the destination has it or a row sends it on", () => {
    expect(accounted("/docs/contributing", DEVELOPERS)).toEqual([]);
  });

  it("setup: the sections that are not on the install page go to where they went", () => {
    const where = MOVED_ANCHORS["/docs/self-hosting"];
    for (const id of [
      "installation",
      "database",
      "environment",
      "config",
      "running",
      "verification",
    ]) {
      expect(where[id], id).toMatch(/^\/docs\/contributing#/);
    }
    for (const id of ["migration", "version"]) {
      expect(where[id], id).toMatch(/^\/docs\/self-hosting\/upgrades#/);
    }
    expect(where.deployment).toBe("/docs/self-hosting/production#node-host");
  });

  it("developers: the SDK sections go to /docs/sdk", () => {
    const where = MOVED_ANCHORS["/docs/contributing"];
    for (const id of ["finding-types", "building-sdks", "sdk-checklist"]) {
      expect(where[id]).toBe(`/docs/sdk#${id}`);
    }
  });

  it("lists the ids the destination's own section answers, so nobody counts them twice", () => {
    // Own section wins: these setup ids exist on the install page, so they get
    // no row. They are the ones the migration notes name.
    const where = MOVED_ANCHORS["/docs/self-hosting"];
    for (const id of [
      "overview",
      "prerequisites",
      "health",
      "troubleshooting",
      "docker",
    ]) {
      expect(hasAnchor("/docs/self-hosting", id), id).toBe(true);
      expect(where, id).not.toHaveProperty(id);
    }
  });
});
