import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { findChecks } from "@/lib/ai/chat/check-search";
import { SAMPLE_IDS } from "../../lib/scanner/packs/_sample-pack";
import {
  SOURCES,
  buildIndex,
} from "../../../scripts/knowledge/compile-knowledge-index.mjs";

/**
 * The checks compiler used to write lib/ai/checks-knowledge.md (~1 MB) and
 * lib/ai/checks-index.md, and the retrieval index read the second. find_checks
 * ranks the scanner registry itself now, so owner decision D3 removed both
 * files. What the compiler still owes the build is the counts module and the
 * page-id module, and that is all it should write.
 *
 * The compiler runs here with CHECKS_COMPILE_ROOT pointing at a copy of its
 * inputs in a temp directory: the real generated files are never touched.
 */

const REAL_ROOT = process.cwd();

// The page dates hash what the SEO pages render, which the compiler reads from
// these TypeScript sources as text.
function copySeoSources(to: string) {
  for (const file of [
    "lib/seo/checks-content.ts",
    "lib/seo/alternatives.ts",
    "lib/scanner/category-meta.ts",
    "lib/scanner/evidence-class.ts",
    "lib/scanner/confidence.ts",
    "lib/scanner/active-probe-catalog.ts",
  ]) {
    cpSync(path.join(REAL_ROOT, file), path.join(to, file));
  }
}
/** A temp copy of the compiler's inputs, with no earlier generated files. */
function inputsCopy(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  for (const input of [
    "lib/scanner/checks-data",
    "lib/scanner/checks/page-checks",
    "lib/scanner/packs",
  ]) {
    cpSync(path.join(REAL_ROOT, input), path.join(dir, input), {
      recursive: true,
    });
  }
  for (const out of ["lib/ai", "lib/config", "lib/seo", "lib/scanner"]) {
    mkdirSync(path.join(dir, out), { recursive: true });
  }
  copySeoSources(dir);
  return dir;
}

function compile(dir: string, env: Record<string, string> = {}): string {
  return execFileSync(
    process.execPath,
    [path.join(REAL_ROOT, "scripts/knowledge/compile-checks-knowledge.mjs")],
    {
      encoding: "utf8",
      env: { ...process.env, ...env, CHECKS_COMPILE_ROOT: dir },
    },
  );
}

let root = "";
let output = "";

beforeAll(() => {
  root = inputsCopy("checks-compile-");
  output = compile(root);
}, 60_000);

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe("compile-checks-knowledge", () => {
  it("still produces the check stats", () => {
    const stats = readFileSync(
      path.join(root, "lib/config/check-stats.generated.ts"),
      "utf8",
    );
    expect(stats).toMatch(/export const EXACT_CHECK_COUNT = \d+;/);
    expect(stats).toMatch(
      /export const EXACT_DETERMINISTIC_CHECK_COUNT = \d+;/,
    );
    expect(stats).toMatch(/export const EXACT_HEURISTIC_CHECK_COUNT = \d+;/);
    expect(stats).toMatch(/export const ACTIVE_PROBE_COUNT = 14;/);
    expect(stats).toMatch(
      /export const GENERATED_CHECKS_LABEL = "\d{1,3}(,\d{3})*\+";/,
    );
    expect(
      existsSync(path.join(root, "lib/seo/check-page-ids.generated.ts")),
    ).toBe(true);
  });

  it("counts a check pack's checks, gives each a page id and a page date", () => {
    const withSample = inputsCopy("checks-packs-");
    try {
      cpSync(
        path.join(REAL_ROOT, "tests/lib/scanner/packs/_sample-pack.ts"),
        path.join(withSample, "lib/scanner/packs/sample.ts"),
      );
      compile(withSample);
      const read = (dir: string, file: string) =>
        readFileSync(path.join(dir, file), "utf8");
      const count = (dir: string) =>
        Number(
          read(dir, "lib/config/check-stats.generated.ts").match(
            /EXACT_CHECK_COUNT = (\d+);/,
          )?.[1],
        );
      expect(count(withSample)).toBe(count(root) + SAMPLE_IDS.length);
      const pageIds = read(withSample, "lib/seo/check-page-ids.generated.ts");
      const dates = JSON.parse(
        read(withSample, "lib/seo/checks-last-modified.generated.json"),
      );
      const before = JSON.parse(
        read(root, "lib/seo/checks-last-modified.generated.json"),
      );
      for (const id of SAMPLE_IDS) {
        expect(pageIds).toContain(`  "${id}",`);
        expect(dates[id]?.hash, id).toMatch(/^[0-9a-f]{16}$/);
      }
      // The pages that list checks move with them; a check page does not.
      expect(dates["/checks"].hash).not.toBe(before["/checks"].hash);
      expect(dates["/checks/category/dns"].hash).not.toBe(
        before["/checks/category/dns"].hash,
      );
      expect(dates["hsts-missing"].hash).toBe(before["hsts-missing"].hash);
    } finally {
      rmSync(withSample, { recursive: true, force: true });
    }
  });

  it("writes neither markdown file", () => {
    expect(existsSync(path.join(root, "lib/ai/checks-knowledge.md"))).toBe(
      false,
    );
    expect(existsSync(path.join(root, "lib/ai/checks-index.md"))).toBe(false);
    expect(output).not.toMatch(/\.md\b/);
  });

  it("leaves no checks-index.md in the repository", () => {
    expect(existsSync(path.join(REAL_ROOT, "lib/ai/checks-index.md"))).toBe(
      false,
    );
  });
});

