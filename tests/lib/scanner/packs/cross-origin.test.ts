import { describe, expect, it } from "vitest";
import path from "node:path";
import { pack } from "@/lib/scanner/packs/cross-origin";
import { buildPageContext } from "@/lib/scanner/page-context";
import { runSyncChecks } from "@/lib/scanner/engine";
import { extractCheckId } from "@/lib/scanner/check-id";
import { describeResponse } from "@/lib/scanner/response-scope";
import { judgeCase, loadCorpus, runCase } from "../corpus/_harness";

const DIR = path.resolve(
  __dirname,
  "../../../fixtures/scanner-corpus/cross-origin",
);
const cases = loadCorpus(path.dirname(DIR)).filter((c) =>
  c.id.startsWith("cross-origin/"),
);
const ids = pack.pageChecks.map((c) => c.id);

function findings(caseId: string) {
  const c = cases.find((x) => x.id === `cross-origin/${caseId}`)!;
  const result = runSyncChecks(
    c.response.url,
    c.headers,
    c.body,
    null,
    undefined,
    undefined,
    describeResponse(c.response.status, c.headers, c.body),
  );
  return result.findings.filter((f) => ids.includes(extractCheckId(f.id)));
}

describe("cross-origin pack", () => {
  it("holds 5 page checks and nothing of the other kinds", () => {
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(pack.tlsChecks).toHaveLength(0);
    expect(pack.dnsChecks).toHaveLength(0);
    expect(pack.pathProbes).toHaveLength(0);
    expect(pack.referenced).toHaveLength(0);
  });

  it("gives every check its class, a reason, a CWE, references and a fix", () => {
    for (const c of pack.pageChecks) {
      expect(c.category, c.id).not.toBe("active-probes");
      expect(c.evidenceClass, c.id).toBeDefined();
      expect(c.evidenceNote?.length, c.id).toBeLessThanOrEqual(200);
      expect(c.cwe, c.id).toMatch(/^CWE-\d+$/);
      expect(c.owasp, c.id).toMatch(/^A\d\d:2021$/);
      expect(
        c.references.every((r) => r.startsWith("https://")),
        c.id,
      ).toBe(true);
      expect(c.fixSteps.length, c.id).toBeGreaterThan(0);
      expect(c.codeExamples.length, c.id).toBeGreaterThan(0);
      if (c.seoDescription) {
        expect(c.seoDescription.length, c.id).toBeGreaterThanOrEqual(90);
        expect(c.seoDescription.length, c.id).toBeLessThanOrEqual(150);
      }
      const copy = [
        c.title,
        c.description,
        c.riskImpact,
        c.explanation,
        c.evidenceNote,
        ...c.fixSteps,
      ].join(" ");
      expect(copy, c.id).not.toMatch(/[–—·]/);
    }
  });

  it("has a true positive and a look-alike case for every check", () => {
    for (const id of ids) {
      const named = (kind: string) =>
        cases.some(
          (c) =>
            c.expect.kind === kind &&
            (kind === "true-positive"
              ? c.expect.mustFire.includes(id)
              : c.expect.mustNotFire !== "*" &&
                c.expect.mustNotFire.includes(id)),
        );
      expect(named("true-positive"), id).toBe(true);
      expect(named("look-alike"), id).toBe(true);
    }
  });

  it.each(cases.map((c) => [c.id, c] as const))(
    "%s meets its expectations",
    (_id, c) => {
      expect(judgeCase(c, runCase(c), new Set(), new Set())).toEqual([]);
    },
  );

  it("names what it saw in the evidence", () => {
    const text = (id: string) =>
      findings(id)
        .map((f) => f.evidence)
        .join("\n");
    expect(text("message-origin-indexof")).toContain(
      'e.origin.indexOf("example.test"',
    );
    expect(text("message-origin-regex-unanchored")).toContain("partner");
    expect(text("message-data-innerhtml-no-origin")).toContain("innerHTML");
    expect(text("cors-credentials-http-origin")).toContain(
      "http://partner.example.test",
    );
    expect(text("cors-credentials-localhost-origin")).toContain(
      "http://localhost:3000",
    );
    const third = text("script-use-credentials-third-party");
    expect(third).toContain("2 third-party resources");
    expect(third).toContain("widgets.vendor-example.test/personalise.js");
  });

  it("rates the checks as written", () => {
    const sev = (id: string, check: string) =>
      findings(id).find((f) => extractCheckId(f.id) === check)?.severity;
    expect(
      sev("message-origin-indexof", "postmessage-origin-check-bypassable"),
    ).toBe("medium");
    expect(
      sev(
        "message-data-innerhtml-no-origin",
        "postmessage-data-to-sink-unchecked",
      ),
    ).toBe("high");
    expect(
      sev("cors-credentials-http-origin", "cors-credentials-cleartext-origin"),
    ).toBe("medium");
    expect(
      sev(
        "cors-credentials-localhost-origin",
        "cors-credentials-loopback-origin",
      ),
    ).toBe("low");
    expect(
      sev(
        "script-use-credentials-third-party",
        "crossorigin-use-credentials-third-party",
      ),
    ).toBe("info");
  });
});

