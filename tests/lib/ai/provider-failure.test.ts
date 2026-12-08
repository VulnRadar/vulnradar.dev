import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What the AI transport tells the audit log when the provider fails the
 * instance's own key. The writer is real and only the pool under it is a
 * fake, so the fifteen-minute hold-back is the registry's, not a stub's.
 */
const h = vi.hoisted(() => ({
  inserts: [] as { sql: string; params: unknown[] }[],
}));

vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("information_schema.columns")) {
        return {
          rows: [
            { column_name: "admin_id", is_nullable: "YES" },
            { column_name: "actor_kind", is_nullable: "NO" },
            { column_name: "metadata", is_nullable: "YES" },
          ],
        };
      }
      h.inserts.push({ sql, params });
      return { rows: [] };
    }),
  },
}));
vi.mock("@/lib/admin/worker-registry", () => ({ hostRunsWorkers: () => true }));

const {
  classifyProviderFailure,
  featureOfScope,
  isInstanceEndpoint,
  recordProviderFailure,
} = await import("@/lib/ai/provider-failure");
const { _resetAuditWriterForTests, flushAuditEvents } =
  await import("@/lib/audit/record");
const { _resetAuditQueueForTests } = await import("@/lib/audit/queue");
const { postChatCompletion } = await import("@/lib/ai/transport");

const ENV = { ...process.env };
const originalFetch = global.fetch;

/** The audit action names written so far, in order. */
async function written(): Promise<string[]> {
  await flushAuditEvents();
  return h.inserts.flatMap((q) =>
    q.params.filter(
      (p): p is string =>
        typeof p === "string" && /^(ai|email|domain)\./.test(p),
    ),
  );
}

beforeEach(() => {
  h.inserts.length = 0;
  _resetAuditWriterForTests();
  _resetAuditQueueForTests();
  process.env.AI_BASE_URL = "https://api.example-llm.test/v1";
  process.env.AI_API_KEY = "instance-key";
});

afterEach(() => {
  vi.useRealTimers();
  global.fetch = originalFetch;
  process.env = { ...ENV };
});

describe("classifyProviderFailure", () => {
  it.each([
    [401, "credentials"],
    [403, "credentials"],
    [404, "not_found"],
    [429, "rate_limited"],
    [500, "server_error"],
    [503, "server_error"],
    [408, "unreachable"],
    [null, "unreachable"],
  ])("reads %s as %s", (status, kind) => {
    expect(classifyProviderFailure(status)).toBe(kind);
  });

  it.each([400, 413, 422])(
    "leaves a %s alone: that is the caller's own request",
    (status) => {
      expect(classifyProviderFailure(status)).toBeNull();
    },
  );
});

describe("isInstanceEndpoint", () => {
  it("is true only for the operator's own address and key", () => {
    expect(
      isInstanceEndpoint({
        baseUrl: "https://api.example-llm.test/v1/",
        apiKey: "instance-key",
      }),
    ).toBe(true);
    expect(
      isInstanceEndpoint({
        baseUrl: "https://api.example-llm.test/v1",
        apiKey: "a-user-key",
      }),
    ).toBe(false);
    expect(
      isInstanceEndpoint({
        baseUrl: "https://elsewhere.test/v1",
        apiKey: "instance-key",
      }),
    ).toBe(false);
  });
});

describe("featureOfScope", () => {
  it("names the feature from the scope", () => {
    expect(featureOfScope("AI-VERIFY")).toBe("verify");
    expect(featureOfScope("AI-SCAN-SUMMARY")).toBe("scan-summary");
    expect(featureOfScope(undefined)).toBe("completion");
  });
});

describe("recordProviderFailure", () => {
  it("writes one row for a refused key, then holds repeats back for fifteen minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const fail = () =>
      recordProviderFailure({
        feature: "verify",
        baseUrl: "https://api.example-llm.test/v1",
        status: 401,
      });

    await fail();
    await fail();
    await fail();
    expect(await written()).toEqual(["ai.credentials_refused"]);

    vi.advanceTimersByTime(14 * 60_000);
    await fail();
    expect(await written()).toEqual(["ai.credentials_refused"]);

    vi.advanceTimersByTime(2 * 60_000);
    await fail();
    expect(await written()).toEqual([
      "ai.credentials_refused",
      "ai.credentials_refused",
    ]);
  });

  it("keeps features and kinds apart", async () => {
    const base = "https://api.example-llm.test/v1";
    await recordProviderFailure({
      feature: "verify",
      baseUrl: base,
      status: 429,
    });
    await recordProviderFailure({
      feature: "chat",
      baseUrl: base,
      status: 429,
    });
    await recordProviderFailure({
      feature: "chat",
      baseUrl: base,
      status: 503,
    });
    await recordProviderFailure({
      feature: "chat",
      baseUrl: base,
      status: 400,
    });
    expect(await written()).toEqual([
      "ai.provider_failed",
      "ai.provider_failed",
      "ai.provider_failed",
    ]);
  });
});

describe("postChatCompletion reports a failure of the instance's key", () => {
  const request = {
    system: "s",
    prompt: "p",
    maxTokens: 64,
    reasoning: false as const,
    scope: "AI-VERIFY",
  };

  it("on a 401 from the instance endpoint", async () => {
    global.fetch = vi.fn(
      async () => new Response("bad key", { status: 401 }),
    ) as unknown as typeof fetch;

    const result = await postChatCompletion(
      {
        baseUrl: "https://api.example-llm.test/v1",
        apiKey: "instance-key",
        model: "m",
      },
      request,
    );

    expect(result).toMatchObject({ ok: false, status: 401 });
    await vi.waitFor(async () =>
      expect(await written()).toEqual(["ai.credentials_refused"]),
    );
  });

  it("not for a user's own key", async () => {
    global.fetch = vi.fn(
      async () => new Response("bad key", { status: 401 }),
    ) as unknown as typeof fetch;

    await postChatCompletion(
      {
        baseUrl: "https://api.example-llm.test/v1",
        apiKey: "the-users-own-key",
        model: "m",
      },
      request,
    );

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await written()).toEqual([]);
  });

  it("not when the caller's own timeout aborted the call", async () => {
    const controller = new AbortController();
    global.fetch = vi.fn(async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    }) as unknown as typeof fetch;

    await expect(
      postChatCompletion(
        {
          baseUrl: "https://api.example-llm.test/v1",
          apiKey: "instance-key",
          model: "m",
        },
        { ...request, signal: controller.signal },
      ),
    ).rejects.toThrow();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await written()).toEqual([]);
  });

  it("on a connection that never formed", async () => {
    global.fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    await expect(
      postChatCompletion(
        {
          baseUrl: "https://api.example-llm.test/v1",
          apiKey: "instance-key",
          model: "m",
        },
        request,
      ),
    ).rejects.toThrow("fetch failed");

    await vi.waitFor(async () =>
      expect(await written()).toEqual(["ai.provider_failed"]),
    );
  });
});
