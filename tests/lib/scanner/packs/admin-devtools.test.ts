import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PATTERNS, pack } from "@/lib/scanner/packs/admin-devtools";
import { packChecks } from "@/lib/scanner/packs";
import {
  PROBE_BUDGET,
  runPathProbes,
  type ProbeFetch,
} from "@/lib/scanner/probe-runner";
import type { PathProbeCheck, ProbeResponse } from "@/lib/scanner/packs/types";
import { CLASS_RANGE } from "@/lib/scanner/evidence-class";
import { assertLinear } from "../inventory/_assert-linear";

/**
 * The admin and developer tools pack, check by check: what each one reads,
 * what it says it saw, and that the look-alikes stay quiet. The corpus cases
 * under tests/fixtures/scanner-corpus/admin-devtools are the single source
 * of the answers, so this file and the corpus cannot disagree about them.
 */

const checks = pack.pathProbes;
const byId = new Map(checks.map((c) => [c.id, c]));

const CASES_DIR = path.resolve(
  __dirname,
  "../../../fixtures/scanner-corpus/admin-devtools",
);

interface StoredAnswer {
  status: number;
  headers: Record<string, string>;
  body?: string;
}

interface Case {
  name: string;
  kind: "true-positive" | "look-alike";
  mustFire: string[];
  mustNotFire: string[] | "*";
  answers: Map<string, ProbeResponse>;
}

function toResponse(path: string, a: StoredAnswer): ProbeResponse {
  const body = a.body ?? "";
  return {
    url: `https://www.example.test${path}`,
    status: a.status,
    headers: new Headers(a.headers),
    bytes: new TextEncoder().encode(body),
    body,
  };
}

const cases: Case[] = readdirSync(CASES_DIR)
  .filter((d) => existsSync(path.join(CASES_DIR, d, "expect.json")))
  .sort()
  .map((name) => {
    const dir = path.join(CASES_DIR, name);
    const read = <T>(f: string): T =>
      JSON.parse(readFileSync(path.join(dir, f), "utf8")) as T;
    const expect = read<{
      kind: Case["kind"];
      mustFire: string[];
      mustNotFire: string[] | "*";
    }>("expect.json");
    const probes = read<Record<string, string>>("probes.json");
    return {
      name,
      ...expect,
      answers: new Map(
        Object.entries(probes).map(([p, file]) => [
          p,
          toResponse(p, read<StoredAnswer>(file)),
        ]),
      ),
    };
  });

/** A text only this check's evidence line says, so the line is proven to name what was seen. */
const EVIDENCE: Record<string, string> = {
  "actuator-env-readable": 'active profiles "prod"',
  "actuator-heapdump-readable": "the JVM heap dump header",
  "actuator-mappings-readable": "request-mapping table, 2 handlers",
  "actuator-configprops-readable": "1 property prefix",
  "actuator-loggers-readable": "1 logger set to DEBUG or TRACE",
  "jolokia-list-readable": "including java.lang, JMImplementation, Catalina",
  "laravel-telescope-dashboard-open": 'path "telescope"',
  "laravel-horizon-api-open": "status running, 8 processes, 42 jobs a minute",
  "laravel-ignition-health-check-open": "can_execute_commands",
  "rails-info-pages-exposed": "Rails",
  "werkzeug-console-reachable": "Werkzeug debugger console",
  "kibana-status-api-open": 'instance "kibana-1", version 8.11.1',
  "prometheus-targets-api-open": "2 scrape URLs",
  "jenkins-script-console-open": "X-Jenkins 2.426.1",
  "jenkins-api-anonymous-read": "job list",
  "traefik-api-open": "Traefik",
  "consul-agent-self-open": 'datacenter "dc1", Consul 1.17.1',
  "etcd-v2-keys-readable": "2 keys listed; X-Etcd-Index 112",
  "elasticsearch-cat-indices-open": "2 indices",
  "solr-admin-api-open": "1 core",
  "rabbitmq-management-api-open": 'cluster "rabbit@mq-1", RabbitMQ 3.12.8',
  "nginx-stub-status-exposed": "291 active connections, 31070465 requests",
  "haproxy-stats-page-exposed": "HAProxy statistics report",
  "vite-dev-server-exposed": "Vite's hot-reload client script",
  "webpack-dev-server-sockjs-exposed": "SockJS info document",
  "storybook-index-public": "2 entries",
  "docker-engine-api-exposed": "API 1.43, engine 24.0.7, linux",
  "node-inspector-exposed": "node.js/v18.19.0, protocol 1.1",
  "airflow-api-unauthenticated": "14 DAGs in total",
  "apache-server-info-exposed": "Apache/2.4.58 (Ubuntu)",
};

