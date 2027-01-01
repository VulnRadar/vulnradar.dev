import { describe, it, expect } from "vitest";
import { runSyncChecks } from "@/lib/scanner/engine";
import {
  describeResponse,
  isHtmlContentType,
  scopeApplies,
  scopeOf,
} from "@/lib/scanner/response-scope";

const URL_ = "https://example.com/";

function run(
  status: number,
  headers: Record<string, string>,
  body: string,
  info = true,
  url = URL_,
) {
  const h = new Headers(headers);
  return runSyncChecks(
    url,
    h,
    body,
    null,
    undefined,
    undefined,
    info ? describeResponse(status, h, body) : undefined,
  );
}

const ids = (r: ReturnType<typeof run>) =>
  new Set(r.findings.map((f) => f.id.split("--")[0]));

describe("scopeOf", () => {
  it.each([
    ["nginx-version-404-disclosure", undefined, "any"],
    ["debug-indicators", "content", "any"],
    ["page-stack-trace-disclosed", "content", "any"],
    ["sql-error-exposure", undefined, "any"],
    ["some-secret-scanner", "secrets-extended", "any"],
    ["aws-credentials-exposed", "content", "any"],
    ["dotenv-file-content-leaked", "configuration", "any"],
    ["spring-boot-actuator-exposed", "information-disclosure", "any"],
    ["supply-chain-lockfile-exposed", "supply-chain", "any"],
    ["hsts-missing", "headers", "origin"],
    ["server-header-disclosure", "headers", "origin"],
    ["x-powered-by-exposed", "headers", "origin"],
    ["xcto-missing", "headers", "origin"],
    ["cors-wildcard", "headers", "origin"],
    ["page-cookie-missing-secure", undefined, "origin"],
    ["cookie-samesite-missing", "cookies", "origin"],
    ["doctype-missing", "headers", "html-document"],
    ["clickjack-missing", "headers", "html-document"],
    ["page-form-missing-csrf-token", "content", "html-document"],
    ["ratelimit-policy-missing", "configuration", "origin"],
    ["unencrypted-connection", "ssl", "origin"],
    ["host-header-injection", "host-validation", "origin"],
    ["x-vercel-cache", "configuration", "origin"],
    ["subdomain-takeover-fingerprint", "content", "any"],
    ["elasticsearch-api-unauthenticated", "information-disclosure", "any"],
    ["graphql-introspection", "content", "any"],
    ["exposed-api-version", "content", "any"],
    ["api-openapi-swagger-2-document", "api", "any"],
    ["api-jwt-long-lived-token", "api", "any"],
  ] as const)("%s is %s", (id, category, scope) => {
    expect(scopeOf(id, category)).toBe(scope);
  });
});

describe("scopeApplies", () => {
  it("runs everything when there is no response info", () => {
    expect(scopeApplies("html-document", undefined)).toBe(true);
  });

  it("treats an absent content type as HTML", () => {
    expect(isHtmlContentType("")).toBe(true);
    expect(isHtmlContentType("application/xhtml+xml")).toBe(true);
    expect(isHtmlContentType("application/json")).toBe(false);
  });
});

