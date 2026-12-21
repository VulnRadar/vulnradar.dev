import { describe, expect, it } from "vitest";
import {
  API_QUALITY_ITEMS,
  NEEDS_ACTIVE_PROBES,
  evaluateItems,
  type ApiAnswer,
  type ApiQualityContext,
} from "@/lib/scanner/api-quality/items";
import type { ApiQualityItemId } from "@/lib/scanner/api-quality/grade";
import { parseOpenApi } from "@/lib/scanner/api-quality/openapi-match";
import { ASYNC_CHECKS } from "@/lib/scanner/async-check-catalog";
import { getCheckDef } from "@/lib/scanner/registry";
import { CLASS_BASE } from "@/lib/scanner/evidence-class";
import { API_METHODS_ORIGIN } from "@/lib/scanner/active-probes/api-methods";

const URL_ = "https://api.example.test/v1/widgets";

function answer(
  status: number,
  headers: Record<string, string> = {},
  body = "",
  url = URL_,
): ApiAnswer {
  return { url, status, headers: new Headers(headers), body };
}

const JSON_TYPE = { "content-type": "application/json" };
const LIST = JSON.stringify([{ id: 1 }, { id: 2 }]);

function ctx(over: Partial<ApiQualityContext> = {}): ApiQualityContext {
  return {
    url: URL_,
    targetType: "rest-api",
    main: answer(200, JSON_TYPE, '{"status":"ok"}'),
    notFound: answer(
      404,
      { "content-type": "application/problem+json" },
      '{"title":"Not Found","status":404}',
      "https://api.example.test/v1/abc123",
    ),
    openapi: { document: null, asked: [], matches: [], answers: [] },
    methods: { selected: false },
    graphqlDepth: { selected: false },
    introspectionProbed: false,
    findingIds: new Set(),
    ...over,
  };
}

function item(id: ApiQualityItemId, c: ApiQualityContext) {
  const found = API_QUALITY_ITEMS.find((i) => i.id === id)!;
  return found.evaluate(c);
}

const PUBLIC_DOC = JSON.stringify({
  openapi: "3.0.3",
  info: { title: "Public", version: "1" },
  paths: { "/v1/widgets": { get: { responses: { "200": {} } } } },
});

const SECURED_DOC = JSON.stringify({
  openapi: "3.1.0",
  info: { title: "Secured", version: "1" },
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
  },
  security: [{ bearer: [] }],
  paths: {
    "/v1/widgets": { get: { responses: { "200": {} } } },
    "/v1/status": { get: { security: [], responses: { "200": {} } } },
  },
});

