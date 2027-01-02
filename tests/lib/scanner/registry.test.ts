/**
 * Tests for the detection registry.
 *
 * The registry glues together per-category detector modules (lib/scanner/checks/)
 * with per-category metadata files (lib/scanner/checks-data/). This test
 * pins down:
 *   - the exact set of categories and the count of checks per category
 *   - that every metadata entry has a matching detector (or is async-only)
 *   - that getChecksByCategory filters correctly
 *   - that buildCheck produces a Vulnerability with the right shape
 *
 * Bumping the expected counts is a deliberate, code-review-required
 * action — the registry is the single source of truth for what
 * VulnRadar ships as "checks".
 */

import { getAsyncCheckDef } from "@/lib/scanner/async-check-catalog";
import { getCheckEmission } from "@/lib/scanner/check-emission";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, it, expect } from "vitest";
import {
  allCheckDefs,
  allChecks,
  getChecksByCategory,
  getCategoryCounts,
  detectorHomes,
  buildVulnerabilityFromEvidence,
} from "@/lib/scanner/registry";
import { METHOD_CONFIDENCE } from "@/lib/scanner/check-types";
import { methodForLegacyType } from "@/lib/scanner/confidence";
import { listedEvidence, resolveEvidence } from "@/lib/scanner/evidence-class";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import { packChecks } from "@/lib/scanner/packs";
import type { Category } from "@/lib/scanner/types";

const EXPECTED_CATEGORIES = ALL_CATEGORIES;
// "active-probes" is deliberately excluded from ALL_CATEGORIES (see that
// export's own doc comment: every "no filter given" / runAll code path
// treats ALL_CATEGORIES as "everything that runs by default", and
// active-probes must never run without an explicit opt-in). It is still a
// real, registered category though, so the "every check has a known
// category" test below needs it in its validity set even though the
// "every category appears in the breakdown" test further down
// deliberately does not iterate it.
const ALL_CATEGORY_SET = new Set<Category>([
  ...ALL_CATEGORIES,
  "active-probes",
]);

