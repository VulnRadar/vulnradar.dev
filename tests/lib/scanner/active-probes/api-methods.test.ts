import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const validate = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/safe-fetch")>()),
  validateScanTarget: (...args: unknown[]) => validate(...args),
}));

const { API_METHODS_ORIGIN, probeApiMethods, sendPinned } =
  await import("@/lib/scanner/active-probes/api-methods");
type RawRequest = import("@/lib/scanner/active-probes/api-methods").RawRequest;

describe("probeApiMethods", () => {
  it("sends one OPTIONS with a made-up Origin and one TRACE with a marker", async () => {
    const sent: RawRequest[] = [];
    const r = await probeApiMethods("https://api.example.test/v1", {
      send: async (req) => {
        sent.push(req);
        return req.method === "OPTIONS"
          ? {
              status: 204,
              headers: new Headers({
                allow: "GET, OPTIONS",
                "access-control-allow-origin": API_METHODS_ORIGIN,
              }),
              body: "",
            }
          : { status: 405, headers: new Headers(), body: "" };
      },
    });
    expect(sent.map((s) => s.method)).toEqual(["OPTIONS", "TRACE"]);
    expect(sent[0]!.headers.origin).toBe(API_METHODS_ORIGIN);
    expect(sent.every((s) => s.body === undefined)).toBe(true);
    expect(r).toEqual({
      optionsStatus: 204,
      allow: "GET, OPTIONS",
      allowOrigin: API_METHODS_ORIGIN,
      allowCredentials: null,
      traceStatus: 405,
      traceEchoes: false,
    });
  });

  it("counts an echo only when it carries this request's own marker", async () => {
    const echo = await probeApiMethods("https://api.example.test/", {
      send: async (req) => ({
        status: 200,
        headers: new Headers(),
        body: `TRACE / HTTP/1.1\r\nx-vulnradar-trace: ${req.headers["x-vulnradar-trace"] ?? ""}\r\n`,
      }),
    });
    expect(echo?.traceEchoes).toBe(true);
    const page = await probeApiMethods("https://api.example.test/", {
      send: async () => ({
        status: 200,
        headers: new Headers(),
        body: "TRACE / HTTP/1.1 is a method",
      }),
    });
    expect(page?.traceEchoes).toBe(false);
  });

  it("is null when neither request got an answer, and sends nothing once cancelled", async () => {
    const send = vi.fn(async () => {
      throw new Error("refused");
    });
    expect(
      await probeApiMethods("https://api.example.test/", { send }),
    ).toBeNull();
    send.mockClear();
    const ac = new AbortController();
    ac.abort();
    expect(
      await probeApiMethods("https://api.example.test/", {
        send,
        signal: ac.signal,
      }),
    ).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("sendPinned", () => {
  let server: Server;
  let port: number;
  const seen: { method?: string; host?: string; body: string }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({ method: req.method, host: req.headers.host, body });
        if (req.method === "TRACE") {
          res.writeHead(200, { "content-type": "message/http" });
          res.end(
            `TRACE ${req.url} HTTP/1.1\r\nx-vulnradar-trace: ${req.headers["x-vulnradar-trace"]}\r\n`,
          );
          return;
        }
        if (req.url === "/big") {
          res.writeHead(200);
          res.end("x".repeat(100_000));
          return;
        }
        res.writeHead(204, { allow: "GET, OPTIONS, TRACE" });
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("sends TRACE, which fetch refuses, to the address validateScanTarget approved", async () => {
    validate.mockResolvedValue({ safe: true, resolvedIp: "127.0.0.1" });
    const r = await probeApiMethods(`http://api.example.test:${port}/v1`);
    expect(validate).toHaveBeenCalledWith(`http://api.example.test:${port}/v1`);
    expect(r).toMatchObject({
      optionsStatus: 204,
      allow: "GET, OPTIONS, TRACE",
      traceStatus: 200,
      traceEchoes: true,
    });
    expect(seen.map((s) => s.method)).toEqual(["OPTIONS", "TRACE"]);
    // The hostname travels in Host; the socket went to the approved address.
    expect(seen[0]!.host).toBe(`api.example.test:${port}`);
  });

  it("reads at most a few kilobytes of an answer", async () => {
    validate.mockResolvedValue({ safe: true, resolvedIp: "127.0.0.1" });
    const a = await sendPinned({
      method: "OPTIONS",
      url: `http://api.example.test:${port}/big`,
      headers: {},
    });
    expect(a.body.length).toBeLessThanOrEqual(8192);
  });

  it("sends a body with its length, for the depth probe", async () => {
    validate.mockResolvedValue({ safe: true, resolvedIp: "127.0.0.1" });
    seen.length = 0;
    await sendPinned({
      method: "POST",
      url: `http://api.example.test:${port}/graphql`,
      headers: { "content-type": "application/json" },
      body: '{"query":"{ a }"}',
    });
    expect(seen[0]).toMatchObject({
      method: "POST",
      body: '{"query":"{ a }"}',
    });
  });

  it("refuses an address the SSRF guard does not approve", async () => {
    validate.mockResolvedValue({ safe: false, reason: "private" });
    await expect(
      sendPinned({
        method: "TRACE",
        url: "http://169.254.169.254/",
        headers: {},
      }),
    ).rejects.toThrow(/not allowed/);
    await expect(
      sendPinned({
        method: "TRACE",
        url: "ftp://api.example.test/",
        headers: {},
      }),
    ).rejects.toThrow(/http/);
  });
});
