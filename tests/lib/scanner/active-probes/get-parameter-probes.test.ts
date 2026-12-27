/**
 * The probes that test a page's GET parameters, against small fake
 * servers. Each has the flaw served for real and the look-alikes that must
 * stay quiet: a report here says someone's site is broken, so a page that only
 * resembles the proof is the case that matters most.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HOST = "https://shop.test";
const page = vi.fn<() => string>();

vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: vi.fn(async () => ({
    safe: true,
    resolvedIp: "93.184.216.34",
  })),
  safeFetch: vi.fn(async () => new Response(page())),
  pinToResolvedIp: (url: string, _ip: string, init: RequestInit) => ({
    url,
    init,
  }),
}));

import {
  comparableText,
  createProbeContext,
  injectionPoints,
} from "@/lib/scanner/active-probes/context";
import { checkCrlfInjectionProbe } from "@/lib/scanner/active-probes/crlf-injection";
import { checkPathTraversalProbe } from "@/lib/scanner/active-probes/path-traversal";
import { checkSqlBooleanProbe } from "@/lib/scanner/active-probes/sqli-boolean";
import { checkSqlTimeProbe } from "@/lib/scanner/active-probes/sqli-time";
import { checkXssParameterProbe } from "@/lib/scanner/active-probes/xss-parameter";
import {
  CONFIG_SCANNER_ACTIVE_PROBE_MAX_REQUESTS,
  CONFIG_SCANNER_ACTIVE_PROBE_SCAN_MAX_REQUESTS,
} from "@/lib/config/config-values";
import type { ProvenTarget } from "@/lib/domains/target-proof";
import { assertLinear } from "../inventory/_assert-linear";

type Server = (url: URL) => Response;
const requests: { url: URL; init: RequestInit }[] = [];
const everyRequest: typeof requests = [];

function serve(server: Server) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      requests.push({ url, init });
      return server(url);
    }),
  );
}

const newProof = () => ({ host: "shop.test" }) as unknown as ProvenTarget;
async function context(
  html: string,
  {
    url = `${HOST}/`,
    proof = newProof(),
    signal,
    ms = 60_000,
  }: {
    url?: string;
    proof?: ProvenTarget;
    signal?: AbortSignal;
    ms?: number;
  } = {},
) {
  page.mockReturnValue(html);
  const ctx = await createProbeContext(url, proof, Date.now() + ms, signal);
  if (!ctx) throw new Error("no context");
  return ctx;
}

const html = (body: string, status = 200) =>
  new Response(`<html><body>${body}</body></html>`, {
    status,
    headers: { "content-type": "text/html" },
  });
const link = (href: string) => `<a href="${href}">x</a>`;

const PASSWD =
  "root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\n";

beforeEach(() => {
  requests.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  everyRequest.push(...requests);
});

describe("the parameters it tests", () => {
  const keys = (body: string, url = `${HOST}/list?sort=name`) =>
    injectionPoints(body, url).map(
      (p) => `${new URL(p.url).pathname} ${p.param}=${p.value}`,
    );

  it("reads the address, the links and the GET forms, each once", () => {
    expect(
      keys(
        `${link("/item?id=7&amp;ref=a")}${link("/item?id=9")}
         <form action="/search"><input type="hidden" name="k" value="v"><input name="q"></form>
         <form action="/find" method="get"><input name="term"></form>`,
      ),
    ).toEqual([
      "/list sort=name",
      "/search q=1",
      "/find term=1",
      "/item id=7",
      "/item ref=a",
    ]);
  });

  it("leaves other hosts, sign-out links and links that delete alone", () => {
    expect(
      keys(
        [
          link("https://other.test/item?id=7"),
          link("/logout?next=/"),
          link("/items/delete?id=3"),
          link("/items?action=delete&id=3"),
          link("javascript:go('?a=1')"),
          link("http://["),
        ].join(""),
        `${HOST}/`,
      ),
    ).toEqual([]);
  });
});

describe("path traversal", () => {
  const files =
    (read: (name: string) => string | null): Server =>
    (url) => {
      const body = read(url.searchParams.get("file") ?? "");
      return body === null ? html("Not found", 404) : new Response(body);
    };
  const run = async () =>
    checkPathTraversalProbe(await context(link("/get?file=guide.pdf")));

  it("reports a parameter that hands back /etc/passwd", async () => {
    serve(files((f) => (f.endsWith("etc/passwd") ? PASSWD : null)));
    const [finding, ...rest] = await run();
    expect(rest).toEqual([]);
    expect(finding.id).toMatch(/^path-traversal-file-read--/);
    expect(finding.severity).toBe("critical");
    expect(finding.evidence).toContain(`${HOST}/get`);
    // The file itself is never kept.
    expect(finding.evidence).not.toContain("daemon");
  });

  it("gets past a filter that strips ../ once, and one that decodes late", async () => {
    serve(
      files((f) =>
        !f.startsWith("/") &&
        /^\.\.\/.*etc\/passwd$/.test(f.replaceAll("../", ""))
          ? PASSWD
          : null,
      ),
    );
    expect(await run()).toHaveLength(1);
    serve(files((f) => (/^\.\.%2f.*passwd$/.test(f) ? PASSWD : null)));
    expect(await run()).toHaveLength(1);
  });

  it("reports win.ini on Windows", async () => {
    serve(
      files((f) =>
        f.endsWith("windows\\win.ini")
          ? "; for 16-bit app support\r\n[fonts]\r\n[extensions]\r\n"
          : null,
      ),
    );
    expect(await run()).toHaveLength(1);
  });

  it.each<[string, (f: string) => string | null]>([
    ["a tutorial that always prints the file", () => PASSWD],
    [
      "a page that shows it for any unknown name",
      (f) => (f === "guide.pdf" ? "%PDF" : PASSWD),
    ],
    ["a page that repeats the path", (f) => `No file called ${f}`],
    ["a page with only the root line", () => "root:x:0:0:root"],
    ["a 404", () => null],
  ])("stays quiet for %s", async (_, read) => {
    serve(files(read));
    expect(await run()).toEqual([]);
  });

  it("asks only parameters that look like a file", async () => {
    serve(() => html("ok"));
    await checkPathTraversalProbe(
      await context(link("/item?id=7&amp;size=xl")),
    );
    expect(requests).toEqual([]);
  });

  it("has patterns that stay linear on a hostile page", () => {
    assertLinear(/(?:^|[\s>"'`]|\\n)root:[^:\s]{0,64}:0:0:/);
    assertLinear(
      /(?:[\s>"'`]|\\n)(?!root:)[a-z_][a-z0-9_-]{0,31}:[^:\s]{0,64}:\d{1,6}:\d{1,6}:/,
    );
  });
});

describe("blind SQL injection", () => {
  /** Works out the comparison a query would, or null when the value is not a
   *  complete comparison in that position. */
  const compares = (value: string, shape: RegExp): boolean | null => {
    const m = shape.exec(value);
    return m && (m[2] === m[3]) === (m[1] === "AND");
  };
  const run = async (href: string) =>
    checkSqlBooleanProbe(await context(link(href)));

  it.each<[string, RegExp]>([
    ["a quoted value", /^7' (AND|AND NOT) '(\d+)'='(\d+)$/],
    ["a number", /^7 (AND|AND NOT) (\d+)=(\d+)$/],
    ["a LIKE pattern", /^7%' (AND|AND NOT) '(\d+)%'='(\d+)$/],
  ])("reports %s that reaches the query", async (_, shape) => {
    serve((url) => {
      const id = url.searchParams.get("id") ?? "";
      const found = id === "7" || compares(id, shape) === true;
      return html(found ? "Blue kettle" : "Nothing here", found ? 200 : 404);
    });
    const findings = await run("/item?id=7");
    expect(findings).toHaveLength(1);
    expect(findings[0].id).toMatch(/^sql-injection-boolean--/);
  });

  it("reports it on a page that repeats the search and rotates a nonce", async () => {
    let n = 0;
    serve((url) => {
      const q = url.searchParams.get("q") ?? "";
      const hit =
        q === "tea" ||
        compares(q, /^tea' (AND|AND NOT) '(\d+)'='(\d+)$/) === true;
      const shown = q.replaceAll("'", "&#39;");
      return html(
        `<script nonce="${n++}">var t=${n}</script>Results for ${shown}: ${hit ? "Tea pot" : "none"}`,
      );
    });
    expect(await run("/s?q=tea")).toHaveLength(1);
  });

  it.each<[string, Server]>([
    ["a page that ignores the parameter", () => html("Same page")],
    [
      "a search that looks the text up as it is",
      (u) =>
        html(u.searchParams.get("id") === "7" ? "Blue kettle" : "No results"),
    ],
    [
      "a search that matches any word",
      (u) => {
        const words = new Set(u.searchParams.get("id")!.match(/\w+/g));
        return html([...words].sort().join(", "));
      },
    ],
    [
      "a search that counts the words",
      (u) =>
        html(
          `${new Set(u.searchParams.get("id")!.match(/\w+/g)).size > 3 ? "many" : "few"}`,
        ),
    ],
    [
      "a page that differs on every load",
      () => html(`Visitor ${Math.random()}`),
    ],
    [
      "a firewall that refuses some requests",
      (u) => {
        const m = /'(\d+)'='(\d+)$/.exec(u.searchParams.get("id")!);
        return m && m[1] !== m[2] ? html("Blocked", 403) : html("Blue kettle");
      },
    ],
  ])("stays quiet for %s", async (_, server) => {
    serve(server);
    expect(await run("/item?id=7")).toEqual([]);
  });

  it("only ever narrows a query", async () => {
    serve(() => html("Same page"));
    await run("/item?id=7");
    for (const { url } of requests)
      expect(url.searchParams.get("id")).not.toMatch(
        /\bor\b|;|--|sleep|union/i,
      );
  });
});

