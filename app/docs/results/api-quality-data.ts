import {
  API_QUALITY_WEIGHTS,
  GRADE_THRESHOLDS,
  type ApiQualityItemId,
} from "@/lib/scanner/api-quality/grade";
import type { ActiveProbeId } from "@/lib/scanner/active-probe-catalog";
import { GRAPHQL_PROBE_DEPTH } from "@/lib/scanner/active-probes/graphql-depth";

/**
 * The API quality part of /docs/results: the item table and the letter table,
 * with the weights and the letters read from lib/scanner/api-quality/grade.ts.
 * tests/app/docs/results-claims.test.ts holds every row to the items in
 * lib/scanner/api-quality/items.ts, and the prose around them to the grader,
 * so an item or a rule that changes changes the page or fails the test.
 */

interface ItemDoc {
  /** The item's title, as the result shows it. */
  name: string;
  looksAt: string;
  passes: string;
  /** The active probe that answers it, when it needs one. */
  probe?: ActiveProbeId;
}

export const API_QUALITY_ITEM_DOCS: Readonly<
  Record<ApiQualityItemId, ItemDoc>
> = {
  "api-quality-authentication": {
    name: "Authentication",
    looksAt:
      "The scanned answer, asked for with no credential, and the OpenAPI document's security schemes.",
    passes:
      "A 401 or 403 that names its scheme in WWW-Authenticate. A list of records handed to an anonymous caller fails, or warns when the API's own document says it is public.",
  },
  "api-quality-https": {
    name: "HTTPS only",
    looksAt:
      "The scanned address, its Strict-Transport-Security header, and the transport check that asks for http://.",
    passes:
      "HTTPS with HSTS. Plain HTTP, or http:// answering without a redirect, fails.",
  },
  "api-quality-cors": {
    name: "CORS policy",
    looksAt:
      "Access-Control-Allow-Origin on the answers, and the CORS findings by id.",
    passes:
      "No header, or a wildcard without credentials. Any origin allowed with credentials fails.",
  },
  "api-quality-verbose-errors": {
    name: "Verbose errors",
    looksAt:
      "The scan's error-disclosure and stack-trace findings, by id. It never detects anything a second time.",
    passes: "None of them fired.",
  },
  "api-quality-rate-limits": {
    name: "Rate limit headers",
    looksAt: "The headers of every answer the scan holds.",
    passes:
      "RateLimit or RateLimit-Policy, X-RateLimit-*, or Retry-After on a 429. None is a warning, never a fail.",
  },
  "api-quality-error-format": {
    name: "Error format",
    looksAt: "The answer to a path that cannot exist.",
    passes:
      "application/problem+json, or JSON with an error field. HTML from a JSON API fails.",
  },
  "api-quality-status-codes": {
    name: "Status codes",
    looksAt: "The scanned answer and the answer to a path that cannot exist.",
    passes:
      "Errors with an error status and an unknown path with 404. An error body sent with 200 fails.",
  },
  "api-quality-content-type": {
    name: "Content type",
    looksAt: "The scanned answer's headers and body.",
    passes:
      "JSON served as application/json or a +json type, with X-Content-Type-Options: nosniff.",
  },
  "api-quality-versioning": {
    name: "Versioning",
    looksAt:
      "The address, the OpenAPI document's servers, and version headers and media types.",
    passes: "A version in the path (/v1), a header or the media type.",
  },
  "api-quality-pagination": {
    name: "Pagination",
    looksAt: "Every list of records the scan holds.",
    passes:
      "A Link header with rel=next, or a next, cursor or page field. Not applicable when no answer is a list.",
  },
  "api-quality-openapi": {
    name: "OpenAPI document",
    looksAt:
      "The document the API links to, else the usual paths, and a few of its GET operations that need no input and no credential.",
    passes:
      "A document whose operations answer with the status and content type it declares.",
  },
  "api-quality-methods": {
    name: "Allowed methods",
    looksAt: "One OPTIONS and one TRACE request to the scanned address.",
    passes:
      "An Allow header without TRACE or CONNECT. TRACE echoing the request back fails.",
    probe: "api-methods",
  },
  "api-quality-graphql-introspection": {
    name: "GraphQL introspection",
    looksAt: "The scan's introspection findings, by id.",
    passes:
      "No schema back. A schema is a warning: some public APIs keep it on deliberately.",
    probe: "graphql",
  },
  "api-quality-graphql-depth": {
    name: "GraphQL query depth limit",
    looksAt: `One query nested ${GRAPHQL_PROBE_DEPTH} levels deep, with made-up field names.`,
    passes:
      "A refusal that names depth or cost. Data coming back fails. Not applicable when only persisted queries run.",
    probe: "graphql-depth",
  },
};

/** The items in report order, with what they weigh. */
export function apiQualityRows() {
  return (Object.keys(API_QUALITY_ITEM_DOCS) as ApiQualityItemId[]).map(
    (id) => {
      const doc = API_QUALITY_ITEM_DOCS[id];
      return {
        id,
        name: doc.name,
        looksAt: doc.looksAt,
        passes: doc.passes,
        weight: String(API_QUALITY_WEIGHTS[id]),
      };
    },
  );
}

/** Each letter and the lowest score that earns it, from the grader. */
export function apiLetterRows() {
  return GRADE_THRESHOLDS.map(([grade, min]) => ({
    grade,
    from: String(min),
  }));
}
