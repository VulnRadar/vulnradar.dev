import { describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/logging/log", () => ({ logError: vi.fn() }));

const { versioned } = await import("@/lib/api/v4/wrap");
const { API_VERSION_HEADER } = await import("@/lib/api/versions");

const HEX = "0123456789abcdef0123456789abcdef";

function request(headers: Record<string, string>, path: string): NextRequest {
  return new NextRequest(`https://x.test${path}`, { headers });
}

const v4 = (path = "/api/v4/scan", headers: Record<string, string> = {}) =>
  request({ [API_VERSION_HEADER]: "v4", ...headers }, path);
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("versioned, v4 side: the projection", () => {
  it("projects a create: 202, Location and the v4 body", async () => {
    const result = await versioned("scan.create", async () =>
      NextResponse.json({ scanId: 7, publicId: HEX, status: "running" }),
    )(v4());
    expect(result.status).toBe(202);
    expect(result.headers.get("Location")).toBe(`/api/v4/scan/status/${HEX}`);
    expect(await result.json()).toEqual({ id: HEX, status: "pending" });
  });

  it("projects a /api/v4 URL that arrives without the marker (fails closed)", async () => {
    const result = await versioned("scan.create", async () =>
      NextResponse.json({ scanId: 7, publicId: HEX, status: "running" }),
    )(request({}, "/api/v4/scan"));
    expect(result.status).toBe(202);
    expect(await result.json()).not.toHaveProperty("scanId");
  });

  it("answers a v3 alias, which reaches the v4 file with marker v3, with the handler's own response", async () => {
    const response = NextResponse.json({ scanId: 7, publicId: HEX });
    const result = await versioned(
      "scan.create",
      async () => response,
    )(request({ [API_VERSION_HEADER]: "v3" }, "/api/v4/scan"));
    expect(result).toBe(response);
  });

  it("keeps every header except the three that described the old bytes", async () => {
    const result = await versioned("scan.status", async () =>
      NextResponse.json(
        { publicId: HEX, status: "running" },
        {
          headers: {
            "X-RateLimit-Limit": "100",
            "X-RateLimit-Remaining": "99",
            "Cache-Control": "private, max-age=5",
            Vary: "Origin",
            "Set-Cookie": "a=b; Path=/",
            ETag: '"abc"',
            "Content-Length": "999",
            "Content-Encoding": "gzip",
          },
        },
      ),
    )(v4(`/api/v4/scan/status/${HEX}`), params(HEX));
    expect(result.headers.get("X-RateLimit-Limit")).toBe("100");
    expect(result.headers.get("X-RateLimit-Remaining")).toBe("99");
    expect(result.headers.get("Cache-Control")).toBe("private, max-age=5");
    expect(result.headers.get("Vary")).toBe("Origin");
    expect(result.headers.get("Set-Cookie")).toBe("a=b; Path=/");
    expect(result.headers.get("ETag")).toBeNull();
    expect(result.headers.get("Content-Encoding")).toBeNull();
    expect(result.headers.get("Content-Length")).not.toBe("999");
  });

  it("never touches a body that is not JSON", async () => {
    const response = new NextResponse("%PDF-1.7", {
      headers: { "Content-Type": "application/pdf" },
    });
    const result = await versioned("history.report", async () => response)(
      v4(`/api/v4/history/${HEX}/report`),
      params(HEX),
    );
    expect(result).toBe(response);
  });

  it("leaves a success body that is already the v4 contract byte for byte", async () => {
    const response = new NextResponse('{\n  "pretty": true\n}', {
      headers: { "Content-Type": "application/json" },
    });
    const result = await versioned("history.report", async () => response)(
      v4(`/api/v4/history/${HEX}/report`),
      params(HEX),
    );
    expect(result).toBe(response);
  });

  it("passes JSON it cannot parse through with its status", async () => {
    const result = await versioned(
      "scan.status",
      async () =>
        new NextResponse("{not json", {
          status: 502,
          headers: { "Content-Type": "application/json" },
        }),
    )(v4(`/api/v4/scan/status/${HEX}`), params(HEX));
    expect(result.status).toBe(502);
    expect(await result.text()).toBe("{not json");
  });
});

describe("versioned, v4 side: errors", () => {
  it("turns an error body into the envelope, code from statusCode first", async () => {
    const result = await versioned("scan.create", async () =>
      NextResponse.json(
        {
          error: "Daily scan limit reached.",
          statusCode: "DAILY_LIMIT",
          code: "RATE_LIMITED",
          success: false,
          limit: 999999,
          used: 3,
        },
        { status: 429, headers: { "Retry-After": "120" } },
      ),
    )(v4("/api/v4/scan", { "x-request-id": "req-abcdef12" }));
    expect(result.status).toBe(429);
    expect(result.headers.get("Retry-After")).toBe("120");
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.json()).toEqual({
      error: "Daily scan limit reached.",
      code: "DAILY_LIMIT",
      requestId: "req-abcdef12",
      details: { limit: null, used: 3 },
    });
  });

  it("takes code next, then paused, then the default of the status", async () => {
    const answer = async (body: Record<string, unknown>, status: number) => {
      const result = await versioned("history.list", async () =>
        NextResponse.json(body, { status }),
      )(v4("/api/v4/history"));
      return (await result.json()) as Record<string, unknown>;
    };
    expect(
      (await answer({ error: "x", code: "SCOPE_MISSING" }, 403)).code,
    ).toBe("SCOPE_MISSING");
    const paused = await answer({ error: "x", paused: true }, 503);
    expect(paused.code).toBe("SERVICE_PAUSED");
    expect(paused).not.toHaveProperty("paused");
    expect((await answer({ error: "x" }, 404)).code).toBe("NOT_FOUND");
  });

  it("adds what every v4 error carries: Retry-After on a 429, the Bearer challenge on a 401", async () => {
    const limited = await versioned("scan.create", async () =>
      NextResponse.json({ error: "slow down" }, { status: 429 }),
    )(v4());
    expect(limited.headers.get("Retry-After")).toBe("60");
    const unauthenticated = await versioned("scan.create", async () =>
      NextResponse.json({ error: "who?" }, { status: 401 }),
    )(v4());
    expect(unauthenticated.headers.get("WWW-Authenticate")).toBe(
      'Bearer realm="VulnRadar"',
    );
  });

  it("projects the error of an operation whose success body is never touched", async () => {
    const result = await versioned("history.report", async () =>
      NextResponse.json(
        { error: "Not found", success: false },
        { status: 404 },
      ),
    )(v4(`/api/v4/history/${HEX}/report`), params(HEX));
    const body = await result.json();
    expect(body.code).toBe("NOT_FOUND");
    expect(body).not.toHaveProperty("success");
  });

  it("renders a throw in the v4 envelope", async () => {
    const result = await versioned("scan.create", async () => {
      throw new Error("boom");
    })(v4("/api/v4/scan", { "x-request-id": "req-abcdef12" }));
    expect(result.status).toBe(500);
    expect(await result.json()).toEqual({
      error: "An unexpected error occurred",
      code: "INTERNAL_ERROR",
      requestId: "req-abcdef12",
    });
  });
});

