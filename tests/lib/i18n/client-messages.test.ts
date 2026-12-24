import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  PROFILE_ONLY,
  profileMessages,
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
const inProfile = (file: string) => file.startsWith("app/profile/");

describe("the words a page is sent", () => {
  it("are all the words its components read", async () => {
    const all = await getMessages("en");
    const outside = namespacesBehind(routeFiles.filter((f) => !inProfile(f)));
    const inside = namespacesBehind(routeFiles.filter(inProfile));
    // The walk itself works: these two are read far from any route file.
    expect(outside.has("result")).toBe(true);
    expect(inside.has("profile")).toBe(true);

    const missing = (used: Map<string, string>, sent: object) =>
      [...used].filter(([ns]) => !(ns in sent));
    expect(missing(outside, sharedMessages(all))).toEqual([]);
    expect(missing(inside, profileMessages(all))).toEqual([]);
  });

  it("are named, since a namespace picked at run time could not be checked", () => {
    const unnamed = [...files].filter(([, source]) =>
      /useTranslations(?:<[^>]*>)?\(\s*[^"'`\s]/.test(source),
    );
    // On the settings page, which is sent every word but the emails.
    expect(unnamed.map(([file]) => file)).toEqual([
      "components/profile/tabs/profile-social-tab.tsx",
    ]);
  });

  it("leave out the emails, and the settings outside the settings page", async () => {
    const all = await getMessages("en");
    const shared = Object.keys(sharedMessages(all));
    expect(shared.filter((ns) => ns.startsWith("email"))).toEqual([]);
    for (const ns of PROFILE_ONLY) {
      expect(ns in all).toBe(true);
      expect(shared).not.toContain(ns);
    }
  });
});
