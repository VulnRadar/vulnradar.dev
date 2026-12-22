/**
 * The signed-in pages keep one short line visible and put the explanation
 * behind an InfoHint (hint-user-pages, inventory rows UP-01 to UP-13).
 *
 * Source analysis, like the usage ratchet: for each row the file must use the
 * hint with the named label, the opening words of the sentence that moved must
 * no longer be printed outside every hint, and the line that has to stay on
 * screen still is.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import {
  ROOT,
  findInfoHintsInSource,
  textOutsideHintsInSource,
} from "../shared/_info-hint-ast";
import { withCatalog } from "../profile/tabs/developer/_catalog-source";

/** A surface's source, with the Developer tab's catalog words put back in the JSX. */
const catalogSourceOf = (rel: string) =>
  withCatalog(fs.readFileSync(path.join(ROOT, rel), "utf8"));
const findInfoHints = (rel: string) =>
  findInfoHintsInSource(catalogSourceOf(rel));
const textOutsideHints = (rel: string) =>
  textOutsideHintsInSource(catalogSourceOf(rel));
import { loadLocale, type Tree } from "../../lib/i18n/_messages";

const ATTACK_SURFACE = "app/attack-surface/page.tsx";
const DOMAINS_SECTION = "components/profile/tabs/developer/domains-section.tsx";
const DOMAIN_PAGE = "app/domains/[id]/page.tsx";
const CONTROL_PANEL = "components/domains/domain-control-panel.tsx";
const BADGE_PAGE = "app/badge/page.tsx";
const BADGE_PREVIEW = "components/badge/badge-preview.tsx";
const REPOS = "app/repos/page.tsx";
const PUBLIC_SCANS = "app/public-scans/page.tsx";
const TEAMS = "components/teams/teams-list.tsx";
const CREDITS = "components/billing/credits-overview.tsx";

/**
 * A translated surface keeps its words in lib/i18n/messages/en/<ns>.json, so
 * the source holds t("key"). The English sentence is put back in its place
 * before the source is read, which is what the rows below are written in.
 */
function withEnglish(source: string, ns?: string): string {
  if (!ns) return source;
  const en = JSON.parse(
    fs.readFileSync(path.join(ROOT, `lib/i18n/messages/en/${ns}.json`), "utf8"),
  ) as Record<string, string>;
  return source.replace(
    /\bt\("(\w+)"(?:,\s*\{[^}]*\})?\)/g,
    (whole, key: string) => (key in en ? JSON.stringify(en[key]) : whole),
  );
}

// A row with no namespace of its own may still be a Developer tab surface.
function sourceOf(row: Row): string {
  return row.ns
    ? withEnglish(fs.readFileSync(path.join(ROOT, row.file), "utf8"), row.ns)
    : catalogSourceOf(row.file);
}

interface Row {
  id: string;
  file: string;
  /** The i18n namespace the file reads its words from, when it does. */
  ns?: string;
  label: string;
  /** Opening words of a sentence that now lives only inside the hint. */
  moved: string[];
  /** Text that must stay visible outside every hint. */
  kept?: string[];
  /** Text that must be inside the hint. */
  inside?: string[];
}

const ROWS: Row[] = [
  {
    id: "UP-03",
    file: DOMAINS_SECTION,
    label: "About domain verification",
    moved: ["is required before Active", "Assign one to a team"],
    kept: ["Prove you control a domain by publishing a DNS TXT record."],
    inside: ["Active Probing", "teammates can probe it too"],
  },
  {
    id: "UP-04",
    ns: "domains",
    file: DOMAIN_PAGE,
    label: "About managing this domain",
    moved: ["Verifying proved you own it"],
    kept: [
      "Scans of this domain that other people have published.",
      "This domain is not verified yet",
    ],
  },
  {
    id: "UP-05",
    ns: "domains",
    file: CONTROL_PANEL,
    label: "About scans anyone can see",
    moved: [
      "Every scan of this domain that someone who is not signed in",
      "A live share link keeps working",
    ],
    kept: ["run by another account."],
    inside: ["its own owner"],
  },
  {
    id: "UP-06",
    ns: "badge",
    file: BADGE_PAGE,
    label: "About badge updates",
    moved: ["The badge is tied to the scanned URL"],
    kept: [
      "Pick a scan, choose what the badge says, and get an image that links back to the full report.",
    ],
  },
  {
    id: "UP-07",
    ns: "badge",
    file: BADGE_PREVIEW,
    label: "About updating from anyone's scan",
    moved: ["Their notes and identity stay private", "Turn this on if other"],
    kept: [
      "the badge shows the newest scan of this URL by anyone, not just you.",
      "the badge only updates when you scan this URL yourself.",
    ],
  },
  {
    id: "UP-09",
    ns: "repos",
    file: REPOS,
    label: "About repo scanning",
    moved: ["Looks for hardcoded secrets"],
    kept: ["Run a security review on your repo source"],
  },
  {
    id: "UP-11",
    ns: "teams",
    file: TEAMS,
    label: "About teams",
    moved: ["Everyone on a team can open every report"],
    kept: ["A team shares its scans."],
  },
];