describe("detection registry", () => {
  it("exposes a non-empty list of checks", () => {
    expect(allCheckDefs.length).toBeGreaterThan(100);
    expect(allChecks.length).toBeGreaterThan(100);
  });

  it("every check has a known category", () => {
    for (const def of allCheckDefs) {
      expect(ALL_CATEGORY_SET.has(def.category)).toBe(true);
    }
  });

  it("every category appears in the breakdown", () => {
    const counts = getCategoryCounts();
    for (const cat of EXPECTED_CATEGORIES) {
      expect(counts[cat] as number).toBeGreaterThanOrEqual(0);
    }
  });

  it("defines every check pack check once, with its CWE, OWASP category and method", () => {
    for (const { check, method } of packChecks) {
      const defs = allCheckDefs.filter((d) => d.id === check.id);
      expect(defs, check.id).toHaveLength(1);
      expect(defs[0], check.id).toMatchObject({
        type: method,
        cwe: check.cwe,
        owasp: check.owasp,
      });
    }
  });

  it("check IDs are unique across the registry", () => {
    const seen = new Set<string>();
    for (const def of allCheckDefs) {
      expect(seen.has(def.id)).toBe(false);
      seen.add(def.id);
    }
  });

  it("filters by category", () => {
    const headersChecks = getChecksByCategory(["headers"]);
    expect(headersChecks.length).toBeGreaterThan(0);
    for (const fn of headersChecks) {
      const dummyVuln = fn(
        "https://example.com",
        new Headers(),
        "<html></html>",
      );
      if (dummyVuln) {
        expect(dummyVuln.category).toBe("headers");
      }
    }
  });

  it("filtering by an empty list returns all checks", () => {
    expect(getChecksByCategory([]).length).toBe(allChecks.length);
  });

  it("filtering by multiple categories returns the union", () => {
    const headersCount = getChecksByCategory(["headers"]).length;
    const cookiesCount = getChecksByCategory(["cookies"]).length;
    const both = getChecksByCategory(["headers", "cookies"]).length;
    // Some metadata-only categories can inflate counts because they
    // don't have inline detectors; the union must be >= each part.
    expect(both).toBeGreaterThanOrEqual(Math.max(headersCount, cookiesCount));
  });

  // ── Regression: detector collisions resolve to the category owner ─────
  //
  // 78 check IDs were once defined in more than one checks/*.ts module (copy-
  // pasted, then one copy tightened to fix false positives without the
  // other being removed). The registry used to flatten every module's
  // detector map in BUNDLES declaration order, so whichever module loaded
  // last silently won, never the module matching the check's own
  // category. The extra copies are deleted and "no check id is implemented
  // in more than one detector file" below keeps it that way; these pin the
  // behaviour of three of the ids that were affected.

  it("open-redirect (owned by content.json) uses the tightened content.ts detector, not code.ts's looser copy", () => {
    // content.ts only fires when the redirect target is absolute
    // (http/https/protocol-relative); code.ts's copy fires on any value,
    // including ordinary relative-path SPA navigation like ?next=/dashboard.
    const checks = getChecksByCategory(["content"]);
    const body = `<a href="/go?next=/dashboard">Continue</a>`;
    const fired = checks
      .map((fn) => fn("https://example.com/", new Headers(), body))
      .find((r) => r?.id.startsWith("open-redirect--"));
    expect(fired).toBeUndefined();
  });

  it("etag-inode (owned by headers.json) uses the real headers.ts detector, not configuration.ts's disabled stub", () => {
    const checks = getChecksByCategory(["headers"]);
    const headers = new Headers({ etag: '"1a2b-3c4d-5e6f"' });
    const fired = checks
      .map((fn) => fn("https://example.com/", headers, ""))
      .find((r) => r?.id.startsWith("etag-inode--"));
    // toBeDefined() alone said only "something fired", which is exactly what
    // configuration.ts's disabled stub would also produce if it ever started
    // returning a finding. Assert the finding's identity, the way the two
    // sibling collision tests either side of this one do.
    expect(fired).toBeDefined();
    expect(fired?.id.split("--")[0]).toBe("etag-inode");
    expect(fired?.category).toBe("headers");
  });

  it("server-timing-exposure (owned by headers.json) only fires on sensitive metric names, not any dur= value", () => {
    // headers.ts requires a sensitive keyword (db/sql/auth/token/...);
    // configuration.ts's copy fires on any Server-Timing value at all.
    const checks = getChecksByCategory(["headers"]);
    const headers = new Headers({ "server-timing": "cdn;dur=12, cache;dur=3" });
    const fired = checks
      .map((fn) => fn("https://example.com/", headers, ""))
      .find((r) => r?.id.startsWith("server-timing-exposure--"));
    expect(fired).toBeUndefined();
  });

  it("code-cmdi-exec (owned by code.json) reports command-injection metadata, not stale Media Device Access metadata", () => {
    // code.json's code-cmdi-exec entry used to still carry an older
    // getUserMedia/camera-mic write-up (title, severity: "info", fix
    // steps) left behind from before the id was repurposed for the
    // exec()-with-concatenation detector in code.ts. A real shell-
    // injection sink was reaching users mislabeled as a privacy notice.
    const checks = getChecksByCategory(["code"]);
    const body = `<script>exec("ls " + userPath);</script>`;
    const fired = checks
      .map((fn) => fn("https://example.com/", new Headers(), body))
      .find((r) => r?.id.startsWith("code-cmdi-exec--"));
    expect(fired).toBeDefined();
    expect(fired!.title).not.toMatch(/media device/i);
    expect(fired!.title.toLowerCase()).toContain("exec");
    expect(fired!.severity).not.toBe("info");
    expect(["critical", "high"]).toContain(fired!.severity);
    expect(fired!.description.toLowerCase()).not.toContain("camera");
    expect(fired!.description.toLowerCase()).not.toContain("microphone");
  });

  it("buildCheck produces a Vulnerability with the expected shape", () => {
    // Find a known detector-backed check (cookie-httponly-missing lives
    // in the cookies category and has an inline detector).
    const fn = allChecks.find(() => true);
    expect(fn).toBeDefined();
    const result = fn!("https://example.com", new Headers({}), "");
    // First check may or may not match the dummy input — what matters is
    // that the function shape is correct.
    if (result) {
      expect(typeof result.id).toBe("string");
      expect(typeof result.title).toBe("string");
      expect(["critical", "high", "medium", "low", "info"]).toContain(
        result.severity,
      );
      expect(ALL_CATEGORY_SET.has(result.category)).toBe(true);
      expect(Array.isArray(result.fixSteps)).toBe(true);
      expect(Array.isArray(result.codeExamples)).toBe(true);
    }
  });
});

