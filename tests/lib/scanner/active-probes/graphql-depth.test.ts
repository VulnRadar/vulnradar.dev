import { describe, expect, it, vi } from "vitest";
import {
  GRAPHQL_DEPTH_PATTERNS,
  GRAPHQL_PROBE_DEPTH,
  nestedQuery,
  probeGraphqlDepth,
  readDepthAnswer,
} from "@/lib/scanner/active-probes/graphql-depth";
import type { RawRequest } from "@/lib/scanner/active-probes/api-methods";

/** Selection sets opened before the innermost field. */
const depthOf = (query: string) => {
  let depth = 0;
  let max = 0;
  for (const ch of query) {
    if (ch === "{") max = Math.max(max, ++depth);
    if (ch === "}") depth--;
  }
  return { max, balanced: depth === 0 };
};

describe("the nested query", () => {
  it("is twelve selection sets deep, balanced, and asks for no introspection field", () => {
    const q = nestedQuery();
    expect(depthOf(q)).toEqual({ max: GRAPHQL_PROBE_DEPTH, balanced: true });
    expect(GRAPHQL_PROBE_DEPTH).toBe(12);
    expect(q).not.toMatch(/__schema|__type\b/);
  });
});

describe("reading the answer", () => {
  const errors = (...messages: string[]) =>
    JSON.stringify({ errors: messages.map((message) => ({ message })) });

  it.each([
    "Query exceeds maximum operation depth of 10",
    "'' exceeds maximum operation depth of 7",
    "Syntax Error: Query depth limit of 8 exceeded, found 12.",
    "The query exceeds the maximum depth allowed",
    "Query is too complex: 1200. Maximum allowed complexity: 1000",
    "Query cost 4000 exceeds max of 1000",
  ])("is refused on %s", (message) => {
    expect(readDepthAnswer(400, errors(message))?.verdict).toBe("refused");
  });

  it("reports no limit when only the made-up fields are named", () => {
    expect(
      readDepthAnswer(400, errors('Cannot query field "a" on type "Query".'))
        ?.verdict,
    ).toBe("no-limit-reported");
  });

  it("is answered when data comes back", () => {
    expect(readDepthAnswer(200, '{"data":{"a":null}}')?.verdict).toBe(
      "answered",
    );
  });

  it("steps aside for persisted queries only", () => {
    expect(
      readDepthAnswer(
        200,
        JSON.stringify({
          errors: [
            {
              message: "PersistedQueryNotFound",
              extensions: { code: "PERSISTED_QUERY_NOT_FOUND" },
            },
          ],
        }),
      )?.verdict,
    ).toBe("persisted-only");
  });

  it("takes a plain-text gateway refusal, and nothing else that is not GraphQL", () => {
    expect(readDepthAnswer(413, "Query too deep")?.verdict).toBe("refused");
    expect(readDepthAnswer(404, "<h1>Not Found</h1>")).toBeNull();
    expect(readDepthAnswer(200, '{"hello":"world"}')).toBeNull();
  });

  it("stays linear on hostile input", () => {
    const hostile = `max${" ".repeat(50_000)}exceeds ${"the ".repeat(20_000)}`;
    const start = performance.now();
    for (const re of Object.values(GRAPHQL_DEPTH_PATTERNS)) re.test(hostile);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe("probeGraphqlDepth", () => {
  it("POSTs one JSON query to the scanned endpoint", async () => {
    const sent: RawRequest[] = [];
    const r = await probeGraphqlDepth("https://api.example.test/graphql", {
      send: async (req) => {
        sent.push(req);
        return {
          status: 400,
          headers: new Headers(),
          body: '{"errors":[{"message":"Query depth limit of 10 exceeded"}]}',
        };
      },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: "POST",
      url: "https://api.example.test/graphql",
    });
    expect(JSON.parse(sent[0]!.body!)).toEqual({ query: nestedQuery() });
    expect(r?.verdict).toBe("refused");
  });

  it("is null on a failed request or a cancelled scan", async () => {
    const send = vi.fn(async () => {
      throw new Error("refused");
    });
    expect(
      await probeGraphqlDepth("https://api.example.test/graphql", { send }),
    ).toBeNull();
    send.mockClear();
    const ac = new AbortController();
    ac.abort();
    expect(
      await probeGraphqlDepth("https://api.example.test/graphql", {
        send,
        signal: ac.signal,
      }),
    ).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});
