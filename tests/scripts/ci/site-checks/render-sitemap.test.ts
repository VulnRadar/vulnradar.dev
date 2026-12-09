import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  main,
  problemsOf,
  renderSitemap,
} from "../../../../scripts/ci/site-checks/render-sitemap.mjs";

/**
 * scripts/ci/site-checks/render-sitemap.mjs drives the runner's real
 * chromedriver and geckodriver in CI. Here it drives a fake WebDriver server
 * on 127.0.0.1 that records what it was asked and answers the page read with
 * canned facts, so the capabilities, the URL and the verdict are all pinned
 * without a browser on the machine.
 */

const BASE = "http://localhost:3000";
const ORIGIN = "http://localhost:3000";

const GOOD = {
  href: `${ORIGIN}/sitemap.xml`,
  contentType: "application/xml",
  root: "http://www.sitemaps.org/schemas/sitemap/0.9 urlset",
  sheets: [{ href: `${ORIGIN}/sitemap.css`, rules: 12 }],
  url: "block",
  loc: "block",
  link: {
    display: "block",
    before: `"en ${ORIGIN}/"`,
    height: 18,
  },
};

interface Call {
  method: string;
  url: string;
  body: unknown;
}

let calls: Call[] = [];
let facts: unknown = GOOD;
let server: Server;
let driverUrl = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ method: req.method ?? "", url: req.url ?? "", body });
      const send = (value: unknown) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ value }));
      };
      if (req.method === "POST" && req.url === "/session") {
        return send({ sessionId: "s1", capabilities: {} });
      }
      if (req.url === "/session/s1/execute/sync") return send(facts);
      return send(null);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  driverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

beforeEach(() => {
  calls = [];
  facts = GOOD;
});

function capabilities() {
  const created = calls.find((c) => c.url === "/session");
  return (
    created!.body as { capabilities: { alwaysMatch: Record<string, unknown> } }
  ).capabilities.alwaysMatch;
}

describe("the WebDriver session", () => {
  it("opens headless Chrome with background networking, updates and telemetry off", async () => {
    await renderSitemap({ base: BASE, browser: "chrome", driverUrl });
    const caps = capabilities();
    expect(caps.browserName).toBe("chrome");
    const args = (caps["goog:chromeOptions"] as { args: string[] }).args;
    expect(args).toEqual(
      expect.arrayContaining([
        "--headless",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-sync",
        "--no-first-run",
      ]),
    );
  });

  it("opens headless Firefox with updates and telemetry off", async () => {
    await renderSitemap({ base: BASE, browser: "firefox", driverUrl });
    const caps = capabilities();
    expect(caps.browserName).toBe("firefox");
    const options = caps["moz:firefoxOptions"] as {
      args: string[];
      prefs: Record<string, unknown>;
    };
    expect(options.args).toContain("-headless");
    expect(options.prefs).toMatchObject({
      "app.update.auto": false,
      "toolkit.telemetry.enabled": false,
      "datareporting.healthreport.uploadEnabled": false,
      "datareporting.policy.dataSubmissionEnabled": false,
    });
  });

  it("loads the sitemap from --base, reads the page, then closes the session", async () => {
    await renderSitemap({ base: BASE, browser: "chrome", driverUrl });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST /session",
      "POST /session/s1/url",
      "POST /session/s1/execute/sync",
      "DELETE /session/s1",
    ]);
    expect(calls[1].body).toEqual({ url: `${ORIGIN}/sitemap.xml` });
    const script = (calls[2].body as { script: string }).script;
    expect(script).toContain('getComputedStyle(link, "::before").content');
    expect(script).toContain("document.styleSheets");
  });

  it("refuses a base that is not loopback before any request", async () => {
    await expect(
      renderSitemap({
        base: "https://vulnradar.dev",
        browser: "chrome",
        driverUrl,
      }),
    ).rejects.toThrow(/loopback/);
    expect(calls).toEqual([]);
  });

  it("passes a page that applied /sitemap.css", async () => {
    const { problems } = await renderSitemap({
      base: BASE,
      browser: "firefox",
      driverUrl,
    });
    expect(problems).toEqual([]);
  });

  it.each([
    ["chrome", "Chrome"],
    ["firefox", "Firefox"],
  ])(
    "fails %s when no stylesheet applied, naming the browser",
    async (browser, label) => {
      facts = {
        ...GOOD,
        sheets: [],
        url: "inline",
        loc: "inline",
        link: { display: "none", before: "none", height: 0 },
      };
      const { problems } = await renderSitemap({
        base: BASE,
        browser,
        driverUrl,
      });
      expect(problems[0]).toBe(
        `${label}: no stylesheet applied: the xml-stylesheet instruction is missing, or the CSP refused /sitemap.css`,
      );
      for (const p of problems) expect(p.startsWith(`${label}: `)).toBe(true);
      expect(problems.length).toBe(6);
    },
  );
});