describe("every item", () => {
  it("is declared like a check: explanation, fix steps, primary references, evidence", () => {
    for (const i of API_QUALITY_ITEMS) {
      expect(i.title.length, i.id).toBeGreaterThan(0);
      expect(i.explanation.length, i.id).toBeGreaterThan(40);
      expect(i.fixSteps.length, i.id).toBeGreaterThan(0);
      expect(i.references.length, i.id).toBeGreaterThan(0);
      for (const r of i.references) expect(r, i.id).toMatch(/^https:\/\//);
      expect(i.evidenceNote, i.id).toBeTruthy();
      for (const text of [
        i.title,
        i.explanation,
        i.evidenceNote!,
        ...i.fixSteps,
      ])
        expect(text, i.id).not.toMatch(/[–—·]/);
    }
  });

  it("takes its confidence from its evidence class", () => {
    for (const r of evaluateItems(ctx())) {
      const declared = API_QUALITY_ITEMS.find((i) => i.id === r.id)!;
      expect(r.confidence).toBe(CLASS_BASE[declared.evidenceClass]);
      expect(["high", "medium", "low"]).toContain(r.label);
    }
  });

  it("says why whenever it was not checked or does not apply", () => {
    for (const r of evaluateItems(ctx({ main: null, notFound: null }))) {
      if (r.status === "not_checked" || r.status === "not_applicable")
        expect(r.why, r.id).toBeTruthy();
    }
  });
});

describe("authentication", () => {
  const id = "api-quality-authentication";

  it("passes on a 401 that names its scheme", () => {
    const v = item(
      id,
      ctx({ main: answer(401, { "www-authenticate": 'Bearer realm="api"' }) }),
    );
    expect(v.status).toBe("pass");
    expect(v.evidence[0]).toContain("Bearer");
  });

  it("warns on a 401 with no WWW-Authenticate", () => {
    expect(item(id, ctx({ main: answer(401) })).status).toBe("warn");
  });

  it("fails on a list of records handed to an anonymous caller", () => {
    expect(item(id, ctx({ main: answer(200, JSON_TYPE, LIST) })).status).toBe(
      "fail",
    );
  });

  it("only warns when the API's own document declares no security", () => {
    const document = parseOpenApi(
      PUBLIC_DOC,
      "https://api.example.test/openapi.json",
    );
    const v = item(
      id,
      ctx({
        main: answer(200, JSON_TYPE, LIST),
        openapi: { document, asked: [], matches: [], answers: [] },
      }),
    );
    expect(v.status).toBe("warn");
  });

  it("still fails when the document requires a credential for that path", () => {
    const document = parseOpenApi(
      SECURED_DOC,
      "https://api.example.test/openapi.json",
    );
    expect(
      item(
        id,
        ctx({
          main: answer(200, JSON_TYPE, LIST),
          openapi: { document, asked: [], matches: [], answers: [] },
        }),
      ).status,
    ).toBe("fail");
  });

  it("passes on a declared scheme when the scanned URL shows no data", () => {
    const document = parseOpenApi(
      SECURED_DOC,
      "https://api.example.test/openapi.json",
    );
    const v = item(
      id,
      ctx({ openapi: { document, asked: [], matches: [], answers: [] } }),
    );
    expect(v.status).toBe("pass");
    expect(v.evidence[0]).toContain("bearer (HTTP bearer)");
  });

  it("is not checked on a small JSON document that is not data", () => {
    expect(item(id, ctx()).status).toBe("not_checked");
  });
});

describe("rate limits", () => {
  const id = "api-quality-rate-limits";
  it("passes on the IETF fields", () => {
    expect(
      item(
        id,
        ctx({
          main: answer(200, { "ratelimit-policy": '"default";q=100;w=60' }),
        }),
      ).status,
    ).toBe("pass");
  });
  it("passes on X-RateLimit with a pointer to the standard", () => {
    const v = item(
      id,
      ctx({ main: answer(200, { "x-ratelimit-limit": "100" }) }),
    );
    expect(v.status).toBe("pass");
    expect(v.evidence[1]).toContain("IETF");
  });
  it("reads Retry-After on a 429", () => {
    expect(
      item(id, ctx({ main: answer(429, { "retry-after": "30" }) })).status,
    ).toBe("pass");
    expect(item(id, ctx({ main: answer(429) })).status).toBe("warn");
  });
  it("warns, never fails, when no answer has them", () => {
    const v = item(id, ctx());
    expect(v.status).toBe("warn");
    expect(v.evidence.join(" ")).toContain("429");
  });
});

describe("CORS", () => {
  const id = "api-quality-cors";
  it("fails on a wildcard with credentials", () => {
    expect(
      item(
        id,
        ctx({
          main: answer(200, {
            "access-control-allow-origin": "*",
            "access-control-allow-credentials": "true",
          }),
        }),
      ).status,
    ).toBe("fail");
  });
  it("fails on the credential findings by id", () => {
    for (const fid of [
      "cors-credentials-wildcard",
      ASYNC_CHECKS.arbitraryCorsOriginReflectionWithCredentials.checkId,
    ])
      expect(item(id, ctx({ findingIds: new Set([fid]) })).status).toBe("fail");
  });
  it("reads the active OPTIONS answer too", () => {
    expect(
      item(
        id,
        ctx({
          methods: {
            selected: true,
            result: {
              optionsStatus: 204,
              allow: null,
              allowOrigin: "*",
              allowCredentials: "true",
              traceStatus: 405,
              traceEchoes: false,
            },
          },
        }),
      ).status,
    ).toBe("fail");
  });
  it("passes a public wildcard without credentials and no header at all", () => {
    expect(
      item(
        id,
        ctx({ main: answer(200, { "access-control-allow-origin": "*" }) }),
      ).status,
    ).toBe("pass");
    expect(item(id, ctx()).status).toBe("pass");
  });
  it("warns on a reflected origin without credentials", () => {
    expect(
      item(id, ctx({ findingIds: new Set(["cors-origin-reflection"]) })).status,
    ).toBe("warn");
  });
  it("reads the made-up Origin copied into the OPTIONS answer", () => {
    const copied = (allowCredentials: string | null) =>
      ctx({
        methods: {
          selected: true,
          result: {
            optionsStatus: 204,
            allow: null,
            allowOrigin: API_METHODS_ORIGIN,
            allowCredentials,
            traceStatus: 405,
            traceEchoes: false,
          },
        },
      });
    expect(item(id, copied("true")).status).toBe("fail");
    expect(item(id, copied(null)).status).toBe("warn");
  });
});

describe("OpenAPI document", () => {
  const id = "api-quality-openapi";
  const document = parseOpenApi(
    SECURED_DOC,
    "https://api.example.test/openapi.json",
  );
  it("passes when every compared operation matches", () => {
    const v = item(
      id,
      ctx({
        openapi: {
          document,
          asked: [],
          answers: [],
          matches: [
            {
              path: "/v1/status",
              url: "/v1/status",
              status: 200,
              contentType: "application/json",
              matches: true,
              why: "answered 200 as declared",
            },
          ],
        },
      }),
    );
    expect(v.status).toBe("pass");
  });
  it("warns when an operation differs", () => {
    const v = item(
      id,
      ctx({
        openapi: {
          document,
          asked: [],
          answers: [],
          matches: [
            {
              path: "/v1/status",
              url: "/v1/status",
              status: 404,
              contentType: "text/html",
              matches: false,
              why: "answered 404, the document declares 2xx",
            },
          ],
        },
      }),
    );
    expect(v.status).toBe("warn");
    expect(v.evidence.join(" ")).toContain("1 of 1");
  });
  it("warns when none was found, unless the scan was stopped", () => {
    expect(
      item(
        id,
        ctx({
          openapi: {
            document: null,
            asked: ["https://api.example.test/openapi.json"],
            matches: [],
            answers: [],
          },
        }),
      ).status,
    ).toBe("warn");
    expect(
      item(
        id,
        ctx({
          openapi: {
            document: null,
            asked: [],
            matches: [],
            answers: [],
            stoppedBy: "rate-limited",
          },
        }),
      ).status,
    ).toBe("not_checked");
  });
  it("does not apply to GraphQL", () => {
    expect(item(id, ctx({ targetType: "graphql" })).status).toBe(
      "not_applicable",
    );
  });
});

describe("versioning", () => {
  const id = "api-quality-versioning";
  it("passes a version in the path, a header or a media type", () => {
    expect(item(id, ctx()).status).toBe("pass");
    const unversioned = "https://api.example.test/widgets";
    expect(
      item(
        id,
        ctx({
          url: unversioned,
          main: answer(200, { "api-version": "2024-01-01" }, "", unversioned),
        }),
      ).status,
    ).toBe("pass");
    expect(
      item(
        id,
        ctx({
          url: unversioned,
          main: answer(
            200,
            { "content-type": "application/vnd.acme.v2+json" },
            "",
            unversioned,
          ),
        }),
      ).status,
    ).toBe("pass");
  });
  it("warns when nothing names a version", () => {
    const unversioned = "https://api.example.test/widgets";
    expect(
      item(
        id,
        ctx({
          url: unversioned,
          main: answer(200, JSON_TYPE, "{}", unversioned),
          notFound: null,
        }),
      ).status,
    ).toBe("warn");
  });
  it("does not apply to GraphQL", () => {
    expect(item(id, ctx({ targetType: "graphql" })).status).toBe(
      "not_applicable",
    );
  });
});

describe("error format", () => {
  const id = "api-quality-error-format";
  const nf = (status: number, headers: Record<string, string>, body: string) =>
    ctx({ notFound: answer(status, headers, body) });
  it("passes problem+json and JSON with an error field", () => {
    expect(item(id, ctx()).status).toBe("pass");
    expect(item(id, nf(404, JSON_TYPE, '{"error":"not found"}')).status).toBe(
      "pass",
    );
  });
  it("warns on JSON without an error field and on an empty body", () => {
    expect(item(id, nf(404, JSON_TYPE, '{"x":1}')).status).toBe("warn");
    expect(item(id, nf(404, {}, "")).status).toBe("warn");
  });
  it("fails on an HTML error page", () => {
    expect(
      item(id, nf(404, { "content-type": "text/html" }, "<h1>Not Found</h1>"))
        .status,
    ).toBe("fail");
  });
  it("is not checked without a baseline", () => {
    expect(item(id, ctx({ notFound: null })).status).toBe("not_checked");
  });
});

describe("status codes", () => {
  const id = "api-quality-status-codes";
  it("passes a 404 for a missing path", () => {
    expect(item(id, ctx()).status).toBe("pass");
  });
  it("fails an error body served with 200", () => {
    expect(
      item(
        id,
        ctx({ notFound: answer(200, JSON_TYPE, '{"error":"no such route"}') }),
      ).status,
    ).toBe("fail");
    expect(
      item(
        id,
        ctx({
          main: answer(200, JSON_TYPE, '{"success":false,"message":"bad"}'),
        }),
      ).status,
    ).toBe("fail");
  });
  it("lets GraphQL report errors in a 200", () => {
    expect(
      item(
        id,
        ctx({
          targetType: "graphql",
          main: answer(200, JSON_TYPE, '{"errors":[{"message":"x"}]}'),
        }),
      ).status,
    ).toBe("pass");
  });
  it("warns on a catch-all 200, a redirect or a server error", () => {
    expect(
      item(id, ctx({ notFound: answer(200, JSON_TYPE, LIST) })).status,
    ).toBe("warn");
    expect(item(id, ctx({ notFound: answer(302) })).status).toBe("warn");
    expect(item(id, ctx({ notFound: answer(500) })).status).toBe("warn");
  });
});

describe("content type", () => {
  const id = "api-quality-content-type";
  it("passes JSON with nosniff", () => {
    expect(
      item(
        id,
        ctx({
          main: answer(
            200,
            { ...JSON_TYPE, "x-content-type-options": "nosniff" },
            "{}",
          ),
        }),
      ).status,
    ).toBe("pass");
  });
  it("warns without nosniff or with a charset other than UTF-8", () => {
    expect(item(id, ctx()).status).toBe("warn");
    expect(
      item(
        id,
        ctx({
          main: answer(
            200,
            {
              "content-type": "application/json; charset=iso-8859-1",
              "x-content-type-options": "nosniff",
            },
            "{}",
          ),
        }),
      ).status,
    ).toBe("warn");
  });
  it("fails JSON served as HTML", () => {
    expect(
      item(
        id,
        ctx({ main: answer(200, { "content-type": "text/html" }, "{}") }),
      ).status,
    ).toBe("fail");
  });
  it("is not checked when the answer is not JSON", () => {
    expect(
      item(
        id,
        ctx({ main: answer(200, { "content-type": "text/html" }, "<p>") }),
      ).status,
    ).toBe("not_checked");
  });
});

describe("pagination", () => {
  const id = "api-quality-pagination";
  it("passes a Link rel=next or a cursor field", () => {
    expect(
      item(
        id,
        ctx({
          main: answer(
            200,
            {
              link: '<https://api.example.test/v1/widgets?page=2>; rel="next"',
            },
            LIST,
          ),
        }),
      ).status,
    ).toBe("pass");
    expect(
      item(
        id,
        ctx({
          main: answer(
            200,
            JSON_TYPE,
            JSON.stringify({ data: [{ id: 1 }], next_cursor: "abc" }),
          ),
        }),
      ).status,
    ).toBe("pass");
  });
  it("warns on a list with no hint", () => {
    expect(item(id, ctx({ main: answer(200, JSON_TYPE, LIST) })).status).toBe(
      "warn",
    );
  });
  it("does not apply when nothing is a list", () => {
    expect(item(id, ctx()).status).toBe("not_applicable");
  });
});

describe("HTTPS", () => {
  const id = "api-quality-https";
  it("passes with HSTS", () => {
    expect(
      item(
        id,
        ctx({
          main: answer(200, {
            "strict-transport-security": "max-age=31536000",
          }),
        }),
      ).status,
    ).toBe("pass");
  });
  it("warns without HSTS or with max-age=0", () => {
    expect(item(id, ctx()).status).toBe("warn");
    expect(
      item(
        id,
        ctx({
          main: answer(200, { "strict-transport-security": "max-age=0" }),
        }),
      ).status,
    ).toBe("warn");
  });
  it("fails plain http and an http:// that does not redirect", () => {
    expect(
      item(id, ctx({ main: answer(200, {}, "", "http://api.example.test/v1") }))
        .status,
    ).toBe("fail");
    expect(
      item(
        id,
        ctx({
          findingIds: new Set(["tls-http-no-https-upgrade"]),
          main: answer(200, { "strict-transport-security": "max-age=1" }),
        }),
      ).status,
    ).toBe("fail");
  });
});

describe("verbose errors", () => {
  const id = "api-quality-verbose-errors";
  it("fails on the error-disclosure findings by id, which all exist", () => {
    for (const fid of [
      "api-verbose-error-internal-path",
      "exposed-stack-trace",
      "spring-whitelabel-error-page",
    ]) {
      expect(getCheckDef(fid), fid).toBeDefined();
      expect(item(id, ctx({ findingIds: new Set([fid]) })).status).toBe("fail");
    }
  });
  it("passes when none fired", () => {
    expect(item(id, ctx()).status).toBe("pass");
  });
});

describe("active items", () => {
  it("are not checked without the opt-in, and say why", () => {
    const g = ctx({ targetType: "graphql" });
    for (const id of [
      "api-quality-methods",
      "api-quality-graphql-depth",
      "api-quality-graphql-introspection",
    ] as const) {
      const v = item(id, g);
      expect(v.status, id).toBe("not_checked");
      expect(v.why, id).toBe(NEEDS_ACTIVE_PROBES);
    }
  });

  it("methods: fails an echo, warns on TRACE in Allow, passes otherwise", () => {
    const base = {
      optionsStatus: 204,
      allow: "GET, OPTIONS",
      allowOrigin: null,
      allowCredentials: null,
      traceStatus: 405,
      traceEchoes: false,
    };
    const run = (r: Partial<typeof base>) =>
      item(
        "api-quality-methods",
        ctx({ methods: { selected: true, result: { ...base, ...r } } }),
      ).status;
    expect(run({})).toBe("pass");
    expect(run({ allow: "GET, TRACE" })).toBe("warn");
    expect(run({ traceStatus: 200, traceEchoes: true })).toBe("fail");
    expect(
      item(
        "api-quality-methods",
        ctx({ methods: { selected: true, result: null } }),
      ).status,
    ).toBe("not_checked");
  });

  it("depth: passes a refusal, fails an answer, warns on silence, steps aside for persisted queries", () => {
    const run = (
      verdict: "refused" | "answered" | "no-limit-reported" | "persisted-only",
    ) =>
      item(
        "api-quality-graphql-depth",
        ctx({
          targetType: "graphql",
          graphqlDepth: {
            selected: true,
            result: { verdict, status: 400, detail: "x" },
          },
        }),
      ).status;
    expect(run("refused")).toBe("pass");
    expect(run("answered")).toBe("fail");
    expect(run("no-limit-reported")).toBe("warn");
    expect(run("persisted-only")).toBe("not_applicable");
  });

  it("introspection is read by id from the existing probe", () => {
    const g = { targetType: "graphql" as const, introspectionProbed: true };
    expect(item("api-quality-graphql-introspection", ctx(g)).status).toBe(
      "pass",
    );
    expect(
      item(
        "api-quality-graphql-introspection",
        ctx({
          ...g,
          findingIds: new Set([
            ASYNC_CHECKS.graphqlIntrospectionEnabled.checkId,
          ]),
        }),
      ).status,
    ).toBe("warn");
    expect(item("api-quality-graphql-introspection", ctx()).status).toBe(
      "not_applicable",
    );
  });
});
