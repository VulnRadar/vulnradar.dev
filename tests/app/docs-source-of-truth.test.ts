import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

import { ALL_CATEGORIES } from "@/lib/scanner/types";
import { TEAM_ROLE_PERMISSIONS } from "@/lib/config/client-constants";
import { FRAMEWORKS } from "@/lib/reports/compliance-mappings";
import { CREDIT_KINDS } from "@/components/billing/credit-kinds";
import { WEBSOCKET_CHECK_IDS } from "@/lib/scanner/protocols/websocket";
import { FTP_CHECK_IDS } from "@/lib/scanner/protocols/ftp";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";
import { GENERATED_CHECKS_LABEL } from "@/lib/config/check-stats.generated";
import { buildOpenApiSpec } from "@/lib/api/openapi-spec";

/**
 * The docs pages are TSX, so nothing type-checks the sentences in them. What
 * caused this suite: /docs/rate-limits shipped a callout claiming staff
 * accounts have no daily limit, naming three roles, when seven roles resolve
 * to the staff tag and the tag resolves to the Pro Supporter plan's real caps.
 * Nobody noticed because a wrong sentence compiles exactly like a right one.
 *
 * Every case below is a number or a list that exists in code and was ALSO
 * typed out by hand somewhere under app/docs/. The fix in each case was to
 * render the constant; these assertions are what stop the literal coming
 * back. They read source text rather than rendering the page, because this
 * tier has no DOM and because "is this value read from the constant" is
 * exactly a source-level question.
 */

function source(path: string): string {
  return readFileSync(path, "utf8");
}

/**
 * The same source with comments stripped. A "this used to say X" note is how
 * these pages record why a literal was replaced, and it must not itself trip
 * an assertion looking for that literal in the rendered copy.
 */