describe("problemsOf", () => {
  const check = (changes: Record<string, unknown>) =>
    problemsOf({ ...GOOD, ...changes }, ORIGIN, "Chrome");

  it("names each way the render can fall short", () => {
    expect(check({ href: "http://localhost:3000/login" })[0]).toMatch(
      /ended on .*\/login/,
    );
    expect(check({ contentType: "text/html" })[0]).toMatch(
      /read as text\/html, not as XML/,
    );
    expect(check({ root: "http://www.w3.org/1999/xhtml html" })[0]).toMatch(
      /not a sitemaps.org urlset/,
    );
    expect(
      check({
        sheets: [GOOD.sheets[0], { href: `${ORIGIN}/other.css`, rules: 1 }],
      })[0],
    ).toMatch(/2 stylesheets applied/);
    expect(
      check({ sheets: [{ href: `${ORIGIN}/sitemap.xsl`, rules: 1 }] })[0],
    ).toMatch(/sitemap.xsl, not \/sitemap.css/);
    expect(
      check({ sheets: [{ href: `${ORIGIN}/sitemap.css`, rules: 0 }] })[0],
    ).toMatch(/no rules/);
    expect(check({ loc: "inline" })).toEqual([
      "Chrome: its loc displays as inline, not block",
    ]);
    expect(check({ link: null })).toEqual([
      "Chrome: the sitemap has no xhtml:link alternate to render",
    ]);
    expect(
      check({ link: { display: "block", before: "none", height: 0 } }),
    ).toEqual([
      "Chrome: the first xhtml:link has no ::before text",
      "Chrome: the first xhtml:link is 0px tall",
    ]);
  });

  it("fails a script that returned nothing", () => {
    expect(problemsOf(null, ORIGIN, "Firefox").length).toBeGreaterThan(0);
  });
});

describe("main", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vr-render-sitemap-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const run = async (argv: string[], env: Record<string, string> = {}) => {
    const lines: string[] = [];
    const log = vi
      .spyOn(console, "log")
      .mockImplementation((l) => void lines.push(String(l)));
    const err = vi
      .spyOn(console, "error")
      .mockImplementation((l) => void lines.push(String(l)));
    try {
      return { code: await main(argv, env as NodeJS.ProcessEnv), lines };
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  };

  it("fails, never skips, when the runner has no driver", async () => {
    const { code, lines } = await run(["--base", BASE, "--browser", "chrome"]);
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(
      /::error::Chrome: CHROMEWEBDRIVER is not set/,
    );
  });

  it("fails when the driver folder holds no driver", async () => {
    const { code, lines } = await run(
      ["--base", BASE, "--browser", "firefox"],
      {
        GECKOWEBDRIVER: dir,
      },
    );
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(
      /::error::Firefox: GECKOWEBDRIVER names .* no geckodriver/,
    );
  });

  it("refuses a base that is not loopback before looking for a driver", async () => {
    const { code, lines } = await run([
      "--base",
      "http://10.0.0.5:3000",
      "--browser",
      "chrome",
    ]);
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(/loopback/);
    expect(lines.join("\n")).not.toMatch(/CHROMEWEBDRIVER/);
  });

  it("answers a missing or unknown argument with usage", async () => {
    expect((await run(["--base", BASE])).code).toBe(2);
    expect((await run(["--base", BASE, "--browser", "safari"])).code).toBe(2);
    expect((await run(["--browser", "chrome"])).code).toBe(2);
  });
});