/** A query string is part of the request key in probes.json, so match on both forms. */
function answerFor(c: Case, check: PathProbeCheck, probe: string) {
  return c.answers.get(probe) ?? c.answers.get(probe.split("?")[0]!);
}

describe("the admin-devtools pack", () => {
  it("builds thirty path probes and nothing of the other kinds", () => {
    expect(checks).toHaveLength(30);
    expect(pack.pageChecks).toHaveLength(0);
    expect(pack.tlsChecks).toHaveLength(0);
    expect(pack.dnsChecks).toHaveLength(0);
    expect(pack.referenced).toHaveLength(0);
    expect(new Set(checks.map((c) => c.id)).size).toBe(30);
    expect(Object.keys(EVIDENCE).sort()).toEqual(
      checks.map((c) => c.id).sort(),
    );
  });

  it("declares every check in the registry the engine reads", () => {
    const ids = new Set(packChecks.map(({ check }) => check.id));
    for (const check of checks) expect(ids.has(check.id), check.id).toBe(true);
  });

  describe.each(checks)("$id", (check) => {
    it("is a kebab id with complete, plain copy", () => {
      expect(check.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)+$/);
      expect(check.category).not.toBe("active-probes");
      expect(check.fixSteps.length).toBeGreaterThanOrEqual(3);
      expect(check.codeExamples.length).toBeGreaterThanOrEqual(1);
      expect(check.references.length).toBeGreaterThanOrEqual(2);
      for (const ref of check.references) expect(ref).toMatch(/^https:\/\//);
      expect(check.cwe).toMatch(/^CWE-\d+$/);
      expect(check.owasp).toMatch(/^A\d{2}:2021$/);
      expect(check.seoDescription?.length).toBeGreaterThanOrEqual(90);
      expect(check.seoDescription?.length).toBeLessThanOrEqual(150);
      expect(check.evidenceNote?.length).toBeGreaterThan(30);
      const copy = [
        check.title,
        check.description,
        check.riskImpact,
        check.explanation,
        check.evidenceNote,
        check.seoDescription,
        ...check.fixSteps,
      ].join("\n");
      expect(copy).not.toMatch(/[–—·]/);
    });

    it("sends a GET or HEAD for fixed paths on the origin", () => {
      expect(["GET", "HEAD"]).toContain(check.method);
      for (const p of check.paths) expect(p).toMatch(/^\/[^\s]*$/);
      if (check.range)
        expect(check.range.end - check.range.start).toBeLessThanOrEqual(255);
    });

    it("keeps its confidence inside its class", () => {
      if (check.confidence === undefined) return;
      const [low, high] = CLASS_RANGE[check.evidenceClass];
      expect(check.confidence).toBeGreaterThanOrEqual(low);
      expect(check.confidence).toBeLessThanOrEqual(high);
    });

    it("fires on its true positives and names what it saw", () => {
      const own = cases.filter(
        (c) => c.kind === "true-positive" && c.mustFire.includes(check.id),
      );
      expect(own.length).toBeGreaterThanOrEqual(1);
      let sawEvidenceText = false;
      for (const c of own) {
        for (const probe of check.paths) {
          const response = answerFor(c, check, probe);
          if (!response) continue;
          const hit = check.verify(response, null);
          expect(hit, `${c.name} ${probe}`).not.toBeNull();
          expect(hit!.evidence).toContain(
            new URL(response.url).pathname.split("?")[0],
          );
          if (hit!.evidence.includes(EVIDENCE[check.id]!))
            sawEvidenceText = true;
        }
      }
      expect(sawEvidenceText, EVIDENCE[check.id]).toBe(true);
    });

    it("stays quiet on its look-alikes", () => {
      const own = cases.filter(
        (c) =>
          c.kind === "look-alike" &&
          (c.mustNotFire === "*" || c.mustNotFire.includes(check.id)),
      );
      expect(own.length).toBeGreaterThanOrEqual(1);
      for (const c of own) {
        for (const probe of check.paths) {
          const response = answerFor(c, check, probe);
          if (response)
            expect(
              check.verify(response, null),
              `${c.name} ${probe}`,
            ).toBeNull();
        }
      }
    });

    it("ignores a login wall, a missing page and an empty answer", () => {
      const answer = (status: number, type: string, body: string) =>
        toResponse(check.paths[0]!, {
          status,
          headers: { "content-type": type },
          body,
        });
      for (const response of [
        answer(401, "application/json", '{"error":"Unauthorized"}'),
        answer(403, "text/html", "<h1>Forbidden</h1>"),
        answer(404, "text/html", "<h1>Not found</h1>"),
        answer(200, "text/html", "<!doctype html><html><body></body></html>"),
        answer(200, "application/json", "{}"),
        answer(200, "text/plain", ""),
      ])
        expect(check.verify(response, null)).toBeNull();
    });

    it("reads an adversarial body in linear time", () => {
      const subjects = [
        "a".repeat(32768),
        "{".repeat(32768),
        '{"contexts":{"a":{"beans":{'.repeat(1200),
        "<title>".repeat(4096),
        "Active connections: 1\n".repeat(1400),
        `[${'{"index":"x"},'.repeat(2000)}`,
        " ".repeat(32768),
      ];
      for (const body of subjects) {
        const response = toResponse(check.paths[0]!, {
          status: 200,
          headers: { "content-type": "text/plain" },
          body,
        });
        const run = () => {
          const started = performance.now();
          check.verify(response, null);
          return performance.now() - started;
        };
        const elapsed = Math.min(run(), run());
        expect(elapsed, `${check.id} on ${body.slice(0, 20)}`).toBeLessThan(
          100,
        );
      }
    });
  });
});

