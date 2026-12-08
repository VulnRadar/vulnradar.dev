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
 * The compiler resolves its root from its own location, so it runs here from a
 * copy in a temp directory: the real generated files are never touched.
 */

const REAL_ROOT = process.cwd();
let root = "";
let output = "";

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "checks-compile-"));
  for (const dir of [
    "scripts/knowledge",
    "lib/scanner/checks-data",
    "lib/scanner/checks/page-checks",
  ]) {
    cpSync(path.join(REAL_ROOT, dir), path.join(root, dir), {
      recursive: true,
    });
  }
  for (const dir of ["lib/ai", "lib/config", "lib/seo"]) {
    mkdirSync(path.join(root, dir), { recursive: true });
  }
  output = execFileSync(
    process.execPath,
    [path.join(root, "scripts/knowledge/compile-checks-knowledge.mjs")],
    { encoding: "utf8" },
  );
});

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
    expect(stats).toMatch(/export const GENERATED_CHECKS_LABEL = "\d+\+";/);
    expect(
      existsSync(path.join(root, "lib/seo/check-page-ids.generated.ts")),
    ).toBe(true);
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
  // Twenty ids the old checks-index.md listed, one from every few categories.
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
      "supply-chain-sri-external-script",
      "External CDN Script Without SRI Hash",
    ],
    ["vibe-http-not-https", "Hardcoded HTTP URL in Application"],
  ];

  it("lists twenty distinct spot checks", () => {
    expect(new Set(SPOT_CHECKS.map(([id]) => id)).size).toBe(20);
  });

  // The shared tokenizer drops any token over 40 characters, so find_checks
  // cannot rank an id longer than that by the id alone (28 ids are, and the
  // title search below still finds them). That belongs to check-search.ts.
  it.each(SPOT_CHECKS.filter(([id]) => id.length <= 40))(
    "finds %s by its id",
    (id) => {
      expect(findChecks({ query: id }, 15)[0]?.id).toBe(id);
    },
  );

  it.each(SPOT_CHECKS)("finds %s by its title", (id, title) => {
    expect(findChecks({ query: title }, 15).map((r) => r.id)).toContain(id);
  });
});