describe("the knowledge index", () => {
  it("has no checks source", () => {
    expect(SOURCES.map((s: { file: string }) => s.file)).not.toContain(
      "checks-index.md",
    );
    const index = buildIndex();
    expect(
      (index.files as { file: string; cmd: string }[]).filter(
        (f) => f.file === "checks-index.md" || f.cmd === "checks",
      ),
    ).toEqual([]);
  });
});

describe("find_checks covers what the retired index listed", () => {
  // Twenty ids the old checks-index.md listed, one from every few categories,
  // with its retired SRI script check swapped for the check that replaced it.
  const SPOT_CHECKS: [string, string][] = [
    ["reflected-input-xss", "Reflected Cross-Site Scripting (XSS)"],
    [
      "api-oauth-implicit-flow-response-type-token",
      "OAuth implicit grant (response_type=token) in use",
    ],
    ["cs-document-write-usage", "document.write() in Page Scripts"],
    ["function-constructor", "Function Constructor Usage"],
    ["code-sqli-raw-query-string", "Raw query string concatenation"],
    ["sql-injection-patterns", "SQL injection pattern in source"],
    ["apache-htaccess-content-leaked", "Raw Apache .htaccess File Served"],
    ["sourcemap-reference", "JavaScript Source Map Reference Found"],
    ["private-key-exposed", "Private Key Detected in Source"],
    ["iframe-sandbox-missing", "Missing sandbox attribute on iframe"],
    [
      "cookie-host-prefix-not-secure",
      "__Host- Prefix Cookie Missing Secure Attribute",
    ],
    [
      "dns-ds-digest-algorithm-weak",
      "DNSSEC DS record uses only the SHA-1 digest",
    ],
    ["email-dkim-testing-mode", "DKIM selector published in testing mode"],
    [
      "pragma-no-cache-legacy",
      "Pragma: no-cache Without a Cache-Control Directive",
    ],
    ["access-control-max-age-long", "CORS preflight cache time is too long"],
    ["mysql-access-denied-error", "MySQL Access Denied Error Exposed"],
    ["secret-google-maps-api-key", "Google Maps API key in source"],
    ["secret-twilio-api-key-sk", "Twilio API Key (SK prefix) in source"],
    [
      "page-script-missing-sri",
      "Third-party script loaded without Subresource Integrity",
    ],
    ["vibe-http-not-https", "Hardcoded HTTP URL in Application"],
  ];

  it("lists twenty distinct spot checks", () => {
    expect(new Set(SPOT_CHECKS.map(([id]) => id)).size).toBe(20);
  });

  // The tokenizer drops any token over 40 characters, so this also proves an
  // id longer than that still comes first when it is the whole query.
  it.each(SPOT_CHECKS)("finds %s by its id", (id) => {
    expect(findChecks({ query: id }, 15)[0]?.id).toBe(id);
  });

  it.each(SPOT_CHECKS)("finds %s by its title", (id, title) => {
    expect(findChecks({ query: title }, 15).map((r) => r.id)).toContain(id);
  });
});

describe("the page dates", () => {
  // A new page takes the compile date, and that is the local date: the UTC date
  // runs a day ahead for hours of every evening west of UTC. Pick the zone
  // whose calendar day differs from UTC right now, or the test proves nothing.
  const zone =
    new Date().getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Etc/GMT+12";

  it("dates a page with no earlier entry by the local date, with no git history needed", () => {
    const tmp = inputsCopy("checks-dates-");
    try {
      compile(tmp, { TZ: zone });
      const localToday = new Date().toLocaleDateString("sv-SE", {
        timeZone: zone,
      });
      const map = JSON.parse(
        readFileSync(
          path.join(tmp, "lib/seo/checks-last-modified.generated.json"),
          "utf8",
        ),
      );
      expect(map["/checks"].lastModified).toBe(localToday);
      expect(map["/checks/category/headers"].lastModified).toBe(localToday);
      expect(map["/alternatives/detectify"].lastModified).toBe(localToday);
      expect(map["cors-origin-reflection"].lastModified).toBe(localToday);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("keeps the committed map in step with the data", () => {
    // The compiler ran in beforeAll against a copy with no earlier map, so
    // every entry is new there. Every hash must still match the committed one,
    // or a page changed without its date moving.
    const fresh = JSON.parse(
      readFileSync(
        path.join(root, "lib/seo/checks-last-modified.generated.json"),
        "utf8",
      ),
    );
    const committed = JSON.parse(
      readFileSync(
        path.join(REAL_ROOT, "lib/seo/checks-last-modified.generated.json"),
        "utf8",
      ),
    );
    const hashes = (map: Record<string, { hash: string }>) =>
      Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v.hash]));
    expect(hashes(committed)).toEqual(hashes(fresh));
  });
});
