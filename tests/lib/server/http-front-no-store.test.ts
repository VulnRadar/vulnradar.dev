import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { ServerResponse } from "node:http";
import { noStoreApiByDefault } from "@/lib/server/http-front.mjs";

/**
 * Successful API responses went out with no caching directive, so a shared
 * proxy or the back/forward cache could keep /auth/me or /billing. The front
 * server now adds no-store to any /api response that set nothing, and leaves
 * a route's own value alone: badges, avatars and the OpenAPI document are
 * cacheable on purpose. Real sockets, because what is proved is the header
 * Node actually writes.
 */

let server: http.Server | undefined;
afterEach(
  () =>
    new Promise<void>((done) => (server ? server.close(() => done()) : done())),
);

async function cacheControlOf(
  path: string,
  respond: (res: ServerResponse) => void,
): Promise<string | null> {
  server = http.createServer((req, res) => {
    noStoreApiByDefault(req, res);
    respond(res);
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}${path}`);
  await res.text();
  return res.headers.get("cache-control");
}

const json = (res: ServerResponse) => {
  res.setHeader("Content-Type", "application/json");
  res.end('{"userId":1}');
};

describe("noStoreApiByDefault", () => {
  it.each([
    "/api/internal/auth/me",
    "/api/internal/auth/sessions",
    "/api/internal/billing",
    "/api/v4/history?page=2",
    "/api/v3/history",
  ])("adds no-store to %s when the route set nothing", async (path) => {
    expect(await cacheControlOf(path, json)).toBe("no-store");
  });

  it("keeps a cacheable value the route set itself", async () => {
    const value = "public, max-age=300, s-maxage=300";
    expect(
      await cacheControlOf("/api/badge/abc", (res) => {
        res.setHeader("Cache-Control", value);
        res.setHeader("Content-Type", "image/svg+xml");
        res.end("<svg/>");
      }),
    ).toBe(value);
  });

  it("keeps a value passed to writeHead", async () => {
    expect(
      await cacheControlOf("/api/v4/openapi.json", (res) => {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=3600, must-revalidate",
        });
        res.end("{}");
      }),
    ).toBe("public, max-age=3600, must-revalidate");
  });

  it.each([
    "/llms.txt",
    "/llms-full.txt",
    "/docs/api.md",
    "/checks/x/opengraph-image",
    "/security.txt",
    "/apiary",
  ])("leaves %s alone, outside /api", async (path) => {
    expect(await cacheControlOf(path, json)).toBeNull();
  });
});