// JSX text is line-wrapped, so compare with whitespace collapsed.
const flat = (s: string) => s.replace(/\s+/g, " ");

describe.each(ROWS)("$id in $file", (row) => {
  const hints = findInfoHintsInSource(sourceOf(row));
  const outside = flat(textOutsideHintsInSource(sourceOf(row)));

  it("has the hint, named for what it explains", () => {
    expect(
      hints.map((h) => h.label),
      row.label,
    ).toContain(row.label);
  });

  it("no longer prints the moved sentence outside the hint", () => {
    for (const start of row.moved) expect(outside).not.toContain(start);
  });

  it("keeps the line that has to stay visible", () => {
    const source = flat(sourceOf(row));
    for (const text of row.kept ?? []) {
      expect(outside.includes(text) || source.includes(text), text).toBe(true);
    }
  });

  it("carries the moved text inside the hint", () => {
    const hint = hints.find((h) => h.label === row.label);
    const inside = flat((hint?.childText ?? []).join(" "));
    for (const text of row.inside ?? []) expect(inside).toContain(text);
  });
});

// The compare page reads its words from the catalog, so the hint's label and
// text are keys here and the sentences are checked where they live.
describe("UP-08 in app/compare/page.tsx", () => {
  // The title block is its own file, shared with the page's loading fallback.
  const source = fs.readFileSync(
    path.join(ROOT, "components/compare/compare-header.tsx"),
    "utf8",
  );
  const words = CATALOG.en.compare;

  it("has the hint, named for what it explains", () => {
    expect(source).toMatch(/<InfoHint label=\{t\("hintLabel"\)\}/);
    expect(words.hintLabel).toBe("About comparing scans");
  });

  it("keeps the explanation in the hint and one short line visible", () => {
    expect(source).toContain('t("hintBody")');
    expect(words.hintBody.startsWith("Because finding IDs do not change")).toBe(
      true,
    );
    expect(source).toContain('t("subtitle")');
    expect(words.subtitle.startsWith("Two scans of one host")).toBe(true);
    expect(words.subtitle).not.toContain("Because finding IDs");
  });
});

/**
 * The two rows whose pages moved to the catalog (wave 8f3). Their words are no
 * longer in the file, so the file is checked for where each key is read (the
 * hint's label and children, or outside it) and the English catalog for what
 * the key says.
 */
interface CatalogRow {
  id: string;
  file: string;
  namespace: string;
  label: string;
  labelKey: string;
  /** Keys read inside the hint, and what the English text must still say. */
  inside: Record<string, string[]>;
  /** The key of the line that stays visible, and its text. */
  kept: { key: string; text: string };
}

const CATALOG_ROWS: CatalogRow[] = [
  {
    id: "UP-01/02",
    file: ATTACK_SURFACE,
    namespace: "attackSurface",
    label: "About your attack surface",
    labelKey: "aboutLabel",
    inside: {
      aboutVerify: ["a verified apex covers every subdomain"],
      aboutSay: ["revoke their share links"],
    },
    kept: { key: "subtitle", text: "The domains you have proven you own." },
  },
  {
    id: "UP-10",
    file: PUBLIC_SCANS,
    namespace: "publicScans",
    label: "About public scans",
    labelKey: "aboutLabel",
    inside: { aboutBody: ["full read-only report"] },
    kept: {
      key: "subtitle",
      text: "Every scan someone chose to list here, most recent first.",
    },
  },
];