describe("severity that follows the hit", () => {
  it("reports Ignition's health check as critical only when commands can run", () => {
    const check = byId.get("laravel-ignition-health-check-open")!;
    const say = (value: boolean) =>
      check.verify(
        toResponse("/_ignition/health-check", {
          status: 200,
          headers: { "content-type": "application/json" },
          body: `{"can_execute_commands":${value}}`,
        }),
        null,
      );
    expect(say(true)?.severity).toBe("critical");
    expect(say(false)?.severity).toBeUndefined();
    expect(check.severity).toBe("medium");
  });

  it("reports the Werkzeug console as critical only when it is already trusted", () => {
    const check = byId.get("werkzeug-console-reachable")!;
    const page = (trusted: boolean) =>
      toResponse("/console", {
        status: 200,
        headers: { "content-type": "text/html" },
        body: `<title>Console // Werkzeug Debugger</title><script>var CONSOLE_MODE = true, EVALEX = true, EVALEX_TRUSTED = ${trusted};</script>`,
      });
    expect(check.verify(page(true), null)?.severity).toBe("critical");
    expect(check.verify(page(false), null)?.severity).toBeUndefined();
  });

  it("accepts a gzip stream only when it is named as a heap dump", () => {
    const check = byId.get("actuator-heapdump-readable")!;
    const gz = (disposition: string | null): ProbeResponse => ({
      url: "https://www.example.test/heapdump",
      status: 200,
      headers: new Headers(
        disposition ? { "content-disposition": disposition } : {},
      ),
      bytes: new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0]),
      body: "",
    });
    expect(
      check.verify(gz('attachment; filename="heapdump.hprof.gz"'), null),
    ).not.toBeNull();
    expect(check.verify(gz(null), null)).toBeNull();
    expect(check.verify(gz('attachment; filename="logs.gz"'), null)).toBeNull();
  });

  it("does not take the heap dump header from the middle of a page", () => {
    const check = byId.get("actuator-heapdump-readable")!;
    const body = " JAVA PROFILE 1.0.2\u0000";
    expect(
      check.verify(
        {
          url: "https://www.example.test/heapdump",
          status: 200,
          headers: new Headers(),
          bytes: new TextEncoder().encode(body),
          body,
        },
        null,
      ),
    ).toBeNull();
  });
});

