import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { IncomingMessage, ServerResponse } from "node:http";
import { NextRequest } from "next/server";
import { createFrontServer } from "@/server.mjs";

/**
 * A path Next cannot decode got Next's bare 500, and /_next/ its own
 * trailing-slash 308, both before middleware ran, so neither carried a single
 * security header. The front server answers both itself now.
 *
 * Over a real socket, because the path has to arrive exactly as written:
 * fetch and the URL class would normalise or re-encode it on the way.
 */

let server: http.Server | undefined;

afterEach(async () => {
  const running = server;
  server = undefined;
  if (running) {
    running.closeAllConnections();
    await new Promise((done) => running.close(done));
  }
});

async function listen(
  env: Record<string, string | undefined> = {},
): Promise<{ port: number; reached: string[] }> {
  const reached: string[] = [];
  const handler = (req: IncomingMessage, res: ServerResponse) => {
    reached.push(req.url ?? "");
    res.setHeader("content-type", "text/plain");
    res.end("handler");
  };
  server = createFrontServer(() => handler, env);
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  return { port: (server.address() as AddressInfo).port, reached };
}

interface Answer {
  status: number | undefined;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function get(port: number, path: string, method = "GET"): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { port, host: "127.0.0.1", agent: false, method, path },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, body }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/**
 * What the middleware sends on a page, read from the middleware itself so a
 * change there fails here instead of drifting. The page CSP is the one header
 * the guard does not copy: it allows scripts, styles and frames, and a 404
 * with a plain-text body needs none of them.
 */
const configClient = vi.fn(async () => Response.json({ maintenance: false }));

beforeEach(() => {
  vi.stubEnv("DISABLE_CSP", "");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://vulnradar.dev");
  vi.stubGlobal("fetch", configClient);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const NOT_COPIED = new Set([
  "content-security-policy",
  "content-security-policy-report-only",
]);

/** What the middleware sends that is about the request, not about security. */
const PER_REQUEST = (name: string) =>
  name === "x-request-id" || name.startsWith("x-middleware-");

async function middlewareSecurityHeaders(): Promise<Record<string, string>> {
  const { middleware } = await import("@/middleware");
  const res = middleware(new NextRequest("https://vulnradar.dev/landing"));
  const out: Record<string, string> = {};
  for (const [name, value] of res.headers) {
    if (PER_REQUEST(name) || NOT_COPIED.has(name)) continue;
    out[name] = value;
  }
  return out;
}

function expectGuardAnswer(answer: Answer, sent: Record<string, string>) {
  expect(answer.status).toBe(404);
  expect(answer.headers["cache-control"]).toBe("no-store");
  expect(answer.headers["content-type"]).toBe("text/plain; charset=utf-8");
  expect(answer.headers["content-security-policy"]).toBe(
    "default-src 'none'; frame-ancestors 'none'",
  );
  for (const [name, value] of Object.entries(sent)) {
    expect(answer.headers[name], name).toBe(value);
  }
}

const MALFORMED = [
  "/checks/%ff",
  "/alternatives/%ff",
  "/checks/%E0%A4%A",
  "/%ff",
  "/api/v3/health/%ff",
  "/checks/%zz?q=1",
];

const UNKNOWN_NEXT = [
  "/_next",
  "/_next/",
  "/_next/zzz",
  "/_next/static",
  "/_next/image/",
  "/_next/data/build/x.json",
  "/_next/webpack-hmr",
  "/_next/static/../zzz",
  "/%5Fnext/zzz",
  "/_next%2Fzzz",
  // Spellings of a real file that Next redirects before middleware runs.
  "/_next/static/",
  "/_next/static/chunks/x.js/",
  "/_next/static//chunks/x.js",
  "/_next/static\\chunks/x.js",
  "http://front.invalid/_next/static/chunks/x.js",
];

describe("the front server's path guard", () => {
  it("is pinned to the headers the middleware sends", async () => {
    // The comparison below is only as good as this list is complete.
    const sent = await middlewareSecurityHeaders();
    expect(Object.keys(sent).sort()).toEqual([
      "cross-origin-embedder-policy",
      "cross-origin-opener-policy",
      "cross-origin-resource-policy",
      "origin-agent-cluster",
      "permissions-policy",
      "referrer-policy",
      "strict-transport-security",
      "x-content-type-options",
      "x-dns-prefetch-control",
      "x-frame-options",
      "x-permitted-cross-domain-policies",
    ]);
  });

  for (const path of MALFORMED) {
    it(`answers ${path} with a 404 and every security header`, async () => {
      const sent = await middlewareSecurityHeaders();
      const { port, reached } = await listen();
      const answer = await get(port, path);
      expectGuardAnswer(answer, sent);
      expect(answer.body).toBe("Not Found");
      expect(reached).toEqual([]);
    });
  }

  for (const path of UNKNOWN_NEXT) {
    it(`answers ${path}, which is none of Next's files, the same way`, async () => {
      const sent = await middlewareSecurityHeaders();
      const { port, reached } = await listen();
      const answer = await get(port, path);
      expectGuardAnswer(answer, sent);
      expect(reached).toEqual([]);
    });
  }

  it("answers HEAD and POST the same way", async () => {
    const sent = await middlewareSecurityHeaders();
    const { port, reached } = await listen();
    for (const method of ["HEAD", "POST", "OPTIONS"]) {
      const answer = await get(port, "/checks/%ff", method);
      expectGuardAnswer(answer, sent);
    }
    expect(reached).toEqual([]);
  });

  it("leaves HSTS off where the deployment serves plain HTTP on purpose", async () => {
    const { port } = await listen({ ALLOW_INSECURE_HTTP: "1" });
    const answer = await get(port, "/checks/%ff");
    expect(answer.status).toBe(404);
    expect(answer.headers["strict-transport-security"]).toBeUndefined();
    expect(answer.headers["x-frame-options"]).toBe("DENY");
  });

  for (const path of [
    "/checks/sql%20injection",
    "/checks/%E0%A4%A4",
    "/api%2Fv3%2Fhealth",
    "/api/v3/x/%2e%2e/scan",
    "/%61pi/v3/scan",
    "/_next/static/chunks/x.js",
    "/_next/static/chunks/pages/blog/%5Bslug%5D-d4858831b91b69f6.js",
    "/_next/static/media/font.woff2",
    "/_next/static/chunks/x.js?from=//cdn",
    "/_next/image?url=%2Ficon.png&w=64&q=75",
    "/_next/image?url=%ff",
    "/next/zzz",
    "/_nextzzz",
    "/docs/_next/zzz",
    "/",
  ]) {
    it(`hands ${path} to Next`, async () => {
      const { port, reached } = await listen();
      const answer = await get(port, path);
      expect(answer.status).toBe(200);
      expect(answer.body).toBe("handler");
      expect(reached).toEqual([path]);
    });
  }
});
