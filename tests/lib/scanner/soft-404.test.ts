import { describe, expect, it } from "vitest";
import {
  baselineAnswerFor,
  baselineUrls,
  matchesBaseline,
  printAnswer,
  readSoft404Baseline,
  similarity,
  type ProbeAnswerLike,
} from "@/lib/scanner/soft-404";

function answer(
  url: string,
  status: number,
  contentType: string,
  body: string,
  extra: Record<string, string> = {},
): ProbeAnswerLike {
  return {
    url,
    status,
    headers: new Headers({ "content-type": contentType, ...extra }),
    body,
  };
}

const ORIGIN = "https://app.example.test";

const spaShell = (nonce: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Acme Dashboard</title>` +
  `<script nonce="${nonce}" src="/assets/index-4f9c2a1b.js" type="module"></script>` +
  `<link rel="stylesheet" href="/assets/index-77ab01cd.css"></head>` +
  `<body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div>` +
  `<footer>Acme Inc. All rights reserved. Built ${Date.now()}</footer></body></html>`;

const custom404 = (path: string) =>
  `<!doctype html><html><head><title>Page not found | Acme</title></head><body>` +
  `<header><nav><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/docs">Docs</a></nav></header>` +
  `<main><h1>We could not find that page</h1><p>Nothing lives at ${path} any more. ` +
  `It may have moved, or the link you followed may be out of date. Try the search box ` +
  `or head back to the home page.</p><p>Request id ${Math.random().toString(36).slice(2)}abcdefghijklmnopqrstu</p></main>` +
  `<footer>Acme Inc. Privacy Terms Status Contact</footer></body></html>`;

async function baselineOf(
  respond: (url: string) => ProbeAnswerLike,
  scanned = `${ORIGIN}/`,
) {
  return readSoft404Baseline(scanned, async (u) => respond(u));
}

describe("baselineUrls", () => {
  it("asks for one random path when the page is at the root", () => {
    expect(baselineUrls(`${ORIGIN}/`, "0123abcd")).toEqual([
      `${ORIGIN}/0123abcd`,
    ]);
  });

  it("asks beside the scanned page and at the root otherwise", () => {
    expect(baselineUrls(`${ORIGIN}/app/settings?tab=1`, "0123abcd")).toEqual([
      `${ORIGIN}/app/0123abcd`,
      `${ORIGIN}/0123abcd`,
    ]);
  });

  it("uses a new random token each time", () => {
    const [a] = baselineUrls(`${ORIGIN}/`);
    const [b] = baselineUrls(`${ORIGIN}/`);
    expect(a).not.toBe(b);
  });
});

describe("matchesBaseline", () => {
  it("matches a single-page app's shell on any path, nonce and build time aside", async () => {
    const baseline = await baselineOf((u) =>
      answer(
        u,
        200,
        "text/html; charset=utf-8",
        spaShell("a1B2c3D4e5F6g7H8i9J0k1L2"),
      ),
    );
    const probe = answer(
      `${ORIGIN}/.env`,
      200,
      "text/html; charset=utf-8",
      spaShell("Z9y8X7w6V5u4T3s2R1q0P9o8"),
    );
    expect(matchesBaseline(probe, baseline)).toBe(true);
  });

  it("matches a custom error page served with 200 that echoes the path", async () => {
    const baseline = await baselineOf((u) =>
      answer(u, 200, "text/html", custom404(new URL(u).pathname)),
    );
    const probe = answer(
      `${ORIGIN}/.git/config`,
      200,
      "text/html",
      custom404("/.git/config"),
    );
    expect(matchesBaseline(probe, baseline)).toBe(true);
  });

  it("does not match the real file on a site with a catch-all", async () => {
    const baseline = await baselineOf((u) =>
      answer(u, 200, "text/html", spaShell("a1B2c3D4e5F6g7H8i9J0k1L2")),
    );
    const env = answer(
      `${ORIGIN}/.env`,
      200,
      "text/plain",
      "DATABASE_URL=postgres://app:secret@db/app\nAPI_KEY=abc\n",
    );
    expect(matchesBaseline(env, baseline)).toBe(false);
  });

  it("does not match an answer of another status class", async () => {
    const baseline = await baselineOf((u) =>
      answer(u, 404, "text/html", custom404(new URL(u).pathname)),
    );
    const probe = answer(
      `${ORIGIN}/admin/`,
      200,
      "text/html",
      custom404("/admin/"),
    );
    expect(matchesBaseline(probe, baseline)).toBe(false);
  });

  it("does not match a different page that shares the site's header and footer", async () => {
    const baseline = await baselineOf((u) =>
      answer(u, 200, "text/html", custom404(new URL(u).pathname)),
    );
    const realPage =
      `<!doctype html><html><head><title>Jenkins [Jenkins]</title></head><body>` +
      `<header><nav><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/docs">Docs</a></nav></header>` +
      `<main><h1>Dashboard</h1><table><tr><td>build-main</td><td>passing</td><td>last run 4 minutes ago by deploy bot</td></tr>` +
      `<tr><td>nightly-integration</td><td>failing</td><td>see console output for the failing stage</td></tr></table>` +
      `<a href="/jenkins/newJob">New Item</a> <a href="/jenkins/manage">Manage Jenkins</a></main>` +
      `<footer>Acme Inc. Privacy Terms Status Contact</footer></body></html>`;
    const probe = answer(`${ORIGIN}/jenkins/`, 200, "text/html", realPage);
    expect(matchesBaseline(probe, baseline)).toBe(false);
  });

  it("compares a HEAD answer by status, type and declared size", async () => {
    const shell = spaShell("a1B2c3D4e5F6g7H8i9J0k1L2");
    const baseline = await baselineOf((u) =>
      answer(u, 200, "text/html", shell),
    );
    const head = answer(`${ORIGIN}/.git/HEAD`, 200, "text/html", "", {
      "content-length": String(shell.length),
    });
    expect(matchesBaseline(head, baseline)).toBe(true);
    const file = answer(`${ORIGIN}/.git/HEAD`, 200, "text/plain", "", {
      "content-length": "23",
    });
    expect(matchesBaseline(file, baseline)).toBe(false);
  });

  it("compares a HEAD answer with no Content-Length by status and type alone", async () => {
    const shell = spaShell("a1B2c3D4e5F6g7H8i9J0k1L2");
    const baseline = await baselineOf((u) =>
      answer(u, 200, "text/html", shell),
    );
    const head = answer(`${ORIGIN}/.git/HEAD`, 200, "text/html", "");
    expect(matchesBaseline(head, baseline)).toBe(true);
    expect(
      matchesBaseline(
        answer(`${ORIGIN}/.git/HEAD`, 200, "text/plain", ""),
        baseline,
      ),
    ).toBe(false);
  });

  it("never matches without a baseline", () => {
    const probe = answer(`${ORIGIN}/.env`, 200, "text/html", spaShell("x"));
    expect(matchesBaseline(probe, null)).toBe(false);
    expect(matchesBaseline(probe, { sides: [] })).toBe(false);
  });

  it("matches either side: the page's directory or the root", async () => {
    const baseline = await readSoft404Baseline(
      `${ORIGIN}/blog/post`,
      async (u) =>
        new URL(u).pathname.startsWith("/blog/")
          ? answer(u, 200, "text/html", custom404(new URL(u).pathname))
          : answer(u, 404, "text/plain", "Not Found"),
    );
    expect(baseline?.sides).toHaveLength(2);
    expect(
      matchesBaseline(
        answer(
          `${ORIGIN}/blog/.env`,
          200,
          "text/html",
          custom404("/blog/.env"),
        ),
        baseline,
      ),
    ).toBe(true);
    expect(
      matchesBaseline(
        answer(`${ORIGIN}/.env`, 404, "text/plain", "Not Found"),
        baseline,
      ),
    ).toBe(true);
  });
});

describe("readSoft404Baseline", () => {
  it("leaves out a side that failed and is null when both did", async () => {
    let calls = 0;
    const one = await readSoft404Baseline(`${ORIGIN}/a/b`, async (u) => {
      calls++;
      if (new URL(u).pathname.startsWith("/a/")) throw new Error("reset");
      return answer(u, 404, "text/plain", "Not Found");
    });
    expect(calls).toBe(2);
    expect(one?.sides).toHaveLength(1);

    const none = await readSoft404Baseline(`${ORIGIN}/`, async () => {
      throw new Error("refused");
    });
    expect(none).toBeNull();
  });

  it("is null for a URL it cannot parse", async () => {
    expect(
      await readSoft404Baseline("not a url", async (u) =>
        answer(u, 404, "text/plain", ""),
      ),
    ).toBeNull();
  });
});

describe("baselineAnswerFor", () => {
  it("hands a check the answer from the probe's own directory", async () => {
    const baseline = await readSoft404Baseline(
      `${ORIGIN}/blog/post`,
      async (u) => answer(u, 404, "text/plain", new URL(u).pathname),
    );
    expect(baselineAnswerFor(baseline, `${ORIGIN}/blog/.env`)?.url).toMatch(
      /\/blog\/[0-9a-f]+$/,
    );
    expect(baselineAnswerFor(baseline, `${ORIGIN}/.env`)?.url).toMatch(
      /\/[0-9a-f]+$/,
    );
    expect(
      new URL(baselineAnswerFor(baseline, `${ORIGIN}/.env`)!.url).pathname,
    ).not.toContain("/blog/");
    expect(baselineAnswerFor(null, `${ORIGIN}/.env`)).toBeNull();
  });
});

describe("similarity", () => {
  it("is 1 for two empty bodies and 0 for one empty one", () => {
    expect(similarity(new Set(), new Set())).toBe(1);
    expect(similarity(new Set([1]), new Set())).toBe(0);
  });

  it("stays linear on a body far over the compared length", () => {
    const huge = "word ".repeat(400_000);
    const started = performance.now();
    printAnswer(answer(`${ORIGIN}/x`, 200, "text/html", huge));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
