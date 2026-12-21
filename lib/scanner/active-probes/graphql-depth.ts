/**
 * The API quality report's GraphQL depth item (lib/scanner/api-quality): one
 * query nested GRAPHQL_PROBE_DEPTH levels deep, sent to the GraphQL endpoint
 * that was scanned, to see whether the server refuses it for its depth or
 * cost.
 *
 * The query asks for no introspection field: its field names are made up, so
 * it can never return data from a real schema. graphql-js runs every
 * validation rule in one pass and reports every error together, so a depth or
 * complexity limit installed as a rule (graphql-depth-limit, Apollo's and
 * Envelop's plugins) names itself next to the unknown-field errors. A server
 * that lists only the unknown fields reported no limit. Introspection itself
 * stays the existing graphql probe, which the report reads by its finding id.
 *
 * Active, so it runs only when the scan names active-probes:graphql-depth,
 * and only inside the server proof the API quality pass enters
 * (lib/domains/target-proof.ts onProvenTarget). It produces no finding.
 */

import { sendPinned, type RawSend } from "./api-methods";

export const GRAPHQL_PROBE_DEPTH = 12;

/** `{ a { a { ... { __typename } } } }`, `depth` selection sets deep. */
export function nestedQuery(depth = GRAPHQL_PROBE_DEPTH): string {
  return `${"{ a ".repeat(depth - 1)}{ __typename }${" }".repeat(depth - 1)}`;
}

export const GRAPHQL_DEPTH_PATTERNS = {
  limit:
    /max(?:imum)?[ _-]?(?:(?:query|operation)[ _-]?)?depth|depth[ _-]?limit|too[ _-]?deep|exceeds? (?:the )?(?:max(?:imum)? )?(?:allowed )?depth|complexity|query[ _-]?cost|too[ _-]?complex/i,
  persistedOnly:
    /PERSISTED_QUERY_NOT_FOUND|PersistedQueryNotFound|PersistedQueryNotSupported|persisted[ _-]?quer(?:y|ies) (?:only|required)|only (?:allows? )?persisted/i,
} as const;

/**
 * refused: a depth or cost limit named itself. answered: data came back.
 * no-limit-reported: the query was validated and nothing named a limit.
 * persisted-only: the endpoint only runs queries it already knows.
 */
export type DepthVerdict =
  "refused" | "answered" | "no-limit-reported" | "persisted-only";

export interface DepthProbeResult {
  verdict: DepthVerdict;
  status: number;
  /** The server's own words, cut short, for the report's evidence. */
  detail: string;
}

const clip = (text: string) =>
  text.length > 160 ? `${text.slice(0, 157).trimEnd()}...` : text;

function errorText(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const errors = (body as { errors?: unknown }).errors;
  if (!Array.isArray(errors) || errors.length === 0) return null;
  return errors
    .slice(0, 5)
    .map((e) => {
      if (typeof e !== "object" || e === null) return String(e);
      const { message, extensions } = e as {
        message?: unknown;
        extensions?: { code?: unknown };
      };
      return [extensions?.code, message].filter(Boolean).map(String).join(" ");
    })
    .join("; ");
}

/** Read the answer to the nested query. Null when it was not a GraphQL answer. */
export function readDepthAnswer(
  status: number,
  body: string,
): DepthProbeResult | null {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(body.slice(0, 65_536));
  } catch {
    // A plain-text refusal from a gateway in front of the server still counts.
    if (status >= 400 && GRAPHQL_DEPTH_PATTERNS.limit.test(body.slice(0, 2048)))
      return { verdict: "refused", status, detail: clip(body.trim()) };
    return null;
  }
  const errors = errorText(parsed);
  if (errors !== null) {
    if (GRAPHQL_DEPTH_PATTERNS.persistedOnly.test(errors))
      return { verdict: "persisted-only", status, detail: clip(errors) };
    if (GRAPHQL_DEPTH_PATTERNS.limit.test(errors))
      return { verdict: "refused", status, detail: clip(errors) };
    return { verdict: "no-limit-reported", status, detail: clip(errors) };
  }
  const data = (parsed as { data?: unknown } | null)?.data;
  if (typeof data === "object" && data !== null)
    return {
      verdict: "answered",
      status,
      detail: `Answered with data at depth ${GRAPHQL_PROBE_DEPTH}.`,
    };
  return null;
}

/** POST the nested query to `endpoint`. Null when no GraphQL answer came back. */
export async function probeGraphqlDepth(
  endpoint: string,
  options: { send?: RawSend; signal?: AbortSignal } = {},
): Promise<DepthProbeResult | null> {
  const { send = sendPinned, signal } = options;
  if (signal?.aborted) return null;
  try {
    const answer = await send(
      {
        method: "POST",
        url: endpoint,
        headers: {
          "content-type": "application/json",
          accept: "application/graphql-response+json, application/json",
        },
        body: JSON.stringify({ query: nestedQuery() }),
      },
      signal,
    );
    return readDepthAnswer(answer.status, answer.body);
  } catch {
    return null;
  }
}