describe("response scopes in the engine", () => {
  const missingHeaders = "<!doctype html><html><body><p>hi</p></body></html>";

  it("ok200MissingHeaders: a 200 HTML page keeps every positive", () => {
    const found = ids(
      run(200, { "content-type": "text/html" }, missingHeaders),
    );
    for (const id of [
      "hsts-missing",
      "csp-missing",
      "clickjack-missing",
      "xcto-missing",
    ]) {
      expect(found.has(id), id).toBe(true);
    }
  });

  it("json404Api: origin checks fire, document checks do not", () => {
    const result = run(
      404,
      { "content-type": "application/json" },
      '{"error":"not found"}',
    );
    const found = ids(result);
    expect(found.has("hsts-missing")).toBe(true);
    expect(found.has("xcto-missing")).toBe(true);
    for (const id of [
      "doctype-missing",
      "clickjack-missing",
      "charset-meta-missing",
      "permissions-policy-missing",
      "ratelimit-policy-missing",
    ]) {
      expect(found.has(id), id).toBe(false);
    }
    expect(result.checksSkipped).toBeGreaterThan(0);
  });

  it("a key leaked in a JSON body is still found", () => {
    const found = ids(
      run(
        200,
        { "content-type": "application/json" },
        '{"key":"-----BEGIN RSA PRIVATE KEY-----\\nMIIEowIBAAKCAQEAwJ9d4Kx3Qm8vN2pL5tYh7sRfB1cZu0eXg6oI"}',
      ),
    );
    expect(found.has("private-key-exposed")).toBe(true);
  });

  it("an OpenAPI document served as JSON is still read by the API checks", () => {
    const found = ids(
      run(
        200,
        { "content-type": "application/json" },
        '{"swagger":"2.0","info":{"title":"t"},"paths":{"/a":{"get":{}}}}',
      ),
    );
    expect(found.has("api-openapi-swagger-2-document")).toBe(true);
    expect(found.has("doctype-missing")).toBe(false);
  });

  it("a 200 JSON response is held to the same scopes as a JSON 404", () => {
    const found = ids(
      run(200, { "content-type": "application/json" }, '{"ok":true}'),
    );
    expect(found.has("hsts-missing")).toBe(true);
    expect(found.has("doctype-missing")).toBe(false);
    expect(found.has("clickjack-missing")).toBe(false);
  });

  it("nginx404Version: the check that reads error pages still fires", () => {
    const page =
      "<html><head><title>404 Not Found</title></head><body><center><h1>404 Not Found</h1></center><hr><center>nginx/1.18.0</center></body></html>";
    const html = { "content-type": "text/html" };
    // Alone when only the page names the version, and merged into the
    // header's finding when the header names it too.
    expect(ids(run(404, html, page)).has("nginx-version-404-disclosure")).toBe(
      true,
    );
    const result = run(404, { ...html, server: "nginx/1.18.0" }, page);
    const found = ids(result);
    expect(found.has("server-header-disclosure")).toBe(true);
    expect(result.findings.flatMap((f) => f.alsoReportedBy ?? [])).toContain(
      "nginx-version-404-disclosure",
    );
    // A 404 is still a page the site served (owner decision T1).
    expect(found.has("doctype-missing")).toBe(true);
  });

  it("a bare JSON answer reports only server facts", () => {
    const found = ids(run(200, { "content-type": "application/json" }, "{}"));
    expect([...found].sort()).toEqual(["hsts-missing", "xcto-missing"]);
  });

  it("plain HTTP is reported when the root answers a JSON 404", () => {
    const found = ids(
      run(
        404,
        { "content-type": "application/json" },
        '{"error":"not found"}',
        true,
        "http://example.com/",
      ),
    );
    expect(found.has("unencrypted-connection")).toBe(true);
  });

  it("the GitHub Pages 404 is read for a takeover", () => {
    const found = ids(
      run(
        404,
        { "content-type": "text/html", server: "GitHub.com" },
        "<html><head><title>Site not found &middot; GitHub Pages</title></head><body><h1>404</h1><p><strong>There isn't a GitHub Pages site here.</strong></p></body></html>",
      ),
    );
    expect(found.has("subdomain-takeover-fingerprint")).toBe(true);
  });

  it("an open Elasticsearch root served as JSON is reported", () => {
    const found = ids(
      run(
        200,
        { "content-type": "application/json" },
        '{"name":"node-1","cluster_name":"prod","version":{"number":"7.17.0"},"tagline":"You Know, for Search"}',
      ),
    );
    expect(found.has("elasticsearch-api-unauthenticated")).toBe(true);
  });

  it("an X-API-Version header on a JSON API is reported", () => {
    const found = ids(
      run(
        200,
        { "content-type": "application/json", "x-api-version": "2.4.1" },
        '{"ok":true}',
      ),
    );
    expect(found.has("exposed-api-version")).toBe(true);
  });

  it("pythonTraceback500: debug-indicators still fires on a 500", () => {
    const found = ids(
      run(
        500,
        { "content-type": "text/html" },
        "<html><body><pre>Traceback (most recent call last):\n  File x</pre></body></html>",
      ),
    );
    expect(found.has("debug-indicators")).toBe(true);
    expect(found.has("clickjack-missing")).toBe(false);
  });

  it.each([
    ["alb403", 403, "<html><body><h1>403 Forbidden</h1></body></html>"],
    [
      "challenge",
      503,
      "<html><head><title>Just a moment...</title></head><body></body></html>",
    ],
  ])("%s: a refusal runs no page checks", (_n, status, body) => {
    const result = run(status, { "content-type": "text/html" }, body);
    expect(result.findings).toEqual([]);
    expect(result.checksRun).toBe(0);
  });

  it("checksRun plus checksSkipped is the same whatever the scope", () => {
    const html = run(200, { "content-type": "text/html" }, missingHeaders);
    const json = run(404, { "content-type": "application/json" }, "{}");
    expect(json.checksRun + json.checksSkipped).toBe(
      html.checksRun + html.checksSkipped,
    );
    expect(json.checksRun).toBeLessThan(html.checksRun);
  });

  it("without response info every check still runs", () => {
    const withInfo = run(404, { "content-type": "application/json" }, "{}");
    const without = run(
      404,
      { "content-type": "application/json" },
      "{}",
      false,
    );
    expect(without.checksRun).toBeGreaterThan(withInfo.checksRun);
    expect(ids(without).has("charset-meta-missing")).toBe(true);
  });
});
