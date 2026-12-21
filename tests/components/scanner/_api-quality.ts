/**
 * A stored result.apiQuality as the API quality pass writes it, for the
 * grade, the panel and the result tab. Fourteen items: seven pass, two warn,
 * two fail, two not checked and one not applicable, so five or more are
 * checked and the grade is shown.
 */
export const ITEMS = [
  {
    id: "api-auth",
    title: "Authentication",
    status: "pass",
    evidence: ["401 with WWW-Authenticate: Bearer on /v1/orders"],
  },
  {
    id: "api-rate-limit",
    title: "Rate limits",
    status: "warn",
    evidence: ["RateLimit headers appear only on a 429"],
    explanation: "Clients cannot see their budget before they hit it.",
    fixSteps: ["Send RateLimit and RateLimit-Policy on every response."],
  },
  {
    id: "api-cors",
    title: "CORS policy",
    status: "fail",
    evidence: [
      "Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true",
    ],
    explanation: "Any website can read a signed-in user's responses.",
    fixSteps: [
      "Answer with the exact origin, not a wildcard.",
      "Keep credentials off for origins you do not control.",
    ],
  },
  {
    id: "api-openapi",
    title: "OpenAPI document",
    status: "pass",
    evidence: [],
  },
  { id: "api-versioning", title: "Versioning", status: "pass", evidence: [] },
  {
    id: "api-errors",
    title: "Consistent error format",
    status: "pass",
    evidence: [],
  },
  { id: "api-status", title: "Status codes", status: "pass", evidence: [] },
  {
    id: "api-content-type",
    title: "Content types",
    status: "warn",
    evidence: ["application/json without a charset"],
    explanation: "",
    fixSteps: [],
  },
  { id: "api-pagination", title: "Pagination", status: "pass", evidence: [] },
  { id: "api-https", title: "HTTPS only", status: "pass", evidence: [] },
  {
    id: "api-verbose",
    title: "Verbose errors",
    status: "fail",
    evidence: ["Stack trace in the body of a 500 on /v1/orders/0"],
    explanation: "A trace tells an attacker which framework and paths you run.",
    fixSteps: ["Return a short error body and log the trace server-side."],
  },
  {
    id: "api-methods",
    title: "Allowed methods",
    status: "not_checked",
    evidence: [],
    why: "Needs active probes on a verified domain",
  },
  {
    id: "api-graphql-depth",
    title: "GraphQL query depth",
    status: "not_checked",
    evidence: [],
    why: "The scan ran out of time before this item.",
  },
  {
    id: "api-hsts",
    title: "HSTS",
    status: "not_applicable",
    evidence: [],
    why: "The API is only reachable over a private network.",
  },
] as const;

export function apiQuality(overrides: Record<string, unknown> = {}) {
  return { grade: "C", score: 61, version: 1, items: ITEMS, ...overrides };
}
