import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { VALID_TABS } from "@/components/admin/nav";
import { OWN_PANEL_SKELETONS } from "@/components/admin/panel-skeletons";
import {
  HEALTH_CHECK_KEYS,
  HEALTH_ROW_COUNT,
} from "@/components/admin/features/health-overview-utils";

/**
 * Pins the loading-state invariants that keep drifting back.
 *
 * A skeleton is a picture of what actually arrives. Every one of these was a
 * live mismatch: a hand-rolled copy of a shape a shared component already
 * provides, a placeholder for a component that had since changed, or two
 * copies of the same skeleton that had already disagreed. None of them is
 * visible in a type check or a unit test of behaviour, which is exactly why
 * they kept coming back.
 *
 * Source-text assertions, same reasoning as
 * tests/components/shared/mobile-layout-invariants.test.ts: vitest.config.ts
 * runs `node`, there is no DOM and no layout engine to measure against. What
 * is worth pinning is which component a skeleton derives from, and that is
 * visible in the source.
 */

const ROOT = path.resolve(__dirname, "../../..");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

/** Source with comments stripped, so a regression cannot pass on the strength
 *  of the comment that documents the bug it reintroduced. */
function code(rel: string): string {
  return read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Every .tsx under a directory, repo-relative with forward slashes. */
function walkTsx(rel: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, rel))) {
    const next = `${rel}/${entry}`;
    if (fs.statSync(path.join(ROOT, next)).isDirectory())
      out.push(...walkTsx(next));
    else if (entry.endsWith(".tsx")) out.push(next);
  }
  return out;
}

/** Pages whose loading state includes the stat cards. */
const STAT_CARD_SKELETONS = [
  "components/repos/repos-skeleton.tsx",
  "components/admin/shared/skeleton.tsx",
];

describe("stat-card placeholders come from the cards themselves", () => {
  it.each(STAT_CARD_SKELETONS)("%s imports a StatStrip skeleton", (rel) => {
    expect(code(rel)).toMatch(/StatStripSkeleton/);
  });

  it("StatStripSkeleton lives beside StatStrip", () => {
    const src = code("components/shared/stat-strip.tsx");
    expect(src).toContain("export function StatStrip(");
    expect(src).toContain("export function StatStripSkeleton");
  });
});

describe("the scan-result body has one skeleton, not two", () => {
  // shared-scan-skeleton.tsx and history-detail-skeleton.tsx held byte-
  // identical copies of the verdict panel, the host-panel block and the
  // findings list, and had already disagreed about how many finding rows to
  // draw (4 against 5). Both compose the shared one now.
  const SHARED = "components/scanner/scan-detail-skeleton.tsx";

  it.each([
    "components/scanner/shared-scan-skeleton.tsx",
    "components/history/history-detail-skeleton.tsx",
  ])("%s composes ScanDetailBlocks", (rel) => {
    const src = code(rel);
    expect(src).toContain("scan-detail-skeleton");
    expect(src).toMatch(/<ScanDetailBlocks\b/);
  });

  it("neither keeps its own copy of the verdict panel", () => {
    // The tab strip placeholder is the body's signature.
    const GRID = "data-skeleton-tabs";
    expect(code(SHARED)).toContain(GRID);
    expect(code("components/scanner/shared-scan-skeleton.tsx")).not.toContain(
      GRID,
    );
    expect(
      code("components/history/history-detail-skeleton.tsx"),
    ).not.toContain(GRID);
  });

  it("names its sections as the loaded renderer does, in its order", () => {
    // The renderer re-exports this as ScanResultSkeleton, so the result page
    // and the surfaces that wrap it draw one placeholder.
    const sections = [
      ...code(SHARED).matchAll(/data-skeleton-section="([a-z-]+)"/g),
    ].map((m) => m[1]);
    expect(sections).toEqual(["verdict", "findings"]);
    expect(code("components/scanner/scan-result-detail.tsx")).toContain(
      "ScanDetailSkeleton as ScanResultSkeleton",
    );
  });
});