function prose(path: string): string {
  return source(path)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const API = "app/docs/api/page.tsx";
const ARCHITECTURE = "app/docs/architecture/page.tsx";
const CONTRIBUTING = "app/docs/contributing/page.tsx";
const SDK = "app/docs/sdk/page.tsx";
const REPORTS = "app/docs/reports/page.tsx";
const TEAMS = "app/docs/teams/page.tsx";
const WEBHOOKS = "app/docs/webhooks/page.tsx";
const EXTENSION = "app/docs/extension/page.tsx";

/** Every in-scope page, for the checks that apply to all of them. */
const DOC_PAGES = [
  API,
  "app/docs/api/playground/page.tsx",
  ARCHITECTURE,
  CONTRIBUTING,
  REPORTS,
  TEAMS,
  WEBHOOKS,
  EXTENSION,
  "app/docs/ai/page.tsx",
  "app/docs/billing/page.tsx",
  "app/docs/account-security/page.tsx",
  "app/docs/scheduled-scans/page.tsx",
  "app/docs/sharing/page.tsx",
  "app/docs/triage/page.tsx",
  "app/docs/github/page.tsx",
];

describe("docs pages read their numbers from the code", () => {
  it("finds every page", () => {
    for (const page of DOC_PAGES) {
      expect(source(page).length).toBeGreaterThan(1000);
    }
  });

  /**
   * The developer page quoted `"count": 695` in its /finding-types sample and
   * "652 legacy checks" in the paragraph under it, when the real figures were
   * 797 and 754. The sample is on the SDK page now, and a hardcoded count in
   * its JSON is the exact shape of the bug.
   */
  it("never quotes a check count as a literal in the finding types sample", () => {
    expect(source(SDK)).not.toMatch(/"count":\s*\d/);
    expect(source(CONTRIBUTING)).not.toMatch(/"count":\s*\d/);
  });

  /**
   * "which 239 of the 268 settings are". Both halves had drifted (249 of 287
   * at the time this was written), and a page that can import the registry has
   * no reason to quote a snapshot of it.
   */
  it("counts settings from SETTINGS_REGISTRY, never as literals", () => {
    const src = source(CONTRIBUTING);
    expect(src).toContain("SETTINGS_REGISTRY");
    expect(prose(CONTRIBUTING)).not.toMatch(/of the \d+ settings/);
    // Sanity: the registry really does have both tiers, so the computed
    // sentence says something.
    const runtime = Object.values(SETTINGS_REGISTRY).filter(
      (entry) => entry.tier === "runtime",
    ).length;
    expect(runtime).toBeGreaterThan(0);
    expect(runtime).toBeLessThan(Object.keys(SETTINGS_REGISTRY).length);
  });

  /**
   * The architecture page said "Categories (lib/scanner/types.ts, 16 total)"
   * and listed 16, having never been updated when `reputation` and
   * `active-probes` were added, while EXACT_CHECK_CATEGORY_COUNT two
   * paragraphs above already said 18. One page, two answers.
   */
  it("renders the scanner categories from ALL_CATEGORIES", () => {
    const src = source(ARCHITECTURE);
    expect(src).toContain("ALL_CATEGORIES.map");
    expect(src).not.toMatch(/lib\/scanner\/types\.ts<\/InlineCode>, \d+\s/);
    // Every default category has to be reachable from the rendered list, so a
    // new one appears without anyone editing this page.
    expect(ALL_CATEGORIES.length).toBeGreaterThan(10);
  });

  /**
   * `"probes": ["ssh:2222"]` was a real request field once. It was collapsed
   * into the single `portScan` boolean, and the extension went on serialising
   * the old array to an API that had stopped reading it. No doc should still
   * be teaching it.
   */
  it("documents portScan, not the removed per-service probes array", () => {
    for (const page of DOC_PAGES) {
      const src = prose(page);
      if (!/"probes":\s*\[/.test(src)) continue;
      // Naming the old shape is fine, but only to say it is gone. A page that
      // shows it without that qualifier is teaching a field the API ignores.
      expect(
        src,
        `${page} shows the probes array as if it still works`,
      ).toMatch(/"probes":[\s\S]{0,400}?no longer/);
    }
  });

  /**
   * The webhooks page listed four Discord embed colours keyed to severity
   * counts. The delivery code switched to the canonical safe/caution/unsafe
   * verdict and three colours; the orange it named no longer exists anywhere.
   */
  it("quotes exactly the Discord embed colours the delivery code sends", () => {
    // Follows VERDICT_COLOR to lib/webhooks/scan-notifications.ts, where the
    // shared notification tail now lives. It used to sit in execute-scan.ts,
    // which was the only path that notified at all.
    const scanSource = source("lib/webhooks/scan-notifications.ts");
    const verdictBlock = scanSource.match(
      /VERDICT_COLOR:\s*Record<SafetyRating,\s*number>\s*=\s*\{([^}]*)\}/,
    );
    expect(verdictBlock).not.toBeNull();

    const codeColours = new Set(
      [...verdictBlock![1].matchAll(/0x[0-9a-f]{6}/g)].map((m) =>
        m[0].toLowerCase(),
      ),
    );
    expect(codeColours.size).toBe(3);

    const docColours = new Set(
      [...source(WEBHOOKS).matchAll(/0x[0-9a-f]{6}/g)].map((m) =>
        m[0].toLowerCase(),
      ),
    );
    expect([...docColours].sort()).toEqual([...codeColours].sort());
  });

  /**
   * The report formats are a closed set in the route. Both pages that name
   * them have to name the same set: an SDK author reading either one and
   * sending a format the route rejects gets a 400 for a format the docs
   * promised.
   */
  it("names exactly the report formats the route accepts", () => {
    const routeSource = source("app/api/v4/history/[id]/report/route.ts");
    const formatsBlock = routeSource.match(/const FORMATS = \[([^\]]*)\]/);
    expect(formatsBlock).not.toBeNull();
    const formats = [...formatsBlock![1].matchAll(/"([a-z]+)"/g)].map(
      (m) => m[1],
    );
    expect(formats).toContain("json");
    expect(formats).toContain("compliance");

    // The reference card's format list is the v4 document's, so it is that
    // enum which has to equal the route's.
    const documented = (
      buildOpenApiSpec("https://vulnradar.test") as unknown as {
        paths: Record<
          string,
          {
            get?: {
              parameters?: { name: string; schema?: { enum?: string[] } }[];
            };
          }
        >;
      }
    ).paths["/history/{id}/report"].get?.parameters?.find(
      (p) => p.name === "format",
    )?.schema?.enum;
    expect(documented).toEqual(formats);

    const src = source(REPORTS);
    for (const format of formats) {
      expect(src).toContain(format);
    }
  });

  /**
   * The compliance crosswalk's framework list was typed out beside a hardcoded
   * "6". FRAMEWORKS is what the generator loops over, so it is what the page
   * has to render: a seventh framework must not be able to ship with the docs
   * still claiming six.
   */
  it("renders the compliance frameworks from FRAMEWORKS", () => {
    const src = source(REPORTS);
    expect(src).toContain("FRAMEWORKS.map");
    expect(src).toContain("String(FRAMEWORKS.length)");
    // Every framework needs prose on this page, which the Record<FrameworkKey>
    // types already enforce at compile time; assert the array is non-trivial
    // so the check above is meaningful.
    expect(FRAMEWORKS.length).toBeGreaterThan(1);
  });

  /**
   * The team capability matrix was a hand-copied duplicate of
   * TEAM_ROLE_PERMISSIONS: six rows, five columns, thirty cells, every one of
   * them a chance to describe a permission model the routes do not enforce.
   */
  it("renders the team role matrix from TEAM_ROLE_PERMISSIONS", () => {
    const src = source(TEAMS);
    expect(src).toContain("TEAM_ROLE_PERMISSIONS");
    // The old hand-written row shape.
    expect(src).not.toContain("manageTeam:");
    expect(src).not.toMatch(/There are six team roles/);
    expect(Object.keys(TEAM_ROLE_PERMISSIONS).length).toBeGreaterThan(1);
  });

  /**
   * POST /teams/members rings the bell only for an account that has verified
   * the invited address, because the bell names the team, the inviter and the
   * role. The page kept saying any account holding the address got one.
   */
  it("says the invite bell needs a verified address and the email does not", () => {
    const flat = prose(TEAMS).replace(/\s+/g, " ");
    expect(flat).toContain("The email is sent either way.");
    expect(flat).toContain(
      "belongs to an account that has verified it, an in-app bell",
    );
    expect(flat).not.toContain("already belongs to an account");
  });

  /**
   * websocket.ts said 8 check IDs when WEBSOCKET_CHECK_IDS had 7.
   */
  it("counts protocol check IDs from the exported arrays", () => {
    const src = source(ARCHITECTURE);
    expect(src).toContain("WEBSOCKET_CHECK_IDS.length");
    expect(src).toContain("FTP_CHECK_IDS.length");
    expect(WEBSOCKET_CHECK_IDS.length).toBeGreaterThan(0);
    expect(FTP_CHECK_IDS.length).toBeGreaterThan(0);
  });

  /**
   * A leaked webhook signing secret is recoverable in place now. The security
   * section used to end "Lost the secret? Delete the webhook and create a new
   * one", which costs the reader their webhook id and their consumer's
   * configuration for what is a credential swap.
   */
  it("points a lost webhook secret at Rotate secret, not delete-and-recreate", () => {
    const src = source(WEBHOOKS);
    expect(src).toContain("Rotate secret");
    expect(src).not.toMatch(/Delete the\s*\n?\s*webhook and create a new one/);
  });

  /**
   * The schema left instrumentation.ts for lib/database/schema/. Two pages
   * still told contributors to add a CREATE TABLE to instrumentation.ts, where
   * there is no longer one to add it beside.
   */
  it("points contributors at lib/database/schema for DDL", () => {
    expect(source("instrumentation.ts")).not.toContain("CREATE TABLE");
    for (const page of [ARCHITECTURE, CONTRIBUTING]) {
      expect(source(page)).toContain("lib/database/schema/");
    }
  });

  /**
   * The profile page routes its tabs with query params. `/profile#api-keys`
   * silently landed on whichever tab is the default.
   */
  /**
   * README.md cannot render a constant, and it is the first thing most people
   * read. It said 855+ after five checks were added and every rendered page
   * had moved to the generated 860+.
   */
  it("advertises the generated check count in README.md", () => {
    const readme = source("README.md");
    const claimed = [
      ...readme.matchAll(
        /\b(\d{1,3}(?:,\d{3})*)\+\s+(?:deterministic\s+)?checks/g,
      ),
    ];
    expect(claimed.length).toBeGreaterThan(0);
    for (const m of claimed) {
      expect(`${m[1]}+`).toBe(GENERATED_CHECKS_LABEL);
    }
  });

  /**
   * The billing and AI pages named the credit kinds by hand ("AI tokens",
   * "Repo review"), which is how /docs/billing and the top-up pages came to use
   * different names for the same balance. CREDIT_KINDS is where the product
   * names them, so the pages render it.
   */
  it("names the credit kinds from CREDIT_KINDS", () => {
    const billing = prose("app/docs/billing/page.tsx");
    for (const kind of Object.keys(CREDIT_KINDS)) {
      expect(billing).toContain(`kind="${kind}"`);
      expect(billing).toContain(`CREDIT_KINDS.${kind}.name`);
    }
    expect(prose("app/docs/ai/page.tsx")).toContain('kind="ai"');
  });

  /**
   * A plan's numbers belong to the plan catalog and the settings behind it. The
   * repo-scanning and account guides are not the place a limit is restated.
   */
  it("types no plan number on the repo-scanning and account guides", () => {
    for (const page of [
      "app/docs/github/page.tsx",
      "app/docs/account-security/page.tsx",
    ]) {
      const src = prose(page);
      expect(src, page).not.toMatch(/\b(?:200,000|1,000,000|5,000,000)\b/);
      expect(src, page).not.toMatch(/\b(?:30|5)[- ](?:day|hour)s?\b/);
    }
    expect(prose("app/docs/github/page.tsx")).toContain(
      "CONFIG_BILLING_PRO_SUPPORTER_GITHUB_REVIEW_TOKENS_PER_WINDOW",
    );
  });

  /**
   * The API reference tells a reader what is true now. A sentence that says
   * what an endpoint used to do is the changelog's job, a path into the
   * repository is the architecture page's, and two hyphens with spaces around
   * them are a dash typed in code style. Comments are stripped first, because
   * that is where the history of a fix belongs.
   */
  describe("the API reference prose", () => {
    const FILES = [
      "app/docs/api/page.tsx",
      "app/docs/api/reference-data.tsx",
      "app/docs/api/moved-data.ts",
      "app/docs/api/finding-fields.ts",
      "app/docs/api/playground/page.tsx",
      "app/docs/api/quickstart/page.tsx",
      "app/docs/ci/page.tsx",
    ];

    it.each(FILES)("%s has no revision narration", (file) => {
      expect(prose(file)).not.toMatch(
        /\b(?:used to|no longer|previously|formerly|was removed|were removed|anymore|since \d+\.\d|until \d+\.\d|before \d+\.\d)\b/i,
      );
    });

    it.each(FILES)("%s has no typed dash or double hyphen", (file) => {
      const text = prose(file);
      expect(text).not.toMatch(/\s--\s/);
      // En and em dash, spelled as code points so this file holds neither.
      expect(text).not.toMatch(
        new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`),
      );
    });

    it.each(FILES)("%s names no repository path", (file) => {
      const text = prose(file).replace(/^\s*import[^;]*;$/gm, "");
      expect(text).not.toMatch(
        /\b(?:lib|app|components)\/[a-z0-9_./-]+\.(?:ts|tsx|mjs)\b/,
      );
    });
  });

  it("links the profile tabs the way the profile page reads them", () => {
    for (const page of DOC_PAGES) {
      expect(source(page)).not.toContain("PROFILE}#");
    }
  });
});
