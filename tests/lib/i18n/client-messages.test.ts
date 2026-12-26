import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  ADMIN_ONLY,
  BRAND_ONLY,
  CHANGELOG_ONLY,
  CHECKS_ONLY,
  PLAYGROUND_ONLY,
  PROFILE_ONLY,
  STAFF_INVITE_ONLY,
  sectionMessages,
  sharedMessages,
} from "@/lib/i18n/client-messages";
import { getMessages } from "@/lib/i18n/messages";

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
    const source = files.get(file)!;
    for (const ns of captures(
      source,
      /useTranslations(?:<[^>]*>)?\(\s*["'`](\w+)/g,
    ))
      found.set(ns, file);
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
const SECTIONS = {
  profile: PROFILE_ONLY,
  changelog: CHANGELOG_ONLY,
  checks: CHECKS_ONLY,
  brand: BRAND_ONLY,
  "docs/api/playground": PLAYGROUND_ONLY,
  "staff-invite": STAFF_INVITE_ONLY,
  admin: ADMIN_ONLY,
};
const sectionOf = (file: string) =>
  Object.keys(SECTIONS).find((section) => file.startsWith(`app/${section}/`));

describe("the words a page is sent", () => {
  it("are all the words its components read", async () => {
    const all = await getMessages("en");
    const outside = namespacesBehind(routeFiles.filter((f) => !sectionOf(f)));
    // The walk itself works: this one is read far from any route file.
    expect(outside.has("result")).toBe(true);

    const missing = (used: Map<string, string>, sent: object) =>
      [...used].filter(([ns]) => !(ns in sent));
    expect(missing(outside, sharedMessages(all))).toEqual([]);
    for (const [section, own] of Object.entries(SECTIONS)) {
      const inside = namespacesBehind(
        routeFiles.filter((f) => sectionOf(f) === section),
      );
      expect(inside.has(own[0]!), section).toBe(true);
      expect(missing(inside, sectionMessages(all, own))).toEqual([]);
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

  it("leave out the emails, and a section's words outside that section", async () => {
    const all = await getMessages("en");
    const shared = Object.keys(sharedMessages(all));
    expect(shared.filter((ns) => ns.startsWith("email"))).toEqual([]);
    for (const ns of Object.values(SECTIONS).flat()) {
      expect(ns in all).toBe(true);
      expect(shared).not.toContain(ns);
    }
  });
});