describe("the admin skeleton derives its nav from the real nav table", () => {
  // It used to hardcode four groups of [6, 4, 2, 4]. ADMIN_NAV_GROUPS has had
  // seven groups and 21 items for a while, so the sidebar grew by three whole
  // groups the moment the operator's role resolved.
  it("reads ADMIN_NAV_GROUPS rather than a hand-typed list", () => {
    const src = code("components/admin/admin-skeleton.tsx");
    expect(src).toContain("ADMIN_NAV_GROUPS");
    expect(src).not.toMatch(/\[6,\s*4,\s*2,\s*4\]/);
  });

  // The panel body used to be HealthCardSkeleton unconditionally. /admin picks
  // its section from ?tab=, so every deep link but Overview drew a status list
  // and then replaced it with a different section: /admin?tab=users showed
  // health rows, then a stat strip over a user table.
  it("draws the section the URL asked for rather than always Overview", () => {
    const src = code("components/admin/admin-skeleton.tsx");
    expect(src).toMatch(/AdminDataSkeleton\(\{\s*tab/);
    expect(src).toContain("<AdminPanelSkeleton tab={tab} />");
    expect(code("app/admin/page.tsx")).toContain(
      "<AdminDataSkeleton tab={activeTab} />",
    );
  });
});

/**
 * The admin panel's per-section placeholders, checked against the sections.
 *
 * These are the numbers that go stale, so none of them is typed twice. The
 * shape table (components/admin/shared/panel-skeleton.tsx) is the one place
 * that describes a tab, and each assertion below reads the real panel's source
 * and asks whether the table still matches it.
 */
describe("every admin section reserves the shape it arrives in", () => {
  const SHAPES_SRC = code("components/admin/shared/panel-skeleton.tsx");
  const PAGE = code("app/admin/page.tsx");

  /** `key: { ... }` entries of ADMIN_PANEL_SHAPES, sliced at matching braces. */
  function shapeEntries(): Map<string, string> {
    const start = SHAPES_SRC.indexOf("ADMIN_PANEL_SHAPES");
    const body = SHAPES_SRC.slice(SHAPES_SRC.indexOf("{", start));
    const out = new Map<string, string>();
    const re = /(?:^|\n)\s{2}"?([a-z-]+)"?:\s*\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      let depth = 0;
      let i = m.index + m[0].length - 1;
      for (; i < body.length; i++) {
        if (body[i] === "{") depth++;
        else if (body[i] === "}" && --depth === 0) break;
      }
      out.set(m[1], body.slice(m.index, i + 1));
    }
    return out;
  }

  /**
   * Which source file each tab's panel actually lives in, read off the
   * dynamic() calls in app/admin/page.tsx rather than listed here. A tab whose
   * panel moves takes its assertions with it.
   */
  function panelFiles(): Map<string, string> {
    const out = new Map<string, string>();
    const add = (tab: string, spec: string) => {
      let rel = spec.replace(/^@\//, "");
      if (!fs.existsSync(path.join(ROOT, `${rel}.tsx`))) {
        const barrel = path.join(ROOT, rel, "index.ts");
        if (!fs.existsSync(barrel)) return;
        const first = /export \* from "\.\/([\w-]+)"/.exec(
          fs.readFileSync(barrel, "utf8"),
        );
        if (!first) return;
        rel = `${rel}/${first[1]}`;
      }
      out.set(tab, `${rel}.tsx`);
    };
    for (const m of PAGE.matchAll(
      /panel\("([^"]+)",\s*\(\)\s*=>\s*import\("([^"]+)"/g,
    )) {
      add(m[1], m[2]);
    }
    // The six panels that take props keep their own dynamic() call. The
    // import specifier is the last one before the fallback names its tab.
    for (const m of PAGE.matchAll(/AdminPanelSkeleton tab="([^"]+)"/g)) {
      const spec = [
        ...PAGE.slice(0, m.index).matchAll(
          /import\("(@\/components\/admin[^"]+)"\)/g,
        ),
      ].pop();
      if (spec) add(m[1], spec[1]);
    }
    // A prop-taking panel with its own loading picture names that picture
    // instead of the tab (`<NotificationsSkeleton />` for notifications).
    for (const m of PAGE.matchAll(/loading: \(\) => <(\w+)Skeleton \/>/g)) {
      const tab = m[1].toLowerCase();
      if (!(VALID_TABS as readonly string[]).includes(tab)) continue;
      const spec = [
        ...PAGE.slice(0, m.index).matchAll(
          /import\("(@\/components\/admin[^"]+)"\)/g,
        ),
      ].pop();
      if (spec) add(tab, spec[1]);
    }
    return out;
  }

  const SHAPES = shapeEntries();
  const FILES = panelFiles();

  it("has a shape for every routable destination", () => {
    // Record<AdminTabKey, PanelShape> already makes a missing key a type
    // error. This catches the other half: a key here that VALID_TABS dropped.
    // The four destinations with their own picture are not in the table.
    expect(
      [...SHAPES.keys(), ...Object.keys(OWN_PANEL_SKELETONS)].sort(),
    ).toEqual([...VALID_TABS].sort());
  });

  it("found the panel file behind every tab", () => {
    // If this shrinks, the two assertions below stopped checking anything.
    expect(FILES.size).toBe(VALID_TABS.length);
  });

  /** Cells in each strip the panel renders, in order: every
   *  `<StatStrip items={[...]} />`, or every `items: [...]` group a panel
   *  hands to `<StatStrips>`. */
  function realStripCells(src: string): number[] {
    const out: number[] = [];
    const starts = /<StatStrip\b|\bitems: \[/g;
    for (const m of src.matchAll(starts)) {
      const from = m[0].startsWith("<")
        ? src.indexOf("items={[", m.index)
        : m.index;
      if (from === -1) continue;
      let depth = 0;
      let i =
        from +
        (src[from] === "i" && src[from + 5] === "="
          ? "items={".length
          : "items: ".length);
      for (; i < src.length; i++) {
        if (src[i] === "[") depth++;
        else if (src[i] === "]" && --depth === 0) break;
      }
      // \blabel: rather than a line-anchored match: the first cell of several
      // strips is written inline as `{ label: "Total", value: ... }`.
      out.push((src.slice(from, i).match(/\blabel:/g) ?? []).length);
    }
    return out;
  }

  /** Cells the shape reserves, in order. */
  function shapedStripCells(shape: string): number[] {
    const m = /stats:\s*(\[[^\]]*\]|\d+)/.exec(shape);
    const cells = !m
      ? []
      : m[1].startsWith("[")
        ? m[1]
            .slice(1, -1)
            .split(",")
            .map((n) => Number(n.trim()))
        : [Number(m[1])];
    // Scanner Queue is the one panel whose strip sits inside the card body
    // rather than above it, so it is a body kind rather than a `stats` count.
    // QueueBodySkeleton draws four cells; the panel renders four.
    if (/body:\s*"queue"/.test(shape)) cells.push(4);
    return cells;
  }

  const SHAPED = [...FILES.keys()].filter((tab) => SHAPES.has(tab));

  it.each(SHAPED)("%s reserves the stat strip the panel renders", (tab) => {
    const src = [FILES.get(tab)!, ...(CHILD_PANEL_FILES[tab] ?? [])]
      .map(code)
      .join("\n");
    expect(shapedStripCells(SHAPES.get(tab)!)).toEqual(realStripCells(src));
  });

  // A card drawn by a child component carries its header in that component's
  // file, so counting the panel's own file alone reads one short. Engine
  // Feedback's fourth card was missed exactly that way.
  const CHILD_PANEL_FILES: Record<string, string[]> = {
    "engine-feedback": ["components/admin/features/promoted-rules-panel.tsx"],
    "check-research": [
      "components/admin/features/check-research/status-section.tsx",
      "components/admin/features/check-research/check-sections.tsx",
      "components/admin/features/check-research/advisories-section.tsx",
      "components/admin/features/check-research/runs-section.tsx",
    ],
  };

  // A panel whose second card the placeholder never heard of grows by roughly
  // 130px of header the moment its chunk lands. Five panels stack two cards
  // and Engine Feedback stacks four; the old one-shape-fits-all fallback drew
  // one for all of them.
  it.each(SHAPED)("%s reserves one card per panel header", (tab) => {
    const src = [FILES.get(tab)!, ...(CHILD_PANEL_FILES[tab] ?? [])]
      .map(code)
      .join("\n");
    const real = (src.match(/<AdminPanelHeader\b/g) ?? []).length;
    const shape = SHAPES.get(tab)!;
    // A card with no header of its own (Audit's entries, both Referrals
    // cards) reserves none.
    const cards = [...shape.matchAll(/\{\s*section:[^}]*\}/g)];
    const reserved = cards.filter((c) => !/header:\s*"none"/.test(c[0])).length;
    expect(reserved).toBe(real);
  });

  it("engine-feedback's last card reserves the rows Promoted rules draws", () => {
    const panel = code("components/admin/features/promoted-rules-panel.tsx");
    const rows = /<DataTableSkeleton rows=\{(\d+)\}/.exec(panel)?.[1];
    const cards = [
      ...SHAPES.get("engine-feedback")!.matchAll(/rows:\s*(\d+)/g),
    ].map((m) => m[1]);
    expect(rows).toBeDefined();
    expect(cards.at(-1)).toBe(rows);
  });
});

