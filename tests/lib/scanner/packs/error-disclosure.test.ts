import { describe, expect, it } from "vitest";
import {
  ERROR_DISCLOSURE_PATTERNS,
  pack,
} from "@/lib/scanner/packs/error-disclosure";
import type { ProbeResponse } from "@/lib/scanner/packs/types";
import { CLASS_RANGE } from "@/lib/scanner/evidence-class";
import { buildPageContext } from "@/lib/scanner/page-context";
import {
  CHECK_IDS,
  loadCorpus,
  runCase,
  type CorpusCase,
} from "../corpus/_harness";
import { SHAPES, assertLinear } from "../inventory/_assert-linear";

const checks = [...pack.pageChecks, ...pack.pathProbes];
const ids = checks.map((c) => c.id);

const corpus = loadCorpus().filter((c) => c.id.startsWith("error-disclosure/"));

describe("the error-disclosure pack", () => {
  it("declares 14 page checks and 3 path probes, once each", () => {
    expect(pack.pageChecks).toHaveLength(14);
    expect(pack.pathProbes).toHaveLength(3);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(CHECK_IDS.has(id), id).toBe(true);
  });

  it("leaves the other kinds empty", () => {
    expect(pack.tlsChecks).toEqual([]);
    expect(pack.dnsChecks).toEqual([]);
    expect(pack.referenced).toEqual([]);
  });

  it.each(checks.map((c) => [c.id, c] as const))(
    "%s carries a full write-up",
    (_id, check) => {
      expect(check.category).toBe("information-disclosure");
      // The evidence-class table makes every page check of high severity list
      // itself by id, so a hit that deserves more raises its own severity.
      expect(["info", "low", "medium"]).toContain(check.severity);
      const [low, high] = CLASS_RANGE[check.evidenceClass];
      if (check.confidence !== undefined) {
        expect(check.confidence).toBeGreaterThanOrEqual(low);
        expect(check.confidence).toBeLessThanOrEqual(high);
      }
      expect(check.evidenceNote?.endsWith(".")).toBe(true);
      expect(check.cwe).toMatch(/^CWE-\d+$/);
      expect(check.owasp).toMatch(/^A\d{2}:2021$/);
      expect(check.fixSteps.length).toBeGreaterThanOrEqual(2);
      expect(check.codeExamples.length).toBeGreaterThanOrEqual(1);
      expect(check.references.length).toBeGreaterThanOrEqual(2);
      for (const ref of check.references) expect(ref).toMatch(/^https:\/\//);
      const seo = check.seoDescription ?? "";
      expect(seo.length).toBeGreaterThanOrEqual(90);
      expect(seo.length).toBeLessThanOrEqual(150);
      const prose = [
        check.title,
        check.description,
        check.riskImpact,
        check.explanation,
        check.evidenceNote ?? "",
        seo,
        ...check.fixSteps,
      ].join("\n");
      expect(prose).not.toMatch(/[\u2014\u2013\u00b7]/);
    },
  );

  it("sends nothing but GET, quick for at most four probes", () => {
    for (const probe of pack.pathProbes) {
      expect(probe.method).toBe("GET");
      for (const path of probe.paths) expect(path).toMatch(/^\/[\w./-]+$/);
    }
    expect(pack.pathProbes.filter((p) => p.scanTier === "quick")).toHaveLength(
      1,
    );
  });
});

describe("the corpus cases", () => {
  it("gives every check a true positive and a look-alike", () => {
    for (const id of ids) {
      const named = (kind: string) =>
        corpus.some(
          (c) =>
            c.expect.kind === kind &&
            (kind === "true-positive"
              ? c.expect.mustFire.includes(id)
              : c.expect.mustNotFire === "*" ||
                c.expect.mustNotFire.includes(id)),
        );
      expect(named("true-positive"), `${id} true positive`).toBe(true);
      expect(named("look-alike"), `${id} look-alike`).toBe(true);
    }
  });

  // What each check's evidence has to name, so a finding says what was seen.
  const NAMES: Record<string, RegExp> = {
    "spring-whitelabel-error-page": /status 404, Not Found/,
    "tomcat-error-page-version": /Apache Tomcat 9\.0\.65/,
    "jetty-error-page-version": /Jetty 11\.0\.15/,
    "aspnet-error-page-version-line": /4\.0\.30319.*4\.8\.4682\.0/,
    "xdebug-error-table": /Warning.*\/var\/www\/html\/orders\.php/,
    "codeigniter-php-error-block": /controllers\/Orders\.php line 27/,
    "php-exception-trace-with-frames": /3 file frames.*quoted argument/,
    "dotnet-stack-trace-source-lines": /frames? with a source file and line/,
    "stack-frame-container-path": /\/(?:var\/task|app), /,
    "coldfusion-error-page": /detail\.cfm line 18/,
    "classic-asp-script-error":
      /800a000[0-9a-f].*\/shop\/(?:cart|total)\.asp line (?:88|41)/,
    "iis-detailed-error-page":
      /HTTP Error 404\.0 and the physical path D:\\Sites\\intranet\\orders\\nope/,
    "starlette-debug-page": /KeyError: 'id'/,
    "struts-problem-report": /Problem Report/,
    "laravel-ignition-health-check": /can_execute_commands: (?:true|false)/,
    "elmah-error-log-exposed": /ELMAH error log \(version 1\.2\.14706\)/,
    "aspnet-trace-viewer-exposed": /Application Trace viewer/,
  };

  it("names the thing seen in every finding", () => {
    const seen = new Set<string>();
    for (const c of corpus.filter((x) => x.expect.kind === "true-positive")) {
      for (const f of runCase(c).fired) {
        if (!ids.includes(f.checkId)) continue;
        seen.add(f.checkId);
        expect(f.evidence, `${c.id} ${f.checkId}`).toMatch(NAMES[f.checkId]!);
        // The probe kinds' firings carry no excerpt; the page kind's do.
        if (pack.pageChecks.some((p) => p.id === f.checkId))
          expect(f.excerpt, `${c.id} ${f.checkId} excerpt`).toBeTruthy();
      }
    }
    expect([...seen].sort()).toEqual([...ids].sort());
  });

  it("raises the Ignition finding to high only when it says commands can run", () => {
    const sev = (name: string) =>
      runCase(corpus.find((c) => c.id.endsWith(name)) as CorpusCase).fired.find(
        (f) => f.checkId === "laravel-ignition-health-check",
      )?.severity;
    expect(sev("ignition-health-check-open")).toBe("high");
    expect(sev("ignition-health-check-commands-off")).toBe("medium");
  });
});

const run = (body: string, check = pack.pageChecks[0]!) =>
  check.run(
    buildPageContext(
      "https://shop.example.test/x",
      new Headers({ "content-type": "text/html" }),
      body,
    ),
  );
const byId = (id: string) => pack.pageChecks.find((c) => c.id === id)!;

describe("what a page check ignores", () => {
  it("skips a page quoted inside a code element, however it is written", () => {
    const quoted = `<p>It prints:</p><code><h1>Whitelabel Error Page</h1><p>This application has no explicit mapping for /error</p></code>`;
    expect(run(quoted, byId("spring-whitelabel-error-page"))).toBeNull();
    const asLive = quoted.replace(/<\/?code>/g, "");
    expect(run(asLive, byId("spring-whitelabel-error-page"))).not.toBeNull();
  });

  it("reads a yellow screen's code-then-pre trace but not a docs pre-then-code one", () => {
    const frame =
      "   Orders._Default.Page_Load(Object sender, EventArgs e) in C:\\inetpub\\Orders\\Default.aspx.cs:14";
    const check = byId("dotnet-stack-trace-source-lines");
    expect(run(`<code><pre>\n${frame}\n</pre></code>`, check)).not.toBeNull();
    expect(run(`<pre><code>\n${frame}\n</code></pre>`, check)).toBeNull();
  });

  it("wants a second backtrace frame or the main line for PHP", () => {
    const check = byId("php-exception-trace-with-frames");
    expect(run("#0 /var/www/a.php(3): run()", check)).toBeNull();
    expect(run("#0 /var/www/a.php(3): run()\n#1 {main}", check)).not.toBeNull();
  });

  it("does not call a Lambda path in a sentence a stack frame", () => {
    const check = byId("stack-frame-container-path");
    expect(
      run("The code is in /var/task/src/orders.js:44:19.", check),
    ).toBeNull();
    expect(
      run("at handler (/var/task/src/orders.js:44:19)", check),
    ).not.toBeNull();
  });
});

const probe = (id: string) => pack.pathProbes.find((p) => p.id === id)!;
const answer = (
  status: number,
  body: string,
  type = "application/json",
): ProbeResponse => ({
  url: "https://www.example.test/x",
  status,
  headers: new Headers({ "content-type": type }),
  bytes: new TextEncoder().encode(body),
  body,
});

describe("what a path probe reads", () => {
  const ignition = probe("laravel-ignition-health-check");

  it("needs a 200 and a boolean can_execute_commands", () => {
    expect(
      ignition.verify(answer(404, '{"can_execute_commands":true}'), null),
    ).toBeNull();
    expect(ignition.verify(answer(200, "not json"), null)).toBeNull();
    expect(ignition.verify(answer(200, "null"), null)).toBeNull();
    expect(
      ignition.verify(answer(200, '{"can_execute_commands":"yes"}'), null),
    ).toBeNull();
    expect(ignition.verify(answer(200, "[]"), null)).toBeNull();
    expect(
      ignition.verify(answer(200, '{"can_execute_commands":true}'), null)
        ?.severity,
    ).toBe("high");
  });

  it("wants ELMAH's name and its Error Log heading on a 200", () => {
    const elmah = probe("elmah-error-log-exposed");
    const page = "<h1>Error Log for / on WEB01</h1><p>Powered by ELMAH</p>";
    expect(elmah.verify(answer(200, page, "text/html"), null)).not.toBeNull();
    expect(elmah.verify(answer(403, page, "text/html"), null)).toBeNull();
    expect(
      elmah.verify(answer(200, "Error Log for us", "text/html"), null),
    ).toBeNull();
  });

  it("wants both trace.axd markers on a 200", () => {
    const trace = probe("aspnet-trace-viewer-exposed");
    const page =
      "<h1>Application Trace</h1><h2>Requests to this Application</h2>";
    expect(trace.verify(answer(200, page, "text/html"), null)).not.toBeNull();
    expect(
      trace.verify(
        answer(200, "<h1>Application Trace</h1>", "text/html"),
        null,
      ),
    ).toBeNull();
    expect(trace.verify(answer(401, page, "text/html"), null)).toBeNull();
  });
});

describe("linear time on a hostile page", () => {
  it.each(Object.entries(ERROR_DISCLOSURE_PATTERNS))(
    "%s stays linear",
    (_name, re) => {
      assertLinear(re);
    },
  );

  const N = 262_144;
  const rep = (unit: string) => unit.repeat(Math.ceil(N / unit.length));
  const hostile: Record<string, string> = {
    whitelabel: rep("<h1>Whitelabel Error Page</h1> "),
    tomcat: rep("HTTP Status 404 <h3>Apache Tomcat/9.0.6"),
    jetty: rep("HTTP ERROR 404 Powered by Jetty:// 1."),
    aspnet: rep("Microsoft .NET Framework Version:4."),
    xdebug: rep("<table class='xdebug-error "),
    codeigniter: rep("<h4>A PHP Error was encountered</h4><p>Filename: "),
    php: rep("#0 /a/b.php(1): A\\"),
    dotnet: rep("a.b(c) in C:\\a\\b.cs:"),
    container: rep("at x (/app/a.js:1:"),
    python: rep('File "/app/a.py'),
    coldfusion: rep(
      "Error Occurred While Processing Request The error occurred in a.cf",
    ),
    asp: rep("Microsoft VBScript runtime error '800a000d' /a.asp"),
    iis: rep("<h4>Detailed Error Information:</h4><th>Physical Path</th><td>"),
    starlette: rep("<title>Starlette Debugger</title> "),
    struts: rep("<title>Struts Problem Report</title> "),
    unclosedCode: rep("<code><pre>"),
    ...SHAPES,
  };

  it.each(Object.entries(hostile))("every page check, on %s", (_name, body) => {
    // The first read pays for stripping quoted examples, once per body.
    const warm = performance.now();
    run(body, pack.pageChecks[0]!);
    expect(performance.now() - warm).toBeLessThan(4000);
    for (const check of pack.pageChecks) {
      const started = performance.now();
      run(body, check);
      // A backtracking pattern takes minutes here; a healthy one takes tens of ms.
      expect(performance.now() - started, check.id).toBeLessThan(1500);
    }
  });
});
