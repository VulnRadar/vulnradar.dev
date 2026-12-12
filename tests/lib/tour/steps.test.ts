/**
 * The page tours, held to their own contract.
 *
 * A tour points at real elements by `data-tour` attribute, and the failure
 * mode of that is silent: the attribute is deleted or renamed in a refactor,
 * `querySelector` returns null, and the step is quietly skipped on a page that
 * is supposed to have it. No test that renders a component notices, because
 * the component that broke and the file that cares are different files.
 *
 * So these read the source tree, the same way
 * tests/components/ui/modal-grammar.test.ts does and for the same reason:
 * what is checked is an agreement between two files, not the behaviour of
 * either one.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { TOUR_ANCHORS, type TourAnchor } from "@/lib/tour/anchors";
import { MAX_TOUR_STEPS, TOURS } from "@/lib/tour/steps";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { TOUR_IDS, TOUR_ROUTES } from "@/lib/tour/tour-routes";
import type { TourId } from "@/lib/tour/tour-routes";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function sourceFiles(): { path: string; source: string }[] {
  const out: { path: string; source: string }[] = [];
  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".next") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith(".tsx") && !entry.name.endsWith(".ts")) {
        continue;
      }
      out.push({
        path: relative(ROOT, full).split(sep).join("/"),
        source: readFileSync(full, "utf8"),
      });
    }
  }
  for (const dir of ["components", "app"]) walk(join(ROOT, dir));
  return out;
}

const FILES = sourceFiles();

/**
 * Whether a source text places this anchor on an element. Three spellings
 * count: `tourAnchor("x")`, the hand-written `data-tour="x"`, and, for a table
 * that reaches `tourAnchor()` as a variable (the header nav), the anchor name
 * as a bare string in a file that imports the anchors module.
 */
function places(source: string, anchor: TourAnchor): boolean {
  if (source.includes(`data-tour="${TOUR_ANCHORS[anchor]}"`)) return true;
  if (new RegExp(`tourAnchor\\(\\s*["']${anchor}["']\\s*\\)`).test(source)) {
    return true;
  }
  return (
    source.includes("@/lib/tour/anchors") &&
    new RegExp(`["']${anchor}["']`).test(source)
  );
}

/**
 * The files that render each tour's page: the route's own page component and
 * the components it mounts that carry the anchors. A step whose anchor is not
 * in one of these is pointing at something that page does not render, even if
 * another page somewhere does.
 */
const RENDERED_BY: Record<TourId, string[]> = {
  dashboard: [
    "app/dashboard/page.tsx",
    "components/scanner/scan-form.tsx",
    "components/scanner/scan-summary.tsx",
    "components/scanner/results-list.tsx",
    "components/scanner/dashboard-results.tsx",
    "components/dashboard/watched-sites-panel.tsx",
  ],
  "scan-result": [
    "app/dashboard/page.tsx",
    "app/history/page.tsx",
    "components/scanner/scan-summary.tsx",
    "components/scanner/results-list.tsx",
    "components/scanner/issue-detail.tsx",
    "components/scanner/dashboard-results.tsx",
    "components/scanner/finding-recheck-button.tsx",
  ],
  history: [
    "app/history/page.tsx",
    "components/history/history-view-tabs.tsx",
    "components/history/history-filters.tsx",
    "components/history/history-scan-row.tsx",
    "components/history/scan-tags.tsx",
  ],
  compare: [
    "app/compare/page.tsx",
    "components/compare/compare-host-picker.tsx",
  ],
  schedules: [
    "app/profile/page.tsx",
    "components/profile/tabs/developer/schedules-section.tsx",
  ],
  webhooks: [
    "app/profile/page.tsx",
    "components/profile/tabs/developer/webhooks-section.tsx",
  ],
  "api-keys": [
    "app/profile/page.tsx",
    "components/profile/tabs/developer/api-keys-section.tsx",
  ],
  profile: ["app/profile/page.tsx"],
  teams: ["app/teams/page.tsx"],
  admin: ["app/admin/page.tsx"],
};

describe("the tour list holds together", () => {
  it("has a tour for every declared id, in the order the routes declare", () => {
    expect(TOURS.map((t) => t.id)).toEqual(TOUR_ROUTES.map((r) => r.id));
    expect([...TOUR_IDS].sort()).toEqual(TOURS.map((t) => t.id).sort());
  });

  it.each(TOURS.map((t) => [t.id, t] as const))(
    "%s has at most six steps and at least one",
    (_id, tour) => {
      expect(MAX_TOUR_STEPS).toBe(6);
      expect(tour.steps.length).toBeGreaterThanOrEqual(1);
      expect(tour.steps.length).toBeLessThanOrEqual(MAX_TOUR_STEPS);
    },
  );

  it.each(TOURS.map((t) => [t.id, t] as const))(
    "%s points at each anchor once",
    (_id, tour) => {
      const anchors = tour.steps.map((s) => s.anchor);
      expect(new Set(anchors).size).toBe(anchors.length);
    },
  );

  it("starts exactly one tour by itself, and it is the dashboard's", () => {
    expect(TOURS.filter((t) => t.autoStart).map((t) => t.id)).toEqual([
      "dashboard",
    ]);
  });

  it("keeps the admin tour for staff and no other", () => {
    expect(TOURS.filter((t) => t.staffOnly).map((t) => t.id)).toEqual([
      "admin",
    ]);
  });

  it("gives every tour a route, and keeps tour ids inside what ui_state accepts", () => {
    for (const tour of TOURS) {
      expect(tour.routes.length).toBeGreaterThan(0);
      expect(tour.id).toMatch(/^[a-z][a-z0-9-]{1,40}$/);
    }
    // Per map, the account stores at most this many.
    expect(TOURS.length).toBeLessThanOrEqual(40);
  });
});