describe("blind SQL injection by timing", () => {
  /** A site whose answers take `seconds(id)`, on a clock nobody waits for. */
  const slow = (seconds: (id: string) => number, body = () => "Same page") => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    serve((url) => {
      now += 40 + 1000 * seconds(url.searchParams.get("id") ?? "");
      return html(body());
    });
  };
  const asked = (id: string, shape: RegExp) => Number(shape.exec(id)?.[1] ?? 0);
  const run = async () => checkSqlTimeProbe(await context(link("/item?id=7")));
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const MYSQL = "\\(SELECT 1 FROM \\(SELECT SLEEP\\((\\d)\\)\\)x\\)=1";
  const POSTGRES = "\\(SELECT 1 FROM PG_SLEEP\\((\\d)\\)\\)=1";
  it.each([
    ["a number in MySQL", `^7 AND ${MYSQL}$`],
    ["a quoted value in MySQL", `^7' AND ${MYSQL} AND '1'='1$`],
    ["a LIKE pattern in PostgreSQL", `^7%' AND ${POSTGRES} AND '1%'='1$`],
  ])("reports %s that reaches the query", async (_, shape) => {
    slow((id) => asked(id, new RegExp(shape)));
    const findings = await run();
    expect(findings).toHaveLength(1);
    expect(findings[0].id).toMatch(/^sql-injection-time--/);
    expect(findings[0].evidence).toContain("it took 1.0, 0.0, 2.0, 0.0, 1.0");
  });

  it("reports a value that two queries use", async () => {
    slow((id) => asked(id, new RegExp(`^7 AND ${MYSQL}$`)) * 2);
    expect(await run()).toHaveLength(1);
  });

  let n = 0;
  it.each<[string, (id: string) => number]>([
    ["a page that ignores the parameter", () => 0],
    ["a page that is always slow", () => 2],
    ["a page that is slow now and then", () => (n++ % 3 === 2 ? 2 : 0)],
    ["a firewall that holds odd values", (id) => (id === "7" ? 0 : 2)],
    ["a firewall that holds the word", (id) => (/SLEEP/.test(id) ? 2 : 0)],
    [
      "a page that grows with the number but not in step",
      (id) => asked(id, /SLEEP\((\d)/) ** 2,
    ],
  ])("stays quiet for %s", async (_, seconds) => {
    slow(seconds);
    expect(await run()).toEqual([]);
  });

  it("does not report again what the comparison proved", async () => {
    slow(
      (id) => asked(id, new RegExp(`^7 AND ${POSTGRES}$`)),
      () =>
        / AND (\d+)=(?!\1$)\d+$/.test(
          requests.at(-1)!.url.searchParams.get("id")!,
        ) && !/NOT/.test(requests.at(-1)!.url.searchParams.get("id")!)
          ? "Nothing"
          : "Kettle",
    );
    const ctx = await context(link("/item?id=7"));
    expect(await checkSqlBooleanProbe(ctx)).toHaveLength(1);
    const before = requests.length;
    expect(await checkSqlTimeProbe(ctx)).toEqual([]);
    expect(requests).toHaveLength(before);
  });

  it("only ever narrows a query, and pauses two seconds at most", async () => {
    slow((id) => asked(id, /SLEEP\((\d)/));
    await run();
    slow(() => 0);
    await run();
    for (const { url } of requests) {
      const id = url.searchParams.get("id")!;
      expect(id).not.toMatch(/\bor\b|;|--|union/i);
      expect(asked(id, /SLEEP\((\d+)\)/)).toBeLessThanOrEqual(2);
      // Never beside a column, where it would pause once for every row.
      expect(id.replace(/\(SELECT 1 FROM .*\)=1/, "")).not.toMatch(/sleep/i);
    }
  });
});

describe("header injection", () => {
  const run = async () =>
    checkCrlfInjectionProbe(await context(link("/go?to=/home")));
  /** A server that writes the value into its headers without checking it. */
  const writes =
    (decode: (v: string) => string): Server =>
    (url) => {
      const [first, ...lines] = decode(url.searchParams.get("to")!).split(
        "\r\n",
      );
      const headers = new Headers({ location: encodeURI(first) });
      for (const line of lines) {
        const at = line.indexOf(":");
        headers.set(line.slice(0, at), line.slice(at + 1).trim());
      }
      return new Response(null, { status: 302, headers });
    };

  it.each<[string, (v: string) => string]>([
    ["as sent", (v) => v],
    ["after a second decode", (v) => decodeURIComponent(v)],
    [
      "after characters are cut to a byte",
      (v) =>
        v.replace(/[\u0100-\uffff]/g, (c) =>
          String.fromCharCode(c.charCodeAt(0) & 0xff),
        ),
    ],
  ])("reports a line break that starts a header %s", async (_, decode) => {
    serve(writes(decode));
    const findings = await run();
    expect(findings).toHaveLength(1);
    expect(findings[0].id).toMatch(/^crlf-header-injection--/);
  });

  it.each<[string, Server]>([
    [
      "the value stays inside one header",
      (u) =>
        new Response(null, {
          status: 302,
          headers: { location: encodeURI(u.searchParams.get("to")!) },
        }),
    ],
    [
      "the value is printed on the page",
      (u) => html(u.searchParams.get("to")!),
    ],
    [
      "a server always sends a header with that name",
      () => new Response("", { headers: { "x-vulnradar-probe": "1" } }),
    ],
  ])("stays quiet when %s", async (_, server) => {
    serve(server);
    expect(await run()).toEqual([]);
  });
});

describe("XSS in a parameter", () => {
  const run = async (server: (q: string) => string | Response) => {
    serve((url) => {
      const answer = server(url.searchParams.get("q")!);
      return typeof answer === "string" ? html(answer) : answer;
    });
    return checkXssParameterProbe(await context(link("/s?q=tea")));
  };
  const text = (q: string) => q.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const quoted = (q: string) => text(q).replace(/"/g, "&quot;");

  it.each<[string, (q: string) => string, string]>([
    ["text", (q) => `<p>Results for ${q}</p>`, "the page's text"],
    ["a title", (q) => `<title>${q}</title>`, "a <title>"],
    ["a textarea", (q) => `<textarea>${q}</textarea>`, "a <textarea>"],
    ["a script", (q) => `<script>var q="${q}"</script>`, "a <script>"],
    ["a comment", (q) => `<!-- q: ${q} -->`, "a comment"],
    [
      "a quoted attribute",
      (q) => `<input value="${q}">`,
      "the value attribute",
    ],
    [
      "a single-quoted attribute that only escapes double quotes",
      (q) => `<input value='${quoted(q)}'>`,
      "the value attribute",
    ],
    [
      "an attribute without quotes",
      (q) => `<input value=${quoted(q)}>`,
      "the value attribute",
    ],
    [
      "a link's address",
      (q) => `<a href="${quoted(q)}">Next</a>`,
      "the start of the href",
    ],
  ])("reports a value printed raw in %s", async (_, server, where) => {
    const findings = await run(server);
    expect(findings).toHaveLength(1);
    expect(findings[0].id).toMatch(/^reflected-parameter-xss--/);
    expect(findings[0].evidence).toContain(where);
  });

  it.each<[string, (q: string) => string | Response]>([
    ["text that is escaped", (q) => `<p>Results for ${text(q)}</p>`],
    [
      "a title and a box that are escaped",
      (q) => `<title>${text(q)}</title><textarea>${text(q)}</textarea>`,
    ],
    ["an attribute that is escaped", (q) => `<input value="${quoted(q)}">`],
    [
      "a script value written as JSON with < escaped",
      (q) =>
        `<script>var q=${JSON.stringify(q).replace(/</g, "\\u003c")}</script>`,
    ],
    [
      "a comment that drops angle brackets",
      (q) => `<!-- ${q.replace(/[<>]/g, "")} -->`,
    ],
    ["an address on this site", (q) => `<a href="/s?q=${quoted(q)}">Next</a>`],
    ["an image's address", (q) => `<img src="${quoted(q)}">`],
    [
      "a part no browser with scripts shows",
      (q) => `<noscript>${q}</noscript>`,
    ],
    ["a page that ignores it", () => "Same page"],
    [
      "an answer that is not a page",
      (q) =>
        new Response(JSON.stringify({ q }), {
          headers: { "content-type": "application/json" },
        }),
    ],
    [
      "a redirect's body",
      (q) =>
        new Response(`Moved to ${q}`, {
          status: 302,
          headers: { "content-type": "text/html", location: "/" },
        }),
    ],
  ])("stays quiet for %s", async (_, server) => {
    expect(await run(server)).toEqual([]);
  });

  it("asks once when the value is not printed", async () => {
    await run(() => "Same page");
    expect(requests).toHaveLength(1);
  });
});

describe("what one scan may send", () => {
  const manyLinks = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => link(`/p${from + i}?a=1`)).join("");

  it("stops one probe at its cap and says it did not finish", async () => {
    serve(() => html("Same page"));
    const ctx = await context(manyLinks(60));
    await checkCrlfInjectionProbe(ctx);
    expect(requests).toHaveLength(CONFIG_SCANNER_ACTIVE_PROBE_MAX_REQUESTS);
    expect(ctx.incomplete).toBe(true);
  });

  it("holds the scan's cap across a crawl's pages", async () => {
    serve(() => html("Same page"));
    const proof = newProof();
    for (let i = 0; i < 12; i++)
      await checkCrlfInjectionProbe(
        await context(manyLinks(20, i * 100), { proof }),
      );
    expect(requests).toHaveLength(
      CONFIG_SCANNER_ACTIVE_PROBE_SCAN_MAX_REQUESTS,
    );
  });

  it("tests a link that is on every page once", async () => {
    serve(() => html("Same page"));
    const proof = newProof();
    await checkCrlfInjectionProbe(await context(manyLinks(1), { proof }));
    const once = requests.length;
    const again = await context(manyLinks(1), { proof });
    await checkCrlfInjectionProbe(again);
    expect(requests).toHaveLength(once);
    expect(again.incomplete).toBe(false);
  });

  it("stops at the first sign the site is limiting it", async () => {
    serve(() => html("Slow down", 429));
    const ctx = await context(manyLinks(5));
    await Promise.all([
      checkCrlfInjectionProbe(ctx),
      checkSqlBooleanProbe(ctx),
    ]);
    // One in flight for each probe, and nothing after the answers.
    expect(requests.length).toBeLessThanOrEqual(2);
    expect(ctx.incomplete).toBe(true);
  });

  it("sends nothing once the scan is cancelled or out of time", async () => {
    serve(() => html("Same page"));
    const cancel = new AbortController();
    const cancelled = await context(manyLinks(5), { signal: cancel.signal });
    cancel.abort();
    await checkCrlfInjectionProbe(cancelled);
    const late = await context(manyLinks(5), { ms: 0 });
    await checkCrlfInjectionProbe(late);
    expect(requests).toEqual([]);
    expect([cancelled.incomplete, late.incomplete]).toEqual([true, true]);
  });
});

it("compares what a visitor reads, without scripts or the sent value", () => {
  const answer = {
    status: 200,
    headers: new Headers(),
    ms: 0,
    body: `<style>a{}</style><p>Results  for a&#39;b</p><script>x=1</script>`,
  };
  expect(comparableText(answer, ["a'b"])).toBe("200 Results for");
});

it("only ever read, from this host, in every test above", () => {
  expect(everyRequest.length).toBeGreaterThan(100);
  for (const { url, init } of everyRequest) {
    expect(url.host).toBe("shop.test");
    expect(init.method ?? "GET").toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.redirect).toBe("manual");
  }
});
