#!/usr/bin/env node
// Proves the sitemap's stylesheet really applies in a real browser, against
// the app the job itself booted.
//
//   node scripts/ci/site-checks/render-sitemap.mjs \
//     --base http://localhost:3000 --browser chrome|firefox
//
// check-site.mjs reads the sitemap's bytes, the stylesheet's headers and the
// CSP as text. None of that shows that a browser applies the stylesheet:
// Chrome stopped running XSLT, a CSS stylesheet on an XML document is a path
// few sites exercise, and a stylesheet the CSP refused leaves the browser's
// defaults without any error a crawler could see. So this opens
// <base>/sitemap.xml in headless Chrome or Firefox through the runner's own
// chromedriver or geckodriver (GitHub's Ubuntu image points CHROMEWEBDRIVER
// and GECKOWEBDRIVER at their folders; a missing driver fails, it never
// skips) and reads, through WebDriver's execute script, what the browser
// computed: an XML document whose one stylesheet is /sitemap.css, the first
// url and its loc displayed as blocks, and the first xhtml:link displayed as a
// block with ::before text and a height. A link element has no children, so
// its height can only come from that text.
//
// --base must be a loopback address, checked before anything starts, the
// same way check-site.mjs checks it. Safari does not run on GitHub's Linux
// runners; it is checked by hand after a deploy.
//
// No dependencies.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { baseOriginOf } from "./check-site.mjs";

const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";

/**
 * Background networking, updates and telemetry off, so the only request the
 * browser makes is the one to the booted app.
 */
export const BROWSERS = {
  chrome: {
    label: "Chrome",
    env: "CHROMEWEBDRIVER",
    binary: "chromedriver",
    driverArgs: (port) => [`--port=${port}`],
    capabilities: {
      browserName: "chrome",
      "goog:chromeOptions": {
        args: [
          "--headless",
          "--disable-background-networking",
          "--disable-component-update",
          "--disable-domain-reliability",
          "--disable-sync",
          "--disable-breakpad",
          "--disable-features=Translate,OptimizationHints,MediaRouter",
          "--metrics-recording-only",
          "--no-first-run",
          "--no-default-browser-check",
        ],
      },
    },
  },
  firefox: {
    label: "Firefox",
    env: "GECKOWEBDRIVER",
    binary: "geckodriver",
    driverArgs: (port) => ["--host", "127.0.0.1", "--port", String(port)],
    capabilities: {
      browserName: "firefox",
      "moz:firefoxOptions": {
        args: ["-headless"],
        prefs: {
          "app.update.auto": false,
          "app.update.disabledForTesting": true,
          "extensions.update.enabled": false,
          "browser.search.update": false,
          "browser.safebrowsing.malware.enabled": false,
          "browser.safebrowsing.phishing.enabled": false,
          "browser.safebrowsing.downloads.enabled": false,
          "network.captive-portal-service.enabled": false,
          "network.connectivity-service.enabled": false,
          "toolkit.telemetry.enabled": false,
          "toolkit.telemetry.unified": false,
          "datareporting.healthreport.uploadEnabled": false,
          "datareporting.policy.dataSubmissionEnabled": false,
        },
      },
    },
  },
};

// Runs in the page, which is an XML document: DOM and CSSOM only.
const READ_PAGE = `
  const sitemap = ${JSON.stringify(SITEMAP_NS)};
  const xhtml = "http://www.w3.org/1999/xhtml";
  const root = document.documentElement;
  const url = document.getElementsByTagNameNS(sitemap, "url")[0];
  const loc = url ? url.getElementsByTagNameNS(sitemap, "loc")[0] : undefined;
  const link = document.getElementsByTagNameNS(xhtml, "link")[0];
  return {
    href: location.href,
    contentType: document.contentType,
    root: root ? root.namespaceURI + " " + root.localName : null,
    sheets: Array.from(document.styleSheets, (s) => {
      let rules = -1;
      try { rules = s.cssRules.length; } catch (e) {}
      return { href: s.href, rules };
    }),
    url: url ? getComputedStyle(url).display : null,
    loc: loc ? getComputedStyle(loc).display : null,
    link: link
      ? {
          display: getComputedStyle(link).display,
          before: getComputedStyle(link, "::before").content,
          height: link.getBoundingClientRect().height,
        }
      : null,
  };
`;

