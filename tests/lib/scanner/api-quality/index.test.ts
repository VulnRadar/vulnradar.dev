/**
 * The pass's requests: every one through the probe runner and inside what it
 * declares (the baseline, at most four document paths, at most five
 * operations), GET only, the active items only when named, and a report that
 * never touches the security grade.
 */
import { describe, expect, it, vi } from "vitest";

const directFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/safe-fetch")>()),
  safeFetch: (...args: unknown[]) => {
    directFetch(...args);
    throw new Error("the pass must not fetch outside the probe runner");
  },
}));

// The active items run only inside a server proof, whose own suite is
// tests/lib/domains/proven-target-pin.test.ts. Here a proof is one object and
// anything else is no proof.
const h = vi.hoisted(() => ({ proof: { host: "api.example.test" } }));
vi.mock("@/lib/domains/target-proof", () => ({
  onProvenTarget: (proof: unknown, _url: string, fn: () => unknown) =>
    proof === h.proof ? fn() : null,
  hasProofFor: (proof: unknown) => proof === h.proof,
}));

const {
  buildApiQuality,
  collectApiEvidence,
  finishApiQuality,
  startApiQuality,
  wantsApiQuality,
} = await import("@/lib/scanner/api-quality");
const { OPENAPI_WELL_KNOWN_PATHS, MAX_MATCHED_OPERATIONS } =
  await import("@/lib/scanner/api-quality/openapi-match");
const { scoreFindings } = await import("@/lib/scanner/score-findings");
const { buildVulnerabilityFromEvidence, getCheckDef } =
  await import("@/lib/scanner/registry");
type ProbeRequestSpec = import("@/lib/scanner/probe-runner").ProbeRequestSpec;
type RawRequest = import("@/lib/scanner/active-probes/api-methods").RawRequest;

const URL_ = "https://api.example.test/v1/widgets";

function probeAnswer(
  url: string,
  status: number,
  headers: Record<string, string>,
  body: string,
) {
  return {
    url,
    status,
    headers: new Headers(headers),
    bytes: new TextEncoder().encode(body),
    body,
  };
}

/** Ten parameterless public GETs: more than the pass may ask for. */
const DOC = JSON.stringify({
  openapi: "3.0.3",
  info: { title: "T", version: "1" },
  paths: Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [
      `/v1/op${i}`,
      {
        get: { responses: { "200": { content: { "application/json": {} } } } },
      },
    ]),
  ),
});

function recorder(docAt: string | null = "/openapi.json") {
  const specs: ProbeRequestSpec[] = [];
  const fetch = async (spec: ProbeRequestSpec) => {
    specs.push(spec);
    const path = new URL(spec.url).pathname;
    if (docAt && path === docAt)
      return probeAnswer(
        spec.url,
        200,
        { "content-type": "application/json" },
        DOC,
      );
    if (/^\/v1\/op\d$/.test(path))
      return probeAnswer(
        spec.url,
        200,
        { "content-type": "application/json" },
        `{"op":"${path}"}`,
      );
    return probeAnswer(
      spec.url,
      404,
      { "content-type": "application/problem+json" },
      '{"title":"Not Found"}',
    );
  };
  return { specs, fetch };
}

const main = {
  url: URL_,
  status: 401,
  headers: new Headers({ "www-authenticate": "Bearer" }),
  body: "",
};

describe("which scans get the report", () => {
  it("only an API type at high confidence, a chosen type counting as high", () => {
    for (const type of [
      "rest-api",
      "graphql",
      "openapi-api",
      "grpc-web",
    ] as const) {
      expect(wantsApiQuality({ type, label: "high" }), type).toBe(true);
      expect(wantsApiQuality({ type, label: "medium" }), type).toBe(false);
    }
    expect(wantsApiQuality({ type: "website", label: "high" })).toBe(false);
    expect(wantsApiQuality(undefined)).toBe(false);
  });

  it("starts nothing for a website", async () => {
    const { specs, fetch } = recorder();
    const r = await startApiQuality({
      target: { type: "website", label: "high" },
      url: URL_,
      main,
      scanners: null,
      tier: "quick",
      timeoutMs: 5000,
      fetch,
    });
    expect(r).toBeNull();
    expect(specs).toHaveLength(0);
  });
});