describe("the pack through the probe runner", () => {
  const origin = "https://www.example.test/";
  const answer = (status: number, type: string, body: string) =>
    ({
      url: origin,
      status,
      headers: new Headers({ "content-type": type }),
      bytes: new TextEncoder().encode(body),
      body,
    }) satisfies ProbeResponse;

  async function run(
    tier: "quick" | "deep",
    respond: (url: string) => ProbeResponse,
  ) {
    const sent: { method: string; url: string; range?: unknown }[] = [];
    const fetch: ProbeFetch = async (spec) => {
      sent.push({ method: spec.method, url: spec.url, range: spec.range });
      return respond(spec.url);
    };
    const result = await runPathProbes({
      scannedUrl: origin,
      tier,
      baseline: null,
      checks,
      fetch,
    });
    return { sent, result };
  }

  it("sends only GET and HEAD, no body and no credential", async () => {
    const { sent } = await run("deep", () => answer(404, "text/plain", ""));
    expect(sent.length).toBeGreaterThan(30);
    for (const request of sent)
      expect(["GET", "HEAD"]).toContain(request.method);
    expect(new Set(sent.map((s) => new URL(s.url).origin))).toEqual(
      new Set(["https://www.example.test"]),
    );
  });

  it("asks for at most four checks in a quick scan and stays under both budgets", async () => {
    expect(
      checks.filter((c) => c.scanTier === "quick").length,
    ).toBeLessThanOrEqual(4);
    const quick = await run("quick", () => answer(404, "text/plain", ""));
    const deep = await run("deep", () => answer(404, "text/plain", ""));
    expect(quick.sent.length).toBeLessThanOrEqual(8);
    expect(quick.sent.length).toBeLessThan(PROBE_BUDGET.quick);
    expect(deep.sent.length).toBeLessThanOrEqual(40);
    expect(deep.sent.length).toBeLessThan(PROBE_BUDGET.deep);
  });

  it("reads only the first bytes of a heap dump", async () => {
    const { sent } = await run("quick", () => answer(404, "text/plain", ""));
    const dumps = sent.filter((s) => s.url.includes("heapdump"));
    expect(dumps).toHaveLength(2);
    for (const d of dumps) expect(d.range).toEqual({ start: 0, end: 63 });
  });

  it("reports nothing on a site that answers every path with its app shell", async () => {
    const shell = answer(
      200,
      "text/html; charset=utf-8",
      '<!doctype html><html><head><title>App</title></head><body><div id="root"></div></body></html>',
    );
    const { result } = await run("deep", () => shell);
    expect(result.findings).toEqual([]);
  });

  it("reports nothing on a site that answers every path with a login wall", async () => {
    const { result } = await run("deep", () =>
      answer(401, "application/json", '{"error":"Unauthorized"}'),
    );
    expect(result.findings).toEqual([]);
  });

  it("turns a recorded answer into a finding with its class, CWE and OWASP", async () => {
    const { result } = await run("deep", (url) =>
      new URL(url).pathname === "/actuator/env"
        ? answer(
            200,
            "application/json",
            '{"activeProfiles":[],"propertySources":[{"name":"systemProperties","properties":{}}]}',
          )
        : answer(404, "text/plain", ""),
    );
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      severity: "high",
      cwe: "CWE-200",
      owasp: "A05:2021",
      detectionMethod: "network-probe",
    });
    expect(result.findings[0]!.id.split("--")[0]).toBe("actuator-env-readable");
  });
});

describe("the patterns", () => {
  it.each(Object.entries(PATTERNS))(
    "%s runs in linear time",
    (_name, regex) => {
      assertLinear(regex);
    },
  );
});