describe("the health list reserves the rows buildHealthRows emits", () => {
  // The skeleton's own comment said eight while HealthOverview passed six, so
  // the route drew eight rows, the card redrew six, and the list arrived at
  // eight. The count is computed from the builder now.
  it("HEALTH_ROW_COUNT comes from the builder, not a literal", () => {
    const src = code("components/admin/features/health-overview-utils.ts");
    expect(src).toMatch(/HEALTH_ROW_COUNT\s*=\s*buildHealthRows\(/);
    expect(HEALTH_ROW_COUNT).toBeGreaterThan(1);
  });

  it("covers every metric guard the builder reads", () => {
    // The probe object is what makes the count right. If a check is added to
    // buildHealthRows and not to HEALTH_CHECK_KEYS, the count silently stops
    // reserving a row for it.
    const src = code("components/admin/features/health-overview-utils.ts");
    const guards = new Set(
      [...src.matchAll(/metrics\.(\w+)\s*!==\s*undefined/g)].map((m) => m[1]),
    );
    expect([...guards].sort()).toEqual([...HEALTH_CHECK_KEYS].sort());
  });

  it("neither caller of the list types its own row count", () => {
    expect(code("components/admin/features/health-overview.tsx")).not.toMatch(
      /HealthListSkeleton rows=/,
    );
    expect(code("components/admin/shared/skeleton.tsx")).toContain(
      "rows = HEALTH_ROW_COUNT",
    );
  });
});

describe("admin placeholders draw what the panel draws", () => {
  const ADMIN_FILES = walkTsx("components/admin");

  it("no table placeholder sits in a padded, bordered box", () => {
    // Eleven panels wrapped DataTableSkeleton in their own `p-4 sm:p-5` div
    // while the table that arrives is flush inside a CardContent at p-0, and
    // the skeleton drew a border the card already had. The option to do it is
    // gone, so this pins that it stays gone.
    const src = code("components/admin/shared/skeleton.tsx");
    expect(src).not.toMatch(/bordered/);
    for (const file of ADMIN_FILES) {
      expect(
        code(file),
        `${file} re-adds a bordered table placeholder`,
      ).not.toMatch(/<DataTableSkeleton[^/]*bordered/);
    }
  });

  it("the panel header placeholder stacks the way the real header does", () => {
    // AdminPanelHeader is `flex flex-col gap-3 sm:flex-row`. Side by side at
    // every width, the placeholder was one row where the real header is two on
    // a phone.
    const src = code("components/admin/shared/skeleton-parts.tsx");
    const start = src.indexOf("export function PanelHeaderBones");
    const header = src.slice(start, src.indexOf("export function", start + 1));
    expect(header).toContain("sm:flex-row");
    expect(code("components/admin/shared/skeleton.tsx")).toContain(
      "<PanelHeaderBones",
    );
  });

  it("nothing in the admin panel pulses through a reduced-motion setting", () => {
    // Every placeholder goes through SkeletonBlock in
    // components/shared/skeleton, which pulses only under motion-safe. A
    // hand-rolled one does not, and the email preview's 600px block was
    // exactly that.
    const offenders = ADMIN_FILES.filter((file) =>
      [...code(file).matchAll(/animate-pulse/g)].some((m) => {
        const line = code(file).slice(
          code(file).lastIndexOf("\n", m.index) + 1,
          code(file).indexOf("\n", m.index),
        );
        // A live status dot is not a placeholder; a placeholder is.
        return (
          /Skeleton|skeleton|placeholder/.test(line) ||
          (/rounded|bg-muted/.test(line) && !line.includes("motion-reduce"))
        );
      }),
    );
    expect(offenders).toEqual([]);
  });

  it("every panel that draws a body placeholder names its live region", () => {
    // A screen reader was told nothing at all between clicking a section and
    // its content arriving.
    const BODY_SHAPES =
      /<(DataTable|RowList|LogList|HealthList|SettingsFields|FactPanel|QueueBody)Skeleton/;
    const unnamed = ADMIN_FILES.filter((file) => {
      if (file.includes("shared/") || file.includes("admin-skeleton"))
        return false;
      const src = code(file);
      if (!BODY_SHAPES.test(src)) return false;
      return !/SkeletonRegion|AdminPanelSkeleton/.test(src);
    });
    expect(unnamed).toEqual([]);
  });
});

describe("there is one Skeleton primitive", () => {
  // components/admin/shared/skeleton.tsx declared a second one whose default
  // radius was `rounded` against the app-wide `rounded-md`, so every admin
  // placeholder sat a rung below every other placeholder in the product.
  it("the admin barrel draws from the shared primitives and defines no block of its own", () => {
    const src = code("components/admin/shared/skeleton.tsx");
    expect(src).toContain('from "@/components/shared/skeleton"');
    expect(src).not.toContain('from "@/components/ui/skeleton"');
    expect(src).not.toMatch(/export function Skeleton\s*\(/);
  });
});

describe("the pricing skeleton renders the page's own static sections", () => {
  // Hand-drawn versions of the comparison table, the FAQ and the closing CTA
  // left the placeholder roughly 2,000px shorter than the page, so the footer
  // painted mid-viewport and the whole document jumped on hydration. Those
  // three sections take no data, so the skeleton renders the real ones.
  it("uses the page's own sections, the hero and plan cards included", () => {
    const src = code("components/pricing/pricing-skeleton.tsx");
    expect(src).toContain("<PricingHero");
    expect(src).toContain("<PricingCards");
    expect(src).toContain("<PricingFeatures />");
    expect(src).toContain("<PricingFaq");
    expect(src).toContain("<PricingCta");
  });

  it("uses PublicPageShell rather than a copy of LandingNav", () => {
    const src = code("components/pricing/pricing-skeleton.tsx");
    expect(src).toContain("PublicPageShell");
    expect(src).not.toContain("--vr-banner-h");
  });
});

describe("route skeletons carry the skip link's target", () => {
  // The root layout's skip link points at #main-content. A loading.tsx renders
  // INSTEAD of the page, so without the id on the skeleton's own <main> the
  // link had nothing to jump to for the whole load.
  //
  // Written out by hand is no longer the only way to satisfy that: AppPageShell
  // owns the <main> for every signed-in page and sets both the id and the
  // tabIndex on it, so a skeleton that goes through the shell inherits the
  // target rather than declaring a second one. Insisting on the literal here
  // would push these files back into hand-copying the chrome, which is the
  // drift tests/components/skeleton-drift.test.ts exists to stop.
  const ROUTE_SKELETONS = [
    "components/admin/admin-skeleton.tsx",
    "components/dashboard/dashboard-skeleton.tsx",
    "components/history/history-skeleton.tsx",
    "components/shares/shares-skeleton.tsx",
    "components/assets/assets-skeleton.tsx",
    "components/profile/profile-skeleton.tsx",
    "components/repos/repos-skeleton.tsx",
  ];

  it.each(ROUTE_SKELETONS)("%s sets id=main-content and tabIndex", (rel) => {
    const src = code(rel);
    if (src.includes("AppPageShell")) {
      expect(src).toContain("<AppPageShell");
      return;
    }
    expect(src).toContain('id="main-content"');
    expect(src).toContain("tabIndex={-1}");
  });

  // ...and the shell they now delegate to has to keep holding it, which is the
  // half of the invariant that would otherwise be assumed rather than checked.
  it("AppPageShell is where that target now lives", () => {
    const src = code("components/shared/app-page-shell.tsx");
    expect(src).toContain('id="main-content"');
    expect(src).toContain("tabIndex={-1}");
  });
});

describe("a skeleton does not pulse through a reduced-motion setting", () => {
  // A pulsing block is repeated motion (WCAG 2.3.3), and a skeleton fills the
  // screen with them. Under prefers-reduced-motion every block is a static tint.
  // The one block that animates is the primitive, so this pins its class, and
  // then pins that nothing hand-rolls a pulse without the same condition.
  it("the primitive pulses only under motion-safe", () => {
    expect(code("components/shared/skeleton/index.tsx")).toContain(
      "motion-safe:animate-pulse",
    );
  });

  // Not a placeholder: the live dot beside a signed-in admin's name.
  const NOT_A_PLACEHOLDER = new Set(["components/admin/staff/staff-list.tsx"]);

  it("no pulse is spelled without motion-safe: or reset by motion-reduce", () => {
    const offenders = [...walkTsx("app"), ...walkTsx("components")].filter(
      (file) =>
        !NOT_A_PLACEHOLDER.has(file) &&
        code(file)
          .split("\n")
          .some(
            (line) =>
              /animate-pulse/.test(line) &&
              !/motion-safe:animate-pulse/.test(line) &&
              !line.includes("motion-reduce:animate-none"),
          ),
    );
    expect(offenders).toEqual([]);
  });
});

/** Each `<Name ...>` opening tag in a source, to its closing `>`. */
function openingTags(src: string, name: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(new RegExp(`<${name}\\b`, "g"))) {
    let depth = 0;
    let i = m.index + 1;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '"' || c === "'" || c === "`") i = src.indexOf(c, i + 1);
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push(src.slice(m.index, i + 1));
  }
  return out;
}

