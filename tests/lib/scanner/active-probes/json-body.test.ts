/** Tests that go through the JSON requests a site's own scripts send. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
  validateScanTarget: async () => ({ safe: true }),
}));

import {
  checkJsonBodyProbe,
  jsonRequests,
} from "@/lib/scanner/active-probes/json-body";
import { checkSqlInjectionProbe } from "@/lib/scanner/active-probes/sqli-error-based";

const PAGE = "https://shop.example/signin";
const find = (code: string) =>
  jsonRequests(code, PAGE).map((r) => [
    new URL(r.action).pathname,
    r.testableFields,
    r.json,
  ]);

describe("jsonRequests", () => {
  it("reads a fetch a bundler shortened, its fixed values and its open fields", () => {
    expect(
      find(
        `return fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:e,password:t,remember:!0,via:"web",tries:3})})`,
      ),
    ).toEqual([
      ["/api/login", ["email"], { remember: true, via: "web", tries: 3 }],
    ]);
  });

  it("reads an axios-style post and shorthand fields", () => {
    expect(
      find(`n.Z.post('/api/search', { q, "page-size": size }, opts)`),
    ).toEqual([["/api/search", ["q", "page-size"], {}]]);
  });

  it.each([
    ["a request that only reads", `fetch("/api/me",{method:"GET"})`],
    [
      "jQuery, which sends a form",
      `$.post("/save",{a:b});jQuery.post("/save",{a:b})`,
    ],
    [
      "another site",
      `fetch("https://api.other.example/x",{method:"POST",body:JSON.stringify({a:b})})`,
    ],
    [
      "an address put together at run time",
      "fetch(`/api/${id}`,{method:'POST',body:JSON.stringify({a:b})})",
    ],
    [
      "nested values",
      `fetch("/graphql",{method:"POST",body:JSON.stringify({query:q,variables:{id:i}})})`,
    ],
    [
      "values spread in",
      `fetch("/api/x",{method:"POST",body:JSON.stringify({...form,a:b})})`,
    ],
    [
      "only fixed values",
      `fetch("/api/ping",{method:"POST",body:JSON.stringify({v:1})})`,
    ],
    [
      "only a password",
      `fetch("/api/pw",{method:"POST",body:JSON.stringify({password:p})})`,
    ],
    ["signing out", `axios.post("/api/logout",{session:s})`],
    ["deleting", `axios.post("/api/account/delete",{reason:r})`],
  ])("leaves out %s", (_what, code) => {
    expect(find(code)).toEqual([]);
  });

  it("stays quick on a large file that never closes its objects", () => {
    const code = `fetch("/a",{method:"POST",body:JSON.stringify({`.repeat(
      15_000,
    );
    const started = performance.now();
    expect(find(code)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe("checkJsonBodyProbe", () => {
  let posts: { url: string; type: string; body: Record<string, unknown> }[];
  let answer: (body: Record<string, unknown>) => string;

  beforeEach(() => {
    posts = [];
    answer = () => `{"ok":true}`;
    mockSafeFetch.mockReset();
    mockSafeFetch.mockImplementation(
      async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          const body = JSON.parse(String(init.body));
          posts.push({
            url,
            type: new Headers(init.headers).get("content-type")!,
            body,
          });
          return new Response(answer(body));
        }
        if (url.endsWith("app.js"))
          return new Response(
            `fetch("/api/login",{method:"POST",body:JSON.stringify({email:e,password:t,via:"web"})})`,
          );
        return new Response(`<p>Sign in</p><script src="/app.js"></script>`, {
          headers: { "content-type": "text/html" },
        });
      },
    );
  });

  it("reports a database error that only the quote causes, and sends no password", async () => {
    answer = ({ email }) =>
      String(email).includes("'")
        ? `{"error":"syntax error at or near \\"'\\""}`
        : `{"error":"No such user"}`;

    const findings = await checkJsonBodyProbe(PAGE);

    expect(findings.map((f) => f.title)).toHaveLength(1);
    expect(findings[0].id).toContain("sql-injection-error-based");
    expect(findings[0].evidence).toContain(
      "through the JSON request to https://shop.example/api/login",
    );
    expect(posts.length).toBeLessThanOrEqual(5);
    for (const post of posts) {
      expect(post.type).toBe("application/json");
      expect(Object.keys(post.body).sort()).toEqual(["email", "via"]);
      expect(post.body.via).toBe("web");
    }
  });

  it("reports shell output and evaluated templates", async () => {
    answer = ({ email }) =>
      JSON.stringify({
        out: String(email).replace("$((7*13))", "91").replace("{{7*13}}", "91"),
      });
    const ids = (await checkJsonBodyProbe(PAGE)).map((f) => f.id);
    expect(ids.join(" ")).toContain("os-command-injection");
    expect(ids.join(" ")).toContain("server-side-template-injection");
  });

  it("finds nothing on an endpoint that returns the text as it came", async () => {
    answer = (body) => JSON.stringify(body);
    expect(await checkJsonBodyProbe(PAGE)).toEqual([]);
  });

  it("sends each request once in a scan, and never from the form tests", async () => {
    const tested = new Set<string>();
    await checkJsonBodyProbe(PAGE, undefined, undefined, tested);
    const sent = posts.length;
    expect(sent).toBeGreaterThan(0);
    await checkJsonBodyProbe(PAGE, undefined, undefined, tested);
    expect(posts).toHaveLength(sent);
    await checkSqlInjectionProbe(PAGE);
    expect(posts).toHaveLength(sent);
  });

  it("is not complete when a script could not be read", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("app.js")) throw new Error("timed out");
      return new Response(`<script src="/app.js"></script>`);
    });
    const notDone = vi.fn();
    await checkJsonBodyProbe(PAGE, undefined, notDone);
    expect(notDone).toHaveBeenCalled();
  });
});
