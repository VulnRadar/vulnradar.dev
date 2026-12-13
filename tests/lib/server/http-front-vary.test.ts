import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { ServerResponse } from "node:http";
import { varyPagesByLocale } from "@/lib/server/http-front.mjs";

/**
 * Next's app-page runtime sets Vary to its router list just before a page
 * renders, replacing whatever middleware put there, so the language Vary is
 * added by the front server as the head goes out. Real sockets, because
 * what is proved is the header Node actually writes.
 */

let server: http.Server | undefined;
afterEach(
  () =>
    new Promise<void>((done) => (server ? server.close(() => done()) : done())),
);

async function varyOf(
  respond: (res: ServerResponse) => void,
): Promise<string | undefined> {
  server = http.createServer((_req, res) => {
    varyPagesByLocale(res);
    respond(res);
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/`);
  await res.text();
  return res.headers.get("vary") ?? undefined;
}

const NEXT_PAGE_VARY =
  "rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch";

describe("varyPagesByLocale", () => {
  it("adds Cookie and Accept-Language to a page response's Vary", async () => {
    const vary = await varyOf((res) => {
      res.setHeader("Vary", NEXT_PAGE_VARY);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end("<html></html>");
    });
    expect(vary).toBe(`${NEXT_PAGE_VARY}, Cookie, Accept-Language`);
  });

  it("also covers a head written with an explicit writeHead", async () => {
    const vary = await varyOf((res) => {
      res.setHeader("Vary", NEXT_PAGE_VARY);
      res.writeHead(200, { "Content-Type": "text/x-component" });
      res.end("0:[]");
    });
    expect(vary).toBe(`${NEXT_PAGE_VARY}, Cookie, Accept-Language`);
  });

  it("adds only what is missing", async () => {
    const vary = await varyOf((res) => {
      res.setHeader("Vary", `${NEXT_PAGE_VARY}, Cookie`);
      res.end();
    });
    expect(vary).toBe(`${NEXT_PAGE_VARY}, Cookie, Accept-Language`);
  });

  it("leaves a response that is not a page alone", async () => {
    expect(await varyOf((res) => res.end("{}"))).toBeUndefined();
    expect(
      await varyOf((res) => {
        res.setHeader("Vary", "Origin");
        res.end("{}");
      }),
    ).toBe("Origin");
  });
});