describe("versioned, v4 side: path ids", () => {
  it.each(["456", HEX.toUpperCase(), `${HEX}0`, "%30123"])(
    "refuses the path id %j with 400 INVALID_ID before the handler runs",
    async (id) => {
      const handler = vi.fn(async () => NextResponse.json({}));
      const result = await versioned("history.get", handler)(
        v4(`/api/v4/history/${id}`, { "x-request-id": "req-abcdef12" }),
        params(id),
      );
      expect(handler).not.toHaveBeenCalled();
      expect(result.status).toBe(400);
      expect(await result.json()).toEqual({
        error: expect.stringContaining("/docs/api/migrate-v4"),
        code: "INVALID_ID",
        requestId: "req-abcdef12",
      });
    },
  );

  it.each([
    "history.get",
    "history.update",
    "history.delete",
    "history.report",
    "history.summarize",
    "scan.status",
    "scan.cancel",
  ] as const)("checks the id of %s", async (op) => {
    const handler = vi.fn(async () => NextResponse.json({}));
    const result = await versioned(op, handler)(v4("/api/v4/x/1"), params("1"));
    expect(result.status).toBe(400);
    expect(handler).not.toHaveBeenCalled();
  });

  it("lets a hex id through", async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: true }));
    await versioned("history.delete", handler)(
      v4(`/api/v4/history/${HEX}`),
      params(HEX),
    );
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does not check the discover progress token, which is not a scan id", async () => {
    const handler = vi.fn(async () => NextResponse.json({ stage: "dns" }));
    const result = await versioned("scan.discoverProgress", handler)(
      v4("/api/v4/scan/discover/progress/my-token"),
      { params: Promise.resolve({ requestId: "my-token" }) },
    );
    expect(handler).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(200);
  });

  it("does not check ids on v3, where the numeric id still works", async () => {
    const handler = vi.fn(async () => NextResponse.json({}));
    await versioned("history.get", handler)(
      request({}, "/api/v3/history/456"),
      params("456"),
    );
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