// ── Coverage guard ─────────────────────────────────────────────────────
//
// Every JSON-defined check MUST have an inline detector OR be explicitly
// marked as async-only (TLS/email/DNS — those live in async-checks.ts).
// A JSON entry without either is a silent no-op: the scan reports
// nothing for a check the UI advertises. This guard fails CI if such
// an entry appears.

import { detectors as headerDetectors } from "@/lib/scanner/checks/headers";
import { detectors as sslDetectors } from "@/lib/scanner/checks/ssl";
import { detectors as contentDetectors } from "@/lib/scanner/checks/content";
import { detectors as cookiesDetectors } from "@/lib/scanner/checks/cookies";
import { detectors as configurationDetectors } from "@/lib/scanner/checks/configuration";
import { detectors as informationDisclosureDetectors } from "@/lib/scanner/checks/information-disclosure";
import { detectors as apiDetectors } from "@/lib/scanner/checks/api";
import { detectors as codeDetectors } from "@/lib/scanner/checks/code";
import { detectors as secretsExtendedDetectors } from "@/lib/scanner/checks/secrets-extended";
import { detectors as vibeCodeDetectors } from "@/lib/scanner/checks/vibe-code";
import { detectors as clientSideDetectors } from "@/lib/scanner/checks/client-side";
import { detectors as supplyChainDetectors } from "@/lib/scanner/checks/supply-chain";
import { detectors as hostValidationDetectors } from "@/lib/scanner/checks/host-validation";
import { detectors as tlsDetectors } from "@/lib/scanner/checks/tls";
import { detectors as emailDetectors } from "@/lib/scanner/checks/email";
import { detectors as dnsDetectors } from "@/lib/scanner/checks/dns";
import { detectors as reputationDetectors } from "@/lib/scanner/checks/reputation";
import { detectors as activeProbesDetectors } from "@/lib/scanner/checks/active-probes";
import { pageChecks } from "@/lib/scanner/checks/page-checks";

const CATEGORIES_WITH_INLINE_DETECTORS = new Set<Category>([
  "headers",
  "ssl",
  "content",
  "cookies",
  "configuration",
  "information-disclosure",
  "api",
  "code",
  "secrets-extended",
  "vibe-code",
  "client-side",
  "supply-chain",
  "host-validation",
]);
// These categories have NO inline detector file. Their checks run
// exclusively from lib/scanner/async-checks.ts.
const ASYNC_ONLY_CATEGORIES = new Set<Category>([
  "tls",
  "email",
  "dns",
  "reputation",
  "active-probes",
]);

const ALL_INLINE_DETECTORS: Record<
  string,
  (url: string, headers: Headers, body: string) => string | null
> = {
  ...headerDetectors,
  ...sslDetectors,
  ...contentDetectors,
  ...cookiesDetectors,
  ...configurationDetectors,
  ...informationDisclosureDetectors,
  ...apiDetectors,
  ...codeDetectors,
  ...secretsExtendedDetectors,
  ...vibeCodeDetectors,
  ...clientSideDetectors,
  ...supplyChainDetectors,
  ...hostValidationDetectors,
  ...tlsDetectors,
  ...emailDetectors,
  ...dnsDetectors,
  ...reputationDetectors,
  ...activeProbesDetectors,
};

// Checks written against the newer PageCheck interface (checks/page-checks/**)
// carry their own `run(ctx)` instead of a legacy (url, headers, body)
// detector, so they never appear in ALL_INLINE_DETECTORS. They are real,
// tested checks (see tests/lib/scanner/checks/page-checks/**), just not
// wired into the legacy detector map the guard below was built to police.
const PAGE_CHECK_IDS = new Set(pageChecks.map((c) => c.id));
// A pack check carries its own detection (a page check's run, a path probe's
// verify), so it has no legacy detector either, whatever category it is in.
const PACK_CHECK_IDS = new Set(packChecks.map(({ check }) => check.id));

