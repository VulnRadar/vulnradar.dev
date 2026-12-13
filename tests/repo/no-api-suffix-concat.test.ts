import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { API } from "@/lib/config/client-constants";

/**
 * A path built by appending to an API map entry, `${API.HISTORY}/${id}/share`,
 * follows the entry's prefix, which stops being where the route lives once the
 * entries split between /api/v4 and /api/internal. For a public entry that is
 * a path under /api/v4 that does not exist; for any entry it puts an id into
 * the request path unencoded, and the browser resolves the path before it
 * sends it. Every sub-route and every per-id path has an entry of its own that
 * builds the whole path and encodes the id.
 *
 * Two shapes are banned: a public entry (anything under /api/v4) followed by a
 * slash, and any entry followed by a path with an interpolation in it. A static
 * suffix on an internal entry (`${API.ADMIN}/features`) stays: it names a
 * fixed route, not an id.
 */
const ROOT = path.resolve(__dirname, "../..");
const DIRS = ["app", "components", "hooks", "lib"];

const PUBLIC_ENTRIES = Object.entries(API)
  .filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === "string" && entry[1].startsWith("/api/v4/"),
  )
  .map(([name]) => name);

const ENTRY = String.raw`API\.[A-Z][A-Z0-9_]*(?:\.[A-Z][A-Z0-9_]*)*`;
const PUBLIC_PREFIX = new RegExp(
  String.raw`\$\{\s*API\.(?:${PUBLIC_ENTRIES.join("|")})\s*\}\/`,
);
// An interpolation anywhere in the path, not only right after the entry:
// `${API.ADMIN}/teams/${teamId}` is the same hand-built per-id path. One after
// the "?" is a query value, which cannot open another route.
const DYNAMIC_SEGMENT = new RegExp(
  String.raw`\$\{\s*${ENTRY}\s*\}\/[^?#\s"'\x60$]*\$\{`,
);
const CONCATENATED = new RegExp(
  String.raw`\bAPI\.(?:${PUBLIC_ENTRIES.join("|")})\s*\+\s*["'\x60]\/`,
);
const BANNED = [PUBLIC_PREFIX, DYNAMIC_SEGMENT, CONCATENATED];

/** Source without comments: a doc comment may quote the old shape. */
function code(file: string): string {
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const matches = (line: string) => BANNED.some((re) => re.test(line));

describe("API paths built by appending to an entry", () => {
  it("knows the public entries", () => {
    expect(PUBLIC_ENTRIES).toEqual(
      expect.arrayContaining(["SCAN", "HISTORY", "FINDING_TYPES", "SCAN_BULK"]),
    );
  });

  it.each([
    "fetch(`${API.SCAN}/bulk`)",
    "fetch(`${ API.HISTORY }/${id}`)",
    "fetch(`${API.HISTORY}/${id}/share`)",
    'fetch(API.SCAN + "/bulk")',
    "fetch(`${API.KEYS}/${keyId}/revoke`)",
    "fetch(`${API.ADMIN}/teams/${teamId}`)",
    "fetch(`${API.ADMIN}/notifications/${id}`)",
    "`${API.SHARED}/${encodeURIComponent(token)}`",
    "`${origin}${API.BADGE}/${token}`",
  ])("the pattern catches %s", (line) => {
    expect(matches(line)).toBe(true);
  });

  it.each([
    "fetch(API.SCAN_BULK)",
    "fetch(API.HISTORY_ITEM(id))",
    "fetch(`${API.HISTORY}?page=2`)",
    "fetch(`${API.ADMIN}/features`)",
    "fetch(`${API.BILLING}/plan-limits`)",
    "fetch(`${API.ADMIN}?section=stats`)",
    "fetch(`${API.ADMIN}/teams?${params}`)",
    "fetch(`${API.ADMIN}/email-logs?id=${log.id}`)",
    "`${origin}${API.BADGE_IMAGE(token)}`",
  ])("the pattern leaves %s alone", (line) => {
    expect(matches(line)).toBe(false);
  });

  it("no client code builds one", () => {
    const offenders = DIRS.flatMap((d) => sourceFiles(path.join(ROOT, d)))
      .filter((file) => matches(code(file)))
      .map((file) => path.relative(ROOT, file).replace(/\\/g, "/"));
    expect(offenders).toEqual([]);
  });
});