/** The class tokens of a tag's string literals, variant prefixes removed. */
function tagClasses(tag: string): string[] {
  return [...tag.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g)]
    .flatMap((m) => (m[1] ?? m[2] ?? m[3]).split(/\s+/))
    .map((t) => t.replace(/^.*:/, "").replace(/^!/, ""));
}

/**
 * A tag whose width or height prop sits beside a class that sizes the same
 * axis. The prop is written inline, and an inline style beats every class, so
 * the class (usually the responsive one) never applies. max-w and min-w are
 * not overridden by an inline width and stay allowed.
 */
function sizeClash(tag: string): string | null {
  const classes = tagClasses(tag);
  if (/\swidth=/.test(tag) && classes.some((t) => /^(w|size)-/.test(t)))
    return "width";
  if (/\sheight=/.test(tag) && classes.some((t) => /^(h|size)-/.test(t)))
    return "height";
  return null;
}

describe("a SkeletonBlock is sized by its prop or its class, not both", () => {
  // Patched by hand three times in one wave: height={36} beside max-sm:h-11
  // stayed 36px on a phone, and width={176} beside w-full stayed 176px.
  it("reads the clash it is looking for", () => {
    expect(
      sizeClash('<SkeletonBlock height={32} className="h-11 w-24 sm:h-8" />'),
    ).toBe("height");
    expect(
      sizeClash(
        '<SkeletonBlock width={36} className="size-9 sm:w-[6.5rem]" />',
      ),
    ).toBe("width");
    expect(
      sizeClash('<SkeletonBlock width={210} className="h-7 sm:h-8" />'),
    ).toBeNull();
    expect(
      sizeClash(
        '<SkeletonBlock width={240} height={20} className="max-w-full" />',
      ),
    ).toBeNull();
  });

  it("no block in app/ or components/ has both", () => {
    const offenders = [...walkTsx("app"), ...walkTsx("components")].flatMap(
      (file) =>
        openingTags(code(file), "SkeletonBlock")
          .filter((tag) => sizeClash(tag) !== null)
          .map((tag) => `${file}: ${tag.replace(/\s+/g, " ")}`),
    );
    expect(offenders).toEqual([]);
  });
});