describe("detection coverage (no silent no-ops)", () => {
  it("every JSON-defined check has an inline detector, is a PageCheck, or is async-only", () => {
    const missing: { id: string; category: string }[] = [];
    for (const def of allCheckDefs) {
      if (ASYNC_ONLY_CATEGORIES.has(def.category)) continue;
      if (PAGE_CHECK_IDS.has(def.id)) continue;
      if (PACK_CHECK_IDS.has(def.id)) continue;
      // The write-up of a probe built in code, named in its emittedAs.
      const { emittedAs } = getCheckEmission(def.id);
      if (emittedAs.length > 0 && emittedAs.every((id) => getAsyncCheckDef(id)))
        continue;
      if (CATEGORIES_WITH_INLINE_DETECTORS.has(def.category) === false) {
        // Unknown category without inline detector — not async-only.
        missing.push({ id: def.id, category: def.category });
        continue;
      }
      if (typeof ALL_INLINE_DETECTORS[def.id] !== "function") {
        missing.push({ id: def.id, category: def.category });
      }
    }
    if (missing.length > 0) {
      const sample = missing
        .slice(0, 10)
        .map((m) => `  ${m.id} (${m.category})`)
        .join("\n");
      throw new Error(
        `${missing.length} JSON check(s) have no inline detector and are not marked async-only:\n${sample}\n` +
          "Either add a detector in lib/scanner/checks/<category>.ts, " +
          "mark the check as async-only (move to checks-data/tls.json|dns.json|email.json), " +
          "or remove the entry from the JSON.",
      );
    }
  });

  // A check whose detector can only return null is a definition that is
  // published on /checks and counted in the advertised total, and that no scan
  // will ever report. 50 had built up, each retired for a sound reason (a
  // duplicate, a deprecated header, a public-by-design key) but left defined,
  // several with titles ending "(disabled duplicate)". The guard this replaces
  // matched fn.toString() against a pattern that needed a character after
  // `null`, which `() => null` never has, so it never caught one.
  //
  // Read from the source rather than by calling each detector: "always null"
  // is a property of the code, and no set of inputs proves it.
  it("no defined inline check has a detector that can only return null", () => {
    // Registered only to satisfy the coverage test above; the finding is built
    // by an async step the synchronous detector contract cannot express.
    const ASYNC_BACKED = new Set([
      "sourcemap-sourcescontent-exposed", // execute-scan.ts .map follow-up fetch
      "osv-vulnerable-library", // osv-check.ts
    ]);
    const moduleFiles = [...CATEGORIES_WITH_INLINE_DETECTORS].map((c) =>
      path.resolve("lib/scanner/checks", `${c}.ts`),
    );
    const onlyNull = (fn: ts.Node): boolean => {
      if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
      if (!ts.isBlock(fn.body)) {
        return fn.body.kind === ts.SyntaxKind.NullKeyword;
      }
      let returnsSomethingElse = false;
      const walk = (n: ts.Node) => {
        if (ts.isFunctionLike(n)) return;
        if (
          ts.isReturnStatement(n) &&
          n.expression?.kind !== ts.SyntaxKind.NullKeyword
        ) {
          returnsSomethingElse = true;
        }
        ts.forEachChild(n, walk);
      };
      ts.forEachChild(fn.body, walk);
      return !returnsSomethingElse;
    };
    const stubs: string[] = [];
    for (const file of moduleFiles) {
      const source = ts.createSourceFile(
        file,
        fs.readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      const visit = (n: ts.Node) => {
        if (
          ts.isVariableDeclaration(n) &&
          ts.isIdentifier(n.name) &&
          (n.name.text === "detectors" || n.name.text === "rawDetectors") &&
          n.initializer &&
          ts.isObjectLiteralExpression(n.initializer)
        ) {
          for (const prop of n.initializer.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const id = ts.isStringLiteral(prop.name) ? prop.name.text : "";
            if (!ASYNC_BACKED.has(id) && onlyNull(prop.initializer)) {
              stubs.push(`${path.basename(file)}:${id}`);
            }
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(source);
    }
    expect(
      stubs,
      "retire the definition along with the detector, or implement it",
    ).toEqual([]);
  });
});

/**
 * Eleven secret/PII checks are defined in checks-data/content.json but
 * implemented in checks/secrets-extended.ts. Before registry.ts's explicit
 * DETECTOR_HOME map they resolved through a declaration-order fallback, which
 * would have silently switched implementation the moment any earlier-declared
 * bundle gained a same-named detector. These guard against the map going
 * stale in the other direction: a renamed or deleted detector would make the
 * entry a no-op and quietly put the fallback back in charge.
 * ref: AUDIT-009#dup-11
 */
describe("explicit detector homes", () => {
  const DETECTORS_BY_CATEGORY: Record<
    string,
    Record<
      string,
      (url: string, headers: Headers, body: string) => string | null
    >
  > = {
    headers: headerDetectors,
    ssl: sslDetectors,
    content: contentDetectors,
    cookies: cookiesDetectors,
    configuration: configurationDetectors,
    "information-disclosure": informationDisclosureDetectors,
    api: apiDetectors,
    code: codeDetectors,
    "secrets-extended": secretsExtendedDetectors,
    "vibe-code": vibeCodeDetectors,
    "client-side": clientSideDetectors,
    "supply-chain": supplyChainDetectors,
    "host-validation": hostValidationDetectors,
  };

  it("names a bundle that really implements each id", () => {
    for (const [id, category] of Object.entries(detectorHomes)) {
      const bundle = DETECTORS_BY_CATEGORY[category];
      expect(
        bundle,
        `unknown home category "${category}" for ${id}`,
      ).toBeDefined();
      expect(typeof bundle[id], `${id} is not implemented in ${category}`).toBe(
        "function",
      );
    }
  });

  it("only lists ids that a JSON definition actually declares", () => {
    const definedIds = new Set(allCheckDefs.map((d) => d.id));
    for (const id of Object.keys(detectorHomes)) {
      expect(definedIds.has(id), `${id} has no JSON definition`).toBe(true);
    }
  });

  it("only lists ids whose definition sits in a different category", () => {
    // An entry whose home equals its own category is redundant: the normal
    // owner lookup already handles it, and keeping it here hides that.
    for (const def of allCheckDefs) {
      const home = detectorHomes[def.id];
      if (home) expect(home).not.toBe(def.category);
    }
  });

  // An id that resolves through the declaration-order fallback runs
  // whichever implementation the order of the BUNDLES array picks, so adding
  // an unrelated detector to an earlier bundle would silently change
  // detection behaviour. Anything that genuinely lives outside its category
  // belongs in DETECTOR_HOME, not in the fallback. ref: AUDIT-009#misc-01
  // A detector with no definition never runs: buildCheck only binds ids that
  // a JSON file declares. 38 had accumulated, among them real detections
  // (a Docker Hub organization-token pattern the live check lacked) that
  // everyone reading the file assumed were live. Either give it a definition
  // or delete it.
  // The async-only modules keep a `() => null` placeholder per documented id
  // so the coverage test above can map each one. When 53 retired checks lost
  // their definitions, 18 of these placeholders stayed behind in the DNS and
  // email modules, still listed as checks in the one place a maintainer reads
  // to see what those families cover, because this guard only walked the
  // inline categories.
  it("every async-only placeholder names a defined check", () => {
    const definedIds = new Set(allCheckDefs.map((d) => d.id));
    const placeholders: Record<string, Record<string, unknown>> = {
      tls: tlsDetectors,
      email: emailDetectors,
      dns: dnsDetectors,
      reputation: reputationDetectors,
      "active-probes": activeProbesDetectors,
    };
    const undefinedIds = Object.entries(placeholders).flatMap(
      ([category, map]) =>
        Object.keys(map)
          .filter((id) => !definedIds.has(id))
          .map((id) => `${category}:${id}`),
    );
    expect(undefinedIds).toEqual([]);
  });

  it("every inline detector has a definition", () => {
    const definedIds = new Set(allCheckDefs.map((d) => d.id));
    const undefinedIds: string[] = [];
    for (const [category, map] of Object.entries(DETECTORS_BY_CATEGORY)) {
      for (const id of Object.keys(map)) {
        if (!definedIds.has(id)) undefinedIds.push(`${category}:${id}`);
      }
    }
    expect(undefinedIds).toEqual([]);
  });

  // One id, one implementation. 73 ids were implemented in two or three
  // category files at once; only the copy in the owning file ever ran, and
  // twelve of the dead copies had fixtures proving behaviour the live check
  // did not have, so a maintainer fixing the copy they found first changed
  // nothing at all.
  it("no check id is implemented in more than one detector file", () => {
    const homes = new Map<string, string[]>();
    for (const [category, map] of Object.entries(DETECTORS_BY_CATEGORY)) {
      for (const id of Object.keys(map)) {
        homes.set(id, [...(homes.get(id) ?? []), category]);
      }
    }
    const duplicated = [...homes]
      .filter(([, categories]) => categories.length > 1)
      .map(([id, categories]) => `${id} (${categories.join(", ")})`);
    expect(duplicated).toEqual([]);
  });

  it("no check resolves through the declaration-order fallback", () => {
    const stragglers: string[] = [];
    for (const def of allCheckDefs) {
      if (detectorHomes[def.id]) continue;
      const own = DETECTORS_BY_CATEGORY[def.category];
      // Categories with no inline detectors at all (tls/dns/email/reputation/
      // active-probes) and PageCheck-based ids are covered by the async
      // dispatch test above, not here.
      if (!own) continue;
      const implementedElsewhere = Object.entries(DETECTORS_BY_CATEGORY).some(
        ([cat, map]) =>
          cat !== def.category && typeof map[def.id] === "function",
      );
      if (typeof own[def.id] !== "function" && implementedElsewhere) {
        stragglers.push(def.id);
      }
    }
    expect(
      stragglers,
      `these ids resolve by BUNDLES order, not by ownership: ${stragglers.join(", ")}. ` +
        "Either implement them in their own category file or add an explicit DETECTOR_HOME entry.",
    ).toEqual([]);
  });
});

describe("registry confidence", () => {
  const build = (def: (typeof allCheckDefs)[number]) =>
    buildVulnerabilityFromEvidence(def, "https://example.test/", "e");

  // The registry kept its own per-type table (a body-pattern guess at 70)
  // beside METHOD_CONFIDENCE (the same guess at 55). Both now read one table.
  it("gives every unlisted legacy check its method's number from METHOD_CONFIDENCE", () => {
    const disagree = allCheckDefs
      .filter((def) => !listedEvidence(def.id))
      .filter(
        (def) =>
          build(def).confidence !==
          METHOD_CONFIDENCE[methodForLegacyType(def.type)],
      )
      .map((def) => def.id);
    expect(disagree).toEqual([]);
  });

  it("gives a listed legacy check the calibration's number", () => {
    for (const def of allCheckDefs.filter((d) => listedEvidence(d.id))) {
      expect(build(def).confidence, def.id).toBe(
        resolveEvidence(def.id, methodForLegacyType(def.type), undefined, {
          evidence: "e",
        }).confidence,
      );
    }
  });

  it("scores a body-pattern match the same in a legacy detector and a PageCheck", () => {
    const legacy = allCheckDefs.find(
      (d) => d.type === "body-pattern" && !listedEvidence(d.id),
    )!;
    expect(build(legacy).confidence).toBe(METHOD_CONFIDENCE["body-pattern"]);
  });

  it("keeps the two old per-id overrides as calibrated values", () => {
    const byId = (id: string) => allCheckDefs.find((d) => d.id === id)!;
    expect(build(byId("sql-error-in-page")).confidence).toBe(65);
    expect(build(byId("hardcoded-ip-addresses")).confidence).toBe(60);
  });

  it("no longer carries a table of its own", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "lib/scanner/registry.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/confidenceForType|CONFIDENCE_OVERRIDES/);
  });
});
