import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { SOURCE_URL_PREFIXES } from "@/lib/check-research/sources/fetch";

const FIXTURES = join(process.cwd(), "tests", "fixtures", "check-research");

export function fixture(path: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, path), "utf8"));
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export interface Call {
  url: string;
  init: RequestInit;
}

export type Handler = (call: Call) => Response | Promise<Response>;

/** Stubs fetch with `handler` and records every request it is asked for. */
export function stubFetch(handler: Handler): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init: RequestInit = {}) => {
      const call = { url: String(input), init };
      calls.push(call);
      return handler(call);
    }),
  );
  return calls;
}

/** The SSRF assertion: every request went to one of the three sources. */
export function expectAllowListed(calls: readonly Call[]): void {
  for (const call of calls) {
    expect(
      SOURCE_URL_PREFIXES.some((prefix) => call.url.startsWith(prefix)),
      call.url,
    ).toBe(true);
    expect(call.init.redirect).toBe("error");
  }
}

export function body(call: Call): Record<string, unknown> {
  return JSON.parse(String(call.init.body)) as Record<string, unknown>;
}

export function params(call: Call): URLSearchParams {
  return new URL(call.url).searchParams;
}