describe("the request budget", () => {
  it("sends only the declared GETs, through the runner", async () => {
    const { specs, fetch } = recorder(null);
    const send = vi.fn();
    const evidence = await collectApiEvidence({
      url: URL_,
      targetType: "rest-api",
      main,
      scanners: null,
      tier: "quick",
      deadlineAt: Date.now() + 5000,
      fetch,
      send,
    });
    expect(directFetch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(
      specs.every((s) => s.url.startsWith("https://api.example.test/")),
    ).toBe(true);
    // Two baseline paths (beside the page and at the root) and the four
    // well-known document paths; no document, so no operation.
    expect(specs).toHaveLength(2 + OPENAPI_WELL_KNOWN_PATHS.length);
    for (const p of OPENAPI_WELL_KNOWN_PATHS)
      expect(specs.map((s) => new URL(s.url).pathname)).toContain(p);
    expect(evidence.openapi.document).toBeNull();
    expect(evidence.notFound?.status).toBe(404);
  });

  it("asks for at most five operations once a document is found", async () => {
    const { specs, fetch } = recorder();
    const evidence = await collectApiEvidence({
      url: URL_,
      targetType: "rest-api",
      main,
      scanners: null,
      tier: "quick",
      deadlineAt: Date.now() + 5000,
      fetch,
    });
    const ops = specs.filter((s) => /\/v1\/op\d$/.test(s.url));
    expect(ops).toHaveLength(MAX_MATCHED_OPERATIONS);
    expect(specs.length).toBeLessThanOrEqual(
      2 + OPENAPI_WELL_KNOWN_PATHS.length + MAX_MATCHED_OPERATIONS,
    );
    expect(evidence.openapi.matches.every((m) => m.matches)).toBe(true);
  });

  it("asks only the address a Link header names, and nothing when the scanned answer is the document", async () => {
    const named = recorder("/specs/api.json");
    await collectApiEvidence({
      url: URL_,
      targetType: "rest-api",
      main: {
        ...main,
        headers: new Headers({ link: '</specs/api.json>; rel="service-desc"' }),
      },
      scanners: null,
      tier: "quick",
      deadlineAt: Date.now() + 5000,
      fetch: named.fetch,
    });
    const asked = named.specs.map((s) => new URL(s.url).pathname);
    expect(asked).toContain("/specs/api.json");
    for (const p of OPENAPI_WELL_KNOWN_PATHS) expect(asked).not.toContain(p);

    const own = recorder(null);
    const evidence = await collectApiEvidence({
      url: "https://api.example.test/openapi.json",
      targetType: "openapi-api",
      main: {
        url: "https://api.example.test/openapi.json",
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        body: DOC,
      },
      scanners: null,
      tier: "quick",
      deadlineAt: Date.now() + 5000,
      fetch: own.fetch,
    });
    expect(evidence.openapi.document).not.toBeNull();
    expect(
      own.specs
        .map((s) => new URL(s.url).pathname)
        .filter((p) => OPENAPI_WELL_KNOWN_PATHS.includes(p as never)),
    ).toEqual([]);
  });

  it("stops at the first 429, like every runner request", async () => {
    const specs: ProbeRequestSpec[] = [];
    const evidence = await collectApiEvidence({
      url: URL_,
      targetType: "rest-api",
      main,
      scanners: null,
      tier: "quick",
      deadlineAt: Date.now() + 5000,
      fetch: async (spec) => {
        specs.push(spec);
        return probeAnswer(spec.url, 429, { "retry-after": "60" }, "");
      },
    });
    expect(evidence.notFound).toBeNull();
    expect(evidence.openapi.stoppedBy).toBe("rate-limited");
    expect(specs.length).toBeLessThan(2 + OPENAPI_WELL_KNOWN_PATHS.length);
  });

  it("asks for nothing about OpenAPI on a GraphQL endpoint", async () => {
    const { specs, fetch } = recorder();
    await collectApiEvidence({
      url: "https://api.example.test/graphql",
      targetType: "graphql",
      main,
      scanners: null,
      tier: "quick",
      deadlineAt: Date.now() + 5000,
      fetch,
    });
    expect(specs.map((s) => new URL(s.url).pathname)).not.toContain(
      "/openapi.json",
    );
  });
});

describe("the active items", () => {
  const send = vi.fn(async (req: RawRequest) => ({
    status: req.method === "POST" ? 400 : 204,
    headers: new Headers(
      req.method === "OPTIONS" ? { allow: "GET, OPTIONS" } : {},
    ),
    body:
      req.method === "POST"
        ? '{"errors":[{"message":"Query exceeds maximum depth of 8"}]}'
        : "",
  }));

  async function run(
    scanners: string[] | null,
    targetType: "rest-api" | "graphql" = "graphql",
    provenTarget: unknown = h.proof,
  ) {
    send.mockClear();
    const { fetch } = recorder();
    const evidence = await collectApiEvidence({
      url: URL_,
      targetType,
      main,
      scanners,
      tier: "quick",
      deadlineAt: Date.now() + 5000,
      fetch,
      send,
      provenTarget: provenTarget as never,
    });
    return evidence;
  }

  it("send nothing without the opt-in, the bare token included", async () => {
    for (const scanners of [
      null,
      ["active-probes"],
      ["active-probes:graphql"],
    ]) {
      const e = await run(scanners);
      expect(send).not.toHaveBeenCalled();
      expect(e.methods).toEqual({ selected: false });
      expect(e.graphqlDepth).toEqual({ selected: false });
    }
  });

  it("send one OPTIONS, one TRACE and one POST when named", async () => {
    const e = await run([
      "active-probes:api-methods",
      "active-probes:graphql-depth",
    ]);
    expect(send.mock.calls.map(([r]) => r.method).sort()).toEqual([
      "OPTIONS",
      "POST",
      "TRACE",
    ]);
    expect(e.methods).toMatchObject({
      selected: true,
      result: { allow: "GET, OPTIONS" },
    });
    expect(e.graphqlDepth).toMatchObject({
      selected: true,
      result: { verdict: "refused" },
    });
  });

  it("send nothing without a server proof, and report as not checked", async () => {
    const e = await run(
      [
        "active-probes:api-methods",
        "active-probes:graphql-depth",
        "active-probes:graphql",
      ],
      "graphql",
      null,
    );
    expect(send).not.toHaveBeenCalled();
    expect(e.methods).toEqual({ selected: false });
    expect(e.graphqlDepth).toEqual({ selected: false });
    expect(e.introspectionProbed).toBe(false);
    const items = buildApiQuality(e, new Set()).items;
    for (const id of [
      "api-quality-methods",
      "api-quality-graphql-depth",
      "api-quality-graphql-introspection",
    ]) {
      expect(items.find((i) => i.id === id)?.status, id).toBe("not_checked");
    }
  });

  it("sends the depth query only to a GraphQL endpoint", async () => {
    await run(["active-probes:graphql-depth"], "rest-api");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("the security grade", () => {
  it("is the same with and without the report", async () => {
    const vuln = (id: string) =>
      buildVulnerabilityFromEvidence(getCheckDef(id)!, URL_, `${id} evidence`);
    const findings = [
      vuln("cors-credentials-wildcard"),
      vuln("exposed-stack-trace"),
      vuln("hsts-missing"),
    ];
    const without = scoreFindings(findings, new Set());
    const { fetch } = recorder();
    const report = await finishApiQuality(
      startApiQuality({
        target: { type: "rest-api", label: "high" },
        url: URL_,
        main,
        scanners: null,
        tier: "quick",
        timeoutMs: 5000,
        fetch,
      }),
      findings,
    );
    expect(report?.items.find((i) => i.id === "api-quality-cors")?.status).toBe(
      "fail",
    );
    const withReport = scoreFindings(findings, new Set());
    expect(withReport).toEqual(without);
    expect(JSON.stringify(withReport)).not.toContain("apiQuality");
  });

  it("builds a versioned report with a grade and fourteen items", () => {
    const report = buildApiQuality(
      {
        url: URL_,
        targetType: "rest-api",
        main,
        notFound: null,
        openapi: { document: null, asked: [], matches: [], answers: [] },
        methods: { selected: false },
        graphqlDepth: { selected: false },
        introspectionProbed: false,
      },
      new Set(),
    );
    expect(report.version).toBe(1);
    expect(report.items).toHaveLength(14);
    expect(report.grade).not.toBeUndefined();
  });
});

describe("the findings the report reads", () => {
  it("counts a check that lost a dedupe merge, through alsoReportedBy", async () => {
    const evidence = {
      url: URL_,
      targetType: "rest-api" as const,
      main,
      notFound: null,
      openapi: { document: null, asked: [], matches: [], answers: [] },
      methods: { selected: false as const },
      graphqlDepth: { selected: false as const },
      introspectionProbed: false,
    };
    const report = await finishApiQuality(Promise.resolve(evidence), [
      { id: "unrelated-check-abc123", alsoReportedBy: ["exposed-stack-trace"] },
    ]);
    expect(
      report?.items.find((i) => i.id === "api-quality-verbose-errors"),
    ).toMatchObject({
      status: "fail",
      evidence: ["Error-disclosure findings: exposed-stack-trace."],
    });
  });
});

describe("failing open", () => {
  it("leaves the report out and logs once when the report cannot be built", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = Promise.resolve({
      url: URL_,
      targetType: "rest-api" as const,
      // Not a Headers: every item that reads it throws.
      main: { url: URL_, status: 200, headers: {} as Headers, body: "" },
      notFound: null,
      openapi: { document: null, asked: [], matches: [], answers: [] },
      methods: { selected: false as const },
      graphqlDepth: { selected: false as const },
      introspectionProbed: false,
    });
    await expect(finishApiQuality(broken, [])).resolves.toBeNull();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]?.[0])).toContain("API quality");
    errors.mockRestore();
  });

  it("gives up at its own time limit instead of holding the scan", async () => {
    vi.useFakeTimers();
    try {
      const pending = startApiQuality({
        target: { type: "rest-api", label: "high" },
        url: URL_,
        main,
        scanners: null,
        tier: "quick",
        timeoutMs: 100,
        fetch: () => new Promise(() => {}),
      });
      await vi.advanceTimersByTimeAsync(2000);
      await expect(pending).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