/** What is wrong with the page the browser rendered, one line each. */
export function problemsOf(facts, origin, label) {
  const sitemapUrl = `${origin}/sitemap.xml`;
  const f = facts ?? {};
  const out = [];
  if (f.href !== sitemapUrl) {
    out.push(`the browser ended on ${f.href}, not ${sitemapUrl}`);
  }
  if (!["application/xml", "text/xml"].includes(f.contentType)) {
    out.push(`the sitemap was read as ${f.contentType}, not as XML`);
  }
  if (f.root !== `${SITEMAP_NS} urlset`) {
    out.push(`the root element is ${f.root}, not a sitemaps.org urlset`);
  }
  const sheets = Array.isArray(f.sheets) ? f.sheets : [];
  if (sheets.length === 0) {
    out.push(
      "no stylesheet applied: the xml-stylesheet instruction is missing, or the CSP refused /sitemap.css",
    );
  } else if (sheets.length > 1) {
    out.push(
      `${sheets.length} stylesheets applied (${sheets.map((s) => s.href).join(", ")}), not only /sitemap.css`,
    );
  } else if (sheets[0].href !== `${origin}/sitemap.css`) {
    out.push(`the stylesheet applied is ${sheets[0].href}, not /sitemap.css`);
  } else if (!(sheets[0].rules > 0)) {
    out.push("/sitemap.css applied with no rules the page can read");
  }
  if (f.url !== "block")
    out.push(`the first url displays as ${f.url}, not block`);
  if (f.loc !== "block") out.push(`its loc displays as ${f.loc}, not block`);
  if (!f.link) {
    out.push("the sitemap has no xhtml:link alternate to render");
  } else {
    if (f.link.display !== "block") {
      out.push(`the first xhtml:link displays as ${f.link.display}, not block`);
    }
    if (["none", "normal", ""].includes(f.link.before ?? "")) {
      out.push("the first xhtml:link has no ::before text");
    }
    if (!(f.link.height > 0)) {
      out.push(`the first xhtml:link is ${f.link.height}px tall`);
    }
  }
  return out.map((p) => `${label}: ${p}`);
}

async function webdriver(driverUrl, method, route, body) {
  const res = await fetch(`${driverUrl}${route}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const v = json.value ?? {};
    throw new Error(
      `WebDriver ${method} ${route} answered ${res.status}: ${v.error ?? ""} ${v.message ?? ""}`.trim(),
    );
  }
  return json.value;
}

/**
 * Opens the sitemap in a headless session on a driver that is already
 * listening at driverUrl, and returns the problems found (empty when the
 * stylesheet applies) with what the browser reported.
 */
export async function renderSitemap({ base, browser, driverUrl }) {
  const origin = baseOriginOf(base);
  const spec = BROWSERS[browser];
  if (!spec)
    throw new Error(`--browser must be chrome or firefox, not ${browser}`);
  const session = await webdriver(driverUrl, "POST", "/session", {
    capabilities: { alwaysMatch: spec.capabilities },
  });
  const id = session?.sessionId;
  if (!id) throw new Error(`${spec.label}: the driver opened no session`);
  try {
    await webdriver(driverUrl, "POST", `/session/${id}/url`, {
      url: `${origin}/sitemap.xml`,
    });
    const facts = await webdriver(
      driverUrl,
      "POST",
      `/session/${id}/execute/sync`,
      {
        script: READ_PAGE,
        args: [],
      },
    );
    return { problems: problemsOf(facts, origin, spec.label), facts };
  } finally {
    await webdriver(driverUrl, "DELETE", `/session/${id}`).catch(() => {});
  }
}

/** The runner's driver binary for a browser, or an error saying what is missing. */
export function driverPath(browser, env) {
  const spec = BROWSERS[browser];
  const dir = env[spec.env];
  if (!dir) {
    throw new Error(
      `${spec.env} is not set, so there is no ${spec.binary} to drive ${spec.label}. This check fails rather than skips.`,
    );
  }
  const file = path.join(dir, spec.binary);
  if (!existsSync(file)) {
    throw new Error(`${spec.env} names ${dir}, which holds no ${spec.binary}.`);
  }
  return file;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startDriver(file, browser) {
  const port = await freePort();
  const child = spawn(file, BROWSERS[browser].driverArgs(port), {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const keep = (chunk) => {
    output = (output + chunk).slice(-4000);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  let exited = null;
  child.once("exit", (code) => {
    exited = code;
  });
  child.once("error", (error) => {
    exited = error.message;
  });
  const driverUrl = `http://127.0.0.1:${port}`;
  const stop = () => {
    if (exited === null) child.kill();
  };
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (exited !== null) break;
    const ready = await fetch(`${driverUrl}/status`, {
      signal: AbortSignal.timeout(2_000),
    })
      .then((r) => r.json())
      .then((j) => j.value?.ready === true)
      .catch(() => false);
    if (ready) return { driverUrl, stop };
    await new Promise((r) => setTimeout(r, 250));
  }
  stop();
  throw new Error(
    `${BROWSERS[browser].binary} did not become ready${exited !== null ? ` (it exited: ${exited})` : ""}. ${output.trim()}`,
  );
}

function argValue(argv, name) {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

// Workflow commands are one line, so a message cannot carry its own.
function plain(text) {
  return String(text).replace(/[\r\n%]+/g, " ");
}

export async function main(argv, env = process.env) {
  const base = argValue(argv, "--base");
  const browser = argValue(argv, "--browser");
  if (!base || !Object.hasOwn(BROWSERS, browser ?? "")) {
    console.error(
      "usage: render-sitemap.mjs --base <origin> --browser chrome|firefox",
    );
    return 2;
  }
  const label = BROWSERS[browser].label;
  let driver;
  try {
    const origin = baseOriginOf(base);
    driver = await startDriver(driverPath(browser, env), browser);
    const { problems } = await renderSitemap({
      base: origin,
      browser,
      driverUrl: driver.driverUrl,
    });
    for (const p of problems) console.log(`::error::${plain(p)}`);
    if (problems.length > 0) return 1;
    console.log(`${label} applied /sitemap.css to ${origin}/sitemap.xml.`);
    return 0;
  } catch (error) {
    console.log(`::error::${label}: ${plain(error.message)}`);
    return 1;
  } finally {
    driver?.stop();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await main(process.argv.slice(2));
}