describe("what the message checks read", () => {
  const run = (script: string, id: string) => {
    const ctx = buildPageContext(
      "https://www.example.test/",
      new Headers({ "content-type": "text/html" }),
      `<!doctype html><html><body><script>${script}</script></body></html>`,
    );
    return pack.pageChecks.find((c) => c.id === id)!.run(ctx);
  };
  const weak = (script: string) =>
    run(script, "postmessage-origin-check-bypassable");
  const sink = (script: string) =>
    run(script, "postmessage-data-to-sink-unchecked");

  it.each([
    'onmessage = function (e) { if (e.origin.includes("example.test")) go(e.data); }',
    'window.addEventListener("message", e => { if (e.origin.startsWith("https://example.test")) go(); })',
    'window.addEventListener("message", e => { if (e.origin.endsWith("example.test")) go(); })',
    'window.addEventListener("message", e => { if (!e.origin.match(/example\\.test/)) return; go(); })',
  ])("flags a bypassable origin test: %s", (script) => {
    expect(weak(script)).not.toBeNull();
  });

  it.each([
    'window.addEventListener("message", e => { if (e.origin.endsWith(".example.test")) go(); })',
    'window.addEventListener("message", e => { if (/^https:\\/\\/a\\.example\\.test$/.test(e.origin)) go(); })',
    'window.addEventListener("message", e => { if (e.origin.indexOf("example.test") > -1 && e.origin === "https://example.test") go(); })',
    'window.addEventListener("message", e => { if (e.origin.endsWith("https://example.test")) go(); })',
    'window.addEventListener("message", handler)',
  ])("stays quiet on a sound or unseen test: %s", (script) => {
    expect(weak(script)).toBeNull();
  });

  it("reads a sink only when the handler never looks at the sender", () => {
    expect(
      sink('addEventListener("message", (e) => { eval(e.data); })'),
    ).not.toBeNull();
    expect(
      sink(
        'addEventListener("message", (e) => { document.write(e.data.html); })',
      ),
    ).not.toBeNull();
    expect(
      sink(
        'addEventListener("message", (e) => { if (e.source !== frame.contentWindow) return; el.innerHTML = e.data; })',
      ),
    ).toBeNull();
    expect(
      sink(
        'addEventListener("message", (e) => { el.innerHTML = DOMPurify.sanitize(e.data); })',
      ),
    ).toBeNull();
  });
});

describe("the time the checks take on hostile script", () => {
  const unit = (s: string) => s.repeat(Math.ceil(262_144 / s.length));
  const shapes: Record<string, string> = {
    listenerRun: unit('addEventListener("message", function (e) {'),
    arrowRun: unit('addEventListener("message", (e) => '),
    originRun: unit("e.origin.indexOf('"),
    regexRun: unit("/a\\/"),
    dataRun: unit("e.data.x.y.z"),
    braceRun:
      'addEventListener("message", function (e) {' + "{".repeat(262_000),
    oneBigHandler:
      'addEventListener("message", function (e) {' + "x=1;".repeat(65_000),
  };

  it.each(Object.entries(shapes))("%s stays under the ceiling", (_n, body) => {
    const ctx = buildPageContext(
      "https://www.example.test/",
      new Headers({ "content-type": "text/html" }),
      `<script>${body}</script>`,
    );
    for (const check of pack.pageChecks) {
      let best = Infinity;
      for (let i = 0; i < 3; i++) {
        const started = performance.now();
        check.run(ctx);
        best = Math.min(best, performance.now() - started);
      }
      expect(best, check.id).toBeLessThan(250);
    }
  });
});