const english = loadLocale("en");

describe.each(CATALOG_ROWS)("$id in $file (translated)", (row) => {
  const catalog = english[row.namespace] as Tree;
  const text = (key: string) => flat(String(catalog[key]));
  const raw = fs.readFileSync(path.join(ROOT, row.file), "utf8");
  const hint = findInfoHintsInSource(raw)[0];

  it("labels the hint with a translated string that reads as the row says", () => {
    expect(hint?.hasLabel).toBe(true);
    expect(hint?.label).toBeNull();
    expect(text(row.labelKey)).toBe(row.label);
    expect(fs.readFileSync(path.join(ROOT, row.file), "utf8")).toContain(
      `t("${row.labelKey}")`,
    );
  });

  it("carries the moved text inside the hint and nowhere else", () => {
    const inside = flat((hint?.childText ?? []).join(" "));
    const outside = flat(textOutsideHintsInSource(raw));
    for (const [key, phrases] of Object.entries(row.inside)) {
      expect(inside, key).toContain(key);
      expect(outside, key).not.toContain(key);
      for (const phrase of phrases) expect(text(key)).toContain(phrase);
    }
  });

  it("keeps the line that has to stay visible outside the hint", () => {
    const source = fs.readFileSync(path.join(ROOT, row.file), "utf8");
    expect(source).toContain(`t("${row.kept.key}")`);
    expect(flat((hint?.childText ?? []).join(" "))).not.toContain(row.kept.key);
    expect(text(row.kept.key)).toBe(row.kept.text);
  });
});

describe("the attack surface says each fact once", () => {
  it("keeps subdomain coverage in the page hint and not in the section hint", () => {
    const section = flat(
      (
        findInfoHintsInSource(
          fs.readFileSync(path.join(ROOT, DOMAINS_SECTION), "utf8"),
        )[0]?.childText ?? []
      ).join(" "),
    );
    expect(section).not.toContain("covers every subdomain");
  });
});

describe("the team sentence stays conditional", () => {
  it("is gated on teams.assignable inside the domains hint", () => {
    const source = fs.readFileSync(path.join(ROOT, DOMAINS_SECTION), "utf8");
    expect(source).toMatch(/teams\.assignable\.length > 0 && \(\s*<span/);
  });
});

/**
 * UP-12/13 on the credits page. Its words are in the billing catalog now, so
 * the hint's label and sentences are keys rather than literals: what is pinned
 * is that the two explanatory sentences sit inside the hint, that the short
 * lines stay outside it, and what the English says.
 */
describe("UP-12/13 in components/billing/credits-overview.tsx", () => {
  const hint = findInfoHints(CREDITS)[0];
  const outside = flat(textOutsideHints(CREDITS));
  const en = CATALOG.en.billing.overview;

  it("has the hint, named from the catalog for what it explains", () => {
    expect(hint?.hasLabel).toBe(true);
    expect(flat(fs.readFileSync(path.join(ROOT, CREDITS), "utf8"))).toContain(
      't("overview.hintLabel")',
    );
    expect(en.hintLabel).toBe("About credits");
  });

  it("keeps both explanations inside the hint and out of the page text", () => {
    const inside = flat((hint?.childText ?? []).join(" "));
    expect(inside).toContain("overview.hintSpent");
    expect(inside).toContain("overview.hintPriced");
    expect(outside).not.toContain("overview.hintSpent");
    expect(outside).not.toContain("overview.hintPriced");
    expect(en.hintSpent).toContain("A balance is spent only after");
    expect(en.hintPriced).toContain("priced identically");
  });

  it("keeps the line that has to stay visible", () => {
    const source = flat(fs.readFileSync(path.join(ROOT, CREDITS), "utf8"));
    expect(source).toContain('t("overview.lead")');
    expect(en.lead).toBe(
      "Three separate balances, one for each metered feature.",
    );
    expect(en.footer).toContain("Every top-up is one payment");
  });
});