describe("every step's anchor is on the page that renders its tour", () => {
  const cases = TOURS.flatMap((tour) =>
    tour.steps.map((step) => [tour.id, step.anchor] as const),
  );

  it.each(cases)("%s: %s", (id, anchor) => {
    const files = RENDERED_BY[id];
    expect(files.length).toBeGreaterThan(0);
    const hit = files.some((path) => places(read(path), anchor));
    expect(
      hit,
      `${anchor} is not placed in any file that renders the ${id} tour`,
    ).toBe(true);
  });

  it("names only files that exist", () => {
    const known = new Set(FILES.map((f) => f.path));
    for (const files of Object.values(RENDERED_BY)) {
      for (const file of files) expect(known.has(file), file).toBe(true);
    }
  });
});

describe("every declared anchor exists in the product", () => {
  const names = Object.keys(TOUR_ANCHORS) as TourAnchor[];

  it.each(names)("%s is placed on a real element", (anchor) => {
    // An anchor declared and never placed is a step that will always be
    // skipped, and nothing else in the suite would ever say so.
    const found = FILES.filter(
      ({ path, source }) =>
        path !== "lib/tour/anchors.ts" && places(source, anchor),
    );
    expect(found, `no element carries the ${anchor} anchor`).not.toHaveLength(
      0,
    );
  });
});

describe("every anchor has a box to spotlight", () => {
  it("never sits on a display: contents element", () => {
    // resolveAnchor skips a node whose rect is 0x0, and display: contents
    // draws no box at all, so the step would always be skipped silently.
    const tag = /<[A-Za-z][^<>]*(?:tourAnchor\(|data-tour=)[^<>]*>/g;
    const offenders = FILES.flatMap(({ path, source }) =>
      [...source.matchAll(tag)]
        .filter((m) => /(?:^|[\s"'`])contents(?:$|[\s"'`])/.test(m[0]))
        .map((m) => `${path}: ${m[0].slice(0, 80)}`),
    );
    expect(offenders).toEqual([]);
  });
});

describe("the copy", () => {
  // The words moved to lib/i18n/messages/<locale>/tour.json; the rules on them
  // did not, and they hold in every language.
  const catalog = CATALOG.en.tour as unknown as {
    step: Record<string, Record<string, { title: string; body: string }>>;
  };
  const copy = TOURS.flatMap((t) =>
    t.steps.map((s) => ({
      where: `${t.id}/${s.anchor}`,
      text: `${catalog.step[t.id][s.anchor].title} ${catalog.step[t.id][s.anchor].body}`,
    })),
  );

  it("writes no em dash, en dash or middle dot", () => {
    expect(copy.filter((c) => /[—–·]/.test(c.text))).toEqual([]);
  });

  it("never hardcodes the check count or the API key scopes", () => {
    // Numbers that are facts about the product come from the constants the
    // product reads, so they cannot go stale in the one place nobody greps.
    const source = read("lib/tour/steps.ts");
    expect(source).not.toMatch(/\b\d{3,}\+?\s*checks\b/i);
    expect(source).toContain("TOTAL_CHECKS_LABEL");
    expect(source).not.toMatch(/["'`][^"'`]*\bscan:(read|write|delete)\b/);
    expect(source).toContain("ALL_API_KEY_SCOPES");
  });

  it("states no count the copy would have to be edited to keep true", () => {
    expect(
      copy.filter((c) =>
        /\b(two|three|four|five|six|seven|eight|nine|ten)\s+(ways|views|tabs|options|sections|steps|slides|scopes|plans|tiers|families|modes|choices)\b/i.test(
          c.text,
        ),
      ),
    ).toEqual([]);
  });

  it("does not teach the removed slash commands", () => {
    expect(
      copy.filter((c) => /\/[a-z]+\b.*slash|slash command/i.test(c.text)),
    ).toEqual([]);
  });
});

describe("the runner's rules, held in its source", () => {
  const runner = read("components/shared/onboarding-tour.tsx");

  it("records dismissal on Escape and finish on the last step", () => {
    expect(runner).toMatch(/e\.key !== "Escape"[\s\S]*finish\("dismissed"\)/);
    expect(runner).toContain('finish(shownRef.current ? "done" : null)');
  });

  it("starts by itself only through the gate, never from a page visit", () => {
    expect(runner).toContain("autoStartTour(");
    expect(runner).not.toContain("onboardingCompleted === false");
  });

  it("never navigates", () => {
    expect(runner).not.toContain("router.push");
    expect(runner).not.toContain("useRouter");
  });
});