describe("a SkeletonRegion carries no layout for its children", () => {
  // The region wraps its children in an inner aria-hidden div, so a gap or a
  // flex on the region lays out that one div and never reaches them. The team
  // detail picture stacked its header and grid with no gap that way, 16px
  // short of the loaded page.
  const CHILD_LAYOUT =
    /^(flex|inline-flex|grid|inline-grid|flex-(row|col)(-reverse)?|(grid-cols|grid-rows|items|justify|divide|divide-[xy])-.+|(gap|gap-[xy]|space-[xy])-.+)$/;

  it("no region in app/ or components/ is given one", () => {
    const offenders = [...walkTsx("app"), ...walkTsx("components")].flatMap(
      (file) =>
        openingTags(code(file), "SkeletonRegion")
          .filter((tag) => tagClasses(tag).some((t) => CHILD_LAYOUT.test(t)))
          .map((tag) => `${file}: ${tag.replace(/\s+/g, " ")}`),
    );
    expect(offenders).toEqual([]);
  });
});

describe("the old shape library stays gone", () => {
  // SkeletonRows and SkeletonLines drew placeholders from guesses; every
  // surface, the admin console included, is built from
  // components/shared/skeleton, which sizes a block from the line height of the
  // thing it stands in for.
  it("nothing imports skeleton-shapes", () => {
    const offenders = [...walkTsx("app"), ...walkTsx("components")].filter(
      (file) => code(file).includes("shared/skeleton-shapes"),
    );
    expect(offenders).toEqual([]);
  });

  // The shadcn block lost its last caller in the same rebuild. A new import
  // brings back a second primitive whose blocks are not sized from a line.
  it("nothing imports or restores components/ui/skeleton", () => {
    expect(fs.existsSync(path.join(ROOT, "components/ui/skeleton.tsx"))).toBe(
      false,
    );
    const offenders = [...walkTsx("app"), ...walkTsx("components")].filter(
      (file) => code(file).includes("components/ui/skeleton"),
    );
    expect(offenders).toEqual([]);
  });
});
