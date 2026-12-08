import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  LOGIN_PATHS,
  burst,
  edgeRuleCheck,
  verdict,
} from "../../../scripts/release/edge-rule-check.mjs";

/**
 * The edge-rule check (scripts/release/edge-rule-check.mjs). A refusal with
 * no x-request-id came from the edge, because the app sets that header on
 * every answer it gives; each login path passes only when the edge stopped it.
 */

const ORIGIN = "https://vulnradar.dev";

/** The app answers 401, then its own 429 after `appLimit`; the edge 429s after `edgeLimit`. */
function zone(edgeCovers: string[], { appLimit = 5, edgeLimit = 10 } = {}) {
  const counts = new Map<string, number>();
  const bodies: unknown[] = [];
  const fetchImpl = async (
    input: string,
    init: { method: string; body: string; headers: Record<string, string> },
  ) => {
    const path = new URL(input).pathname;
    bodies.push({
      path,
      method: init.method,
      origin: init.headers.Origin,
      body: JSON.parse(init.body),
    });
    const n = (counts.get(path) ?? 0) + 1;
    counts.set(path, n);
    if (edgeCovers.includes(path) && n > edgeLimit) {
      return new Response("Rate limited", { status: 429 });
    }
    return new Response("{}", {
      status: n > appLimit ? 429 : 401,
      headers: { "x-request-id": `r${n}` },
    });
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, bodies };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("the edge-rule check", () => {
  it("passes when the edge stops both login paths", async () => {
    const { fetchImpl } = zone(LOGIN_PATHS);
    expect(await edgeRuleCheck(ORIGIN, { fetchImpl })).toEqual([]);
  });

  it("fails the path only the app's limiter stopped", async () => {
    const { fetchImpl } = zone(["/api/v3/auth/login"]);
    const failures = await edgeRuleCheck(ORIGIN, { fetchImpl });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain(
      "POST /api/internal/auth/login: only the app's limiter stopped 20 attempts",
    );
  });

  it("fails a path nothing stopped", async () => {
    const { fetchImpl } = zone([], { appLimit: 1000 });
    const failures = await edgeRuleCheck(ORIGIN, { fetchImpl, attempts: 5 });
    expect(failures).toEqual([
      "POST /api/v3/auth/login: nothing stopped 5 attempts: 401 401 401 401 401",
      "POST /api/internal/auth/login: nothing stopped 5 attempts: 401 401 401 401 401",
    ]);
  });

  it("stops sending once the edge answered, and keeps going through the app's 429s", async () => {
    const { fetchImpl } = zone(LOGIN_PATHS, { appLimit: 2, edgeLimit: 6 });
    const answers = await burst(ORIGIN, "/api/v3/auth/login", {
      attempts: 20,
      email: "a@example.com",
      fetchImpl,
    });
    expect(answers.map((a: { status: number }) => a.status)).toEqual([
      401, 401, 429, 429, 429, 429, 429,
    ]);
    expect(answers.at(-1)).toEqual({ status: 429, edge: true });
    expect(verdict(answers)).toBe("edge");
  });

  it("sends failed sign-ins for one address, from this origin, as POSTs", async () => {
    const { fetchImpl, bodies } = zone(LOGIN_PATHS, { edgeLimit: 1 });
    await edgeRuleCheck(ORIGIN, { fetchImpl, email: "throwaway@example.com" });
    expect(bodies).toHaveLength(4);
    for (const b of bodies as {
      method: string;
      origin: string;
      body: { email: string; password: string };
    }[]) {
      expect(b.method).toBe("POST");
      expect(b.origin).toBe(ORIGIN);
      expect(b.body.email).toBe("throwaway@example.com");
      expect(b.body.password).toMatch(/^not-the-password-\d+$/);
    }
  });
});
