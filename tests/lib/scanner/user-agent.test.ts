/**
 * The scanner's User-Agent strings. Every request that reaches a scan target
 * names the same product token, which is what lets a site owner allowlist or
 * recognise scan traffic with one rule, so these tests pin the token, the
 * shapes built around it, and the rule that no scanner module sets a
 * User-Agent without it. The call sites themselves are asserted in the suites
 * of the modules that make the requests.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { APP_NAME, APP_URL } from "@/lib/config/constants";
import {
  SCANNER_UA,
  SCANNER_UA_ACTIVE_PROBE,
  SCANNER_UA_AUTHENTICATED,
  SCANNER_UA_DISCOVERY,
  SCANNER_UA_PRODUCT,
} from "@/lib/scanner/user-agent";

describe("SCANNER_UA_PRODUCT", () => {
  it("is the app name and version 1.0, the token a site owner matches on", () => {
    expect(SCANNER_UA_PRODUCT).toBe(`${APP_NAME}/1.0`);
    expect(SCANNER_UA_PRODUCT).toBe("VulnRadar/1.0");
  });
});

describe("the variants built around it", () => {
  it("all contain the product token", () => {
    for (const ua of [
      SCANNER_UA,
      SCANNER_UA_AUTHENTICATED,
      SCANNER_UA_ACTIVE_PROBE,
      SCANNER_UA_DISCOVERY,
    ]) {
      expect(ua).toContain(SCANNER_UA_PRODUCT);
    }
  });

  it("keeps the Mozilla (compatible; ...) shape crawler allowlists expect, with the contact URL", () => {
    expect(SCANNER_UA).toBe(
      `Mozilla/5.0 (compatible; VulnRadar/1.0; +${APP_URL})`,
    );
  });

  it("says what an authenticated request is for", () => {
    expect(SCANNER_UA_AUTHENTICATED).toBe(
      "VulnRadar/1.0 (Security Scanner; Authenticated)",
    );
  });

  it("says what an active-probe request is for, with the contact URL", () => {
    expect(SCANNER_UA_ACTIVE_PROBE).toBe(
      `VulnRadar/1.0 (Security Scanner; Active Probe; +${APP_URL})`,
    );
  });

  it("keeps discovery's third-party sources on the bare compatible form", () => {
    expect(SCANNER_UA_DISCOVERY).toBe(
      "Mozilla/5.0 (compatible; VulnRadar/1.0)",
    );
  });

  it("are all different strings, because each says something different", () => {
    const all = [
      SCANNER_UA,
      SCANNER_UA_AUTHENTICATED,
      SCANNER_UA_ACTIVE_PROBE,
      SCANNER_UA_DISCOVERY,
    ];
    expect(new Set(all).size).toBe(all.length);
  });
});

// A repo-level guard: the call-site suites prove the requests that exist, this
// stops a new one from naming some other client. It reads the source because
// the thing it guards is what a future author types.
describe("no scanner module sets a User-Agent without the product token", () => {
  const root = path.resolve(__dirname, "../../../lib/scanner");
  // The AI verification probe is a request to the scanned site too, so it
  // answers to the same rule: one firewall rule on the token has to cover it.
  const aiRoot = path.resolve(__dirname, "../../../lib/ai");

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) return sourceFiles(full);
      return full.endsWith(".ts") ? [full] : [];
    });
  }

  // A header value is fine when it is one of the shared constants, an alias
  // of one (the active probes' USER_AGENT), the crawler's own token, or a
  // template that spells out `${APP_NAME}/1.0` itself.
  const ACCEPTED = [
    /^SCANNER_UA\w*$/,
    /^USER_AGENT$/,
    /^CRAWLER_UA$/,
    /\$\{APP_NAME\}\/1\.0/,
    /\$\{SCANNER_UA_PRODUCT\}/,
  ];

  it("finds the header in the files that build requests (the guard is looking at something)", () => {
    const withHeader = sourceFiles(root).filter((f) =>
      /["']User-Agent["']\s*:/.test(readFileSync(f, "utf8")),
    );
    expect(withHeader.length).toBeGreaterThanOrEqual(10);
  });

  it("holds for every User-Agent header under lib/scanner and lib/ai", () => {
    const offenders: string[] = [];
    for (const file of [...sourceFiles(root), ...sourceFiles(aiRoot)]) {
      const src = readFileSync(file, "utf8");
      for (const match of src.matchAll(/["']User-Agent["']\s*:\s*([^,\n]+)/g)) {
        // The value runs to the next comma or the end of the line. When the
        // header sits last in an inline object that takes the closing brace
        // with it, which is not part of the value.
        const value = match[1].trim().replace(/\s*\}+$/, "");
        if (!ACCEPTED.some((pattern) => pattern.test(value))) {
          offenders.push(
            `${path.relative(path.dirname(root), file)}: ${value}`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  // safeFetch adds no User-Agent of its own, so a call that passes none
  // reaches the target unnamed, and a site that refuses unidentified clients
  // answers it differently. The header check above cannot see that: there is
  // no header to read. A call whose options are built away from the call
  // names where, and why that is still the scanner's string.
  const HEADERS_BUILT_ELSEWHERE: Record<string, string> = {
    "scanner/active-probes/command-injection.ts: probeUrl, init, [hostname]":
      "init is buildProbeRequest's, which sets USER_AGENT",
    "scanner/active-probes/sqli-error-based.ts: probeUrl, init, [hostname]":
      "init is buildProbeRequest's, which sets USER_AGENT",
    "scanner/active-probes/ssti.ts: probeUrl, init, [hostname]":
      "init is buildProbeRequest's, which sets USER_AGENT",
    "scanner/active-probes/xss-canary.ts: probeUrl, init, [hostname]":
      "init is buildProbeRequest's, which sets USER_AGENT",
    'scanner/auth/browser-login.ts: form.action, { method: form.method, headers, body: form.method === "POST" ? body.toString() : undefined, signal: AbortSignal.timeout(timings.navTimeoutMs), }, [hostnameOf(origin)], session':
      "headers is built just above the call with SCANNER_UA_AUTHENTICATED",
    "scanner/probe-runner.ts: spec.url, { method: spec.method, headers, signal: AbortSignal.any([AbortSignal.timeout(PROBE_TIMEOUT_MS), signal]), }, spec.allowedHostnames":
      "headers is built just above the call with SCANNER_UA",
    "scanner/crawl-discovery.ts: url, init, [entryHostname], session":
      "pinnedFetch builds init with CRAWLER_UA",
    "scanner/crawl-discovery.ts: url, init, [entryHostname]":
      "pinnedFetch builds init with CRAWLER_UA",
  };

  /** The text between a call's parentheses, from the "(" at `open`. */
  function argumentsAt(src: string, open: number): string {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) return src.slice(open + 1, i);
    }
    return src.slice(open + 1);
  }

  it("holds for every safeFetch call under lib/scanner and lib/ai: each one passes a User-Agent", () => {
    const offenders: string[] = [];
    let calls = 0;
    for (const file of [...sourceFiles(root), ...sourceFiles(aiRoot)]) {
      const src = readFileSync(file, "utf8");
      for (const match of src.matchAll(/(?<!function )\bsafeFetch\(/g)) {
        calls++;
        const args = argumentsAt(src, match.index + match[0].length - 1)
          .replace(/\s+/g, " ")
          .trim()
          .replace(/,$/, "");
        if (
          /["']User-Agent["']\s*:|\bSCANNER_UA\b|FETCH_OPTS\.headers/.test(args)
        )
          continue;
        const key = `${path.relative(path.dirname(root), file).split(path.sep).join("/")}: ${args}`;
        if (!(key in HEADERS_BUILT_ELSEWHERE)) offenders.push(key);
      }
    }
    expect(calls).toBeGreaterThanOrEqual(20);
    expect(offenders).toEqual([]);
  });

  it("sees the verification probe's header, and it is the page fetch's own string", () => {
    const probe = readFileSync(path.join(aiRoot, "verify-probe.ts"), "utf8");
    expect(probe).toMatch(/["']User-Agent["']\s*:\s*SCANNER_UA\s*,/);
  });
});
