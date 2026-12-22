/**
 * The API quality report the result-page suite seeds (api-quality.e2e.mjs),
 * in the shape the pass stores it: the real item ids, and the grade and score
 * the grader gives these statuses. tests/e2e/api-quality-report.test.ts holds
 * both to lib/scanner/api-quality/grade.ts, in the unit run.
 */

const ITEM = (id, title, status, extra = {}) => ({
  id,
  title,
  status,
  evidence: [],
  ...extra,
});

/** Fourteen items: eleven checked, so the report is graded. */
export const API_QUALITY = {
  grade: "C",
  score: 73,
  version: 1,
  items: [
    ITEM("api-quality-authentication", "Authentication", "pass", {
      evidence: [
        '401 without credentials, WWW-Authenticate: Bearer realm="orders"',
      ],
    }),
    ITEM("api-quality-https", "HTTPS only", "pass", {
      evidence: ["Strict-Transport-Security: max-age=31536000"],
    }),
    ITEM("api-quality-cors", "CORS policy", "fail", {
      evidence: [
        "The scanned answer: Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true.",
      ],
      explanation:
        "CORS decides which other sites a browser lets read the API's answers.",
      fixSteps: [
        "List the exact origins that may call the API with credentials, and check the request's Origin against that list.",
        "Never send Access-Control-Allow-Credentials: true with a wildcard or a copied origin.",
      ],
    }),
    ITEM("api-quality-verbose-errors", "Verbose errors", "fail", {
      evidence: ["Error-disclosure findings: api-verbose-error-internal-path."],
      explanation:
        "Stack traces, file paths and framework error pages tell an attacker what runs inside the API and where.",
      fixSteps: ["Turn off debug mode and detailed errors in production."],
    }),
    ITEM("api-quality-rate-limits", "Rate limit headers", "warn", {
      evidence: [
        "No RateLimit, X-RateLimit or Retry-After header on any answer.",
      ],
      explanation:
        "Rate limit headers tell a client how much it may send before it is slowed down.",
      fixSteps: [
        "Send RateLimit and RateLimit-Policy on every answer, or at least on authenticated ones.",
      ],
    }),
    ITEM("api-quality-error-format", "Error format", "pass"),
    ITEM("api-quality-status-codes", "Status codes", "pass"),
    ITEM("api-quality-content-type", "Content type", "warn", {
      evidence: [
        "Content-Type: application/json",
        "No X-Content-Type-Options: nosniff.",
      ],
    }),
    ITEM("api-quality-versioning", "Versioning", "pass"),
    ITEM("api-quality-pagination", "Pagination", "pass"),
    ITEM("api-quality-openapi", "OpenAPI document", "pass"),
    ITEM("api-quality-methods", "Allowed methods", "not_checked", {
      why: "Needs active probes on a verified domain",
    }),
    ITEM(
      "api-quality-graphql-introspection",
      "GraphQL introspection",
      "not_applicable",
      {
        why: "Only a GraphQL API has introspection.",
      },
    ),
    ITEM(
      "api-quality-graphql-depth",
      "GraphQL query depth limit",
      "not_applicable",
      {
        why: "Only a GraphQL API takes nested queries.",
      },
    ),
  ],
};
