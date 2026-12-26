import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  SECTION_WORDS,
  SHARED_WORDS,
  sectionMessages,
  sharedMessages,
  type Section,
} from "@/lib/i18n/client-messages";
import { getMessages } from "@/lib/i18n/messages";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const files = new Map(
  ["app", "components", "lib"]
    .flatMap((root) =>
      readdirSync(root, { recursive: true, encoding: "utf8" }).map(
        (file) => `${root}/${file.replaceAll("\\", "/")}`,
      ),
    )
    .filter((file) => /\.tsx?$/.test(file) && !file.includes("i18n/messages/"))
    .map((file) => [file, readFileSync(file, "utf8")] as const),
);

function resolve(from: string, spec: string): string | undefined {
  const base = spec.startsWith("@/")
    ? spec.slice(2)
    : spec.startsWith(".")
      ? path.posix.join(path.posix.dirname(from), spec)
      : null;
  if (base === null) return undefined;
  return ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]
    .map((end) => base + end)
    .find((file) => files.has(file));
}

const captures = (source: string, pattern: RegExp) =>
  [...source.matchAll(pattern)].map((match) => match[1]!);

/** Every namespace the components behind these files read, and where. */
function namespacesBehind(entries: string[]): Map<string, string> {
  const found = new Map<string, string>();
  const seen = new Set<string>();
  const queue = [...entries];
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    // A type is gone before the browser sees the file, so it sends no words.
    const source = files
      .get(file)!
      .replace(/(?:import|export) type [^;]*;/g, "");
    for (const ns of captures(
      source,
      /useTranslations(?:<[^>]*>)?\(\s*["'`](\w+)/g,
    ))
      found.set(ns, file);
    // Without a namespace, each key is written in full: t("adminEvents.none").
    if (/useTranslations\(\)/.test(source))
      for (const ns of captures(source, /["'`](\w+)\.\w/g))
        if (ns in CATALOG.en) found.set(ns, file);
    for (const spec of captures(
      source,
      /(?:from|import\()\s*["']([^"']+)["']/g,
    )) {
      const next = resolve(file, spec);
      if (next) queue.push(next);
    }
  }
  return found;
}

const routeFiles = [...files.keys()].filter((file) =>
  /^app\/(?:.*\/)?(?:page|layout|loading|error|not-found|template|global-error)\.tsx$/.test(
    file,
  ),
);
const SECTIONS = Object.keys(SECTION_WORDS) as Section[];
/** The innermost section a route file is in. The home page is app/landing's. */
const sectionOf = (file: string) =>
  file === "app/page.tsx"
    ? "landing"
    : SECTIONS.filter((section) => file.startsWith(`app/${section}/`)).sort(
        (a, b) => b.length - a.length,
      )[0];
/** A section inside another adds to what that one was sent. */
const sentTo = (section: Section) =>
  new Set<string>([
    ...SHARED_WORDS,
    ...SECTIONS.filter((s) => `${section}/`.startsWith(`${s}/`)).flatMap(
      (s) => [...SECTION_WORDS[s]],
    ),
  ]);

describe("the words a page is sent", () => {
  it("are all the words its components read", () => {
    const outside = namespacesBehind(routeFiles.filter((f) => !sectionOf(f)));
    // The walk itself works: this one is read far from any route file.
    expect(outside.has("aiChat")).toBe(true);

    const missing = (used: Map<string, string>, sent: Set<string>) =>
      [...used].filter(([ns]) => !sent.has(ns));
    expect(missing(outside, new Set(SHARED_WORDS))).toEqual([]);
    for (const section of SECTIONS) {
      const inside = namespacesBehind(
        routeFiles.filter((f) => sectionOf(f) === section),
      );
      expect(missing(inside, sentTo(section)), section).toEqual([]);
      const unread = SECTION_WORDS[section].filter((ns) => !inside.has(ns));
      expect(unread, `${section} is sent words it never reads`).toEqual([]);
    }
  });

  it("reach every page of a section, through a layout above it", () => {
    for (const section of SECTIONS) {
      const wrapped = [...files]
        .filter(([, source]) =>
          source.includes(`<SectionWords section="${section}">`),
        )
        .map(([file]) => file);
      expect(wrapped, section).toHaveLength(1);
      if (section === "landing") continue; // app/page.tsx is this same page
      const folder = wrapped[0]!.replace(/layout\.tsx$/, "");
      const inside = routeFiles.filter((f) => sectionOf(f) === section);
      expect(
        inside.filter((file) => !file.startsWith(folder)),
        section,
      ).toEqual([]);
    }
  });

  it("are named, since a namespace picked at run time could not be checked", () => {
    const unnamed = [...files].filter(([, source]) =>
      /useTranslations(?:<[^>]*>)?\(\s*[^"'`\s]/.test(source),
    );
    // On the settings page and in the admin panel. Each names its section's own
    // words in full (`adminShell.nav.${tab}`), and is sent all of them.
    expect(unnamed.map(([file]) => file)).toEqual([
      "app/admin/page.tsx",
      "components/admin/audit/audit-row.tsx",
      "components/admin/audit/use-audit-words.ts",
      "components/admin/shared/panel-skeleton.tsx",
      "components/profile/tabs/profile-social-tab.tsx",
    ]);
  });

  it("exist, and a section's words are not also on every page", async () => {
    const all = await getMessages("en");
    const shared = Object.keys(sharedMessages(all));
    expect(shared.filter((ns) => !(ns in all))).toEqual([]);
    for (const section of SECTIONS) {
      const own = sectionMessages(all, section);
      expect(Object.values(own)).not.toContain(undefined);
      expect(Object.keys(own).filter((ns) => shared.includes(ns))).toEqual([]);
    }
  });

  it("stay small on a page anyone can open", async () => {
    // Every page used to carry about 300 KB of them.
    const all = await getMessages("en");
    const size = (words: object) => JSON.stringify(words).length;
    for (const section of ["landing", "login", "pricing", "docs", "checks"])
      expect(
        size(sharedMessages(all)) +
          size(sectionMessages(all, section as Section)),
        section,
      ).toBeLessThan(70_000);
  });
});
