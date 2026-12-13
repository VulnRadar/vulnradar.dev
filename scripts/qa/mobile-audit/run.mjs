// Mobile layout measurement over CDP.
//
//   node scripts/qa/mobile-audit/run.mjs --base https://staging.example.com --vp 390x844 --tag run1 [--menu] [path ...]
//
// With no path it measures every page named in budgets.json. Output goes under
// $MOBILE_AUDIT_DIR (default .mobile-audit): <tag>/<vp>/<slug>.json for the
// measurement and <tag>/<vp>/<slug>.{fold,full,end,menu}.png for the screenshots.
// Plain GETs and scrolling only: no form is filled and nothing is submitted.
// Exits 1 if any page failed to load or measure.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./cdp.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const analyzer = readFileSync(join(here, "analyze.js"), "utf8");
const budgets = JSON.parse(readFileSync(join(here, "budgets.json"), "utf8"));

const args = process.argv.slice(2);
const opt = {
  base: null,
  vp: "390x844",
  tag: "local",
  menu: false,
  wait: 1200,
  settle: 0,
};
const paths = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--base") opt.base = args[++i];
  else if (a === "--vp") opt.vp = args[++i];
  else if (a === "--tag") opt.tag = args[++i];
  else if (a === "--menu") opt.menu = true;
  else if (a === "--settle") opt.settle = Number(args[++i]);
  else paths.push(a);
}
if (!opt.base || !/^https?:\/\/[^/\s]+\/?$/.test(opt.base)) {
  console.error(
    "--base must be an origin such as https://staging.example.com (http or https, no path)",
  );
  process.exit(2);
}
opt.base = opt.base.replace(/\/$/, "");
const vpMatch = /^(\d+)x(\d+)$/.exec(opt.vp);
if (!vpMatch) {
  console.error("--vp must look like 390x844");
  process.exit(2);
}
const [W, H] = [Number(vpMatch[1]), Number(vpMatch[2])];
if (paths.length === 0) paths.push(...Object.keys(budgets.pages));

const slug = (p) =>
  p === "/"
    ? "home"
    : p
        .replace(/^\//, "")
        .replace(/[^A-Za-z0-9]+/g, "_")
        .slice(0, 80);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const c = await launch();
const major =
  (c.version?.Browser || "Chrome/130").split("/")[1]?.split(".")[0] || "130";
const full = c.version?.Browser?.split("/")[1] || `${major}.0.0.0`;
const UA = `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`;

await c.send("Page.enable");
await c.send("Network.enable");
await c.send("Runtime.enable");
await c.send("Network.setCacheDisabled", { cacheDisabled: true });
await c.send("Emulation.setDeviceMetricsOverride", {
  width: W,
  height: H,
  deviceScaleFactor: 2,
  mobile: true,
  screenWidth: W,
  screenHeight: H,
});
await c.send("Emulation.setTouchEmulationEnabled", {
  enabled: true,
  maxTouchPoints: 5,
});
await c.send("Emulation.setUserAgentOverride", {
  userAgent: UA,
  platform: "Linux armv81",
  userAgentMetadata: {
    brands: [
      { brand: "Chromium", version: major },
      { brand: "Google Chrome", version: major },
      { brand: "Not_A Brand", version: "24" },
    ],
    fullVersionList: [
      { brand: "Chromium", version: full },
      { brand: "Google Chrome", version: full },
      { brand: "Not_A Brand", version: "24.0.0.0" },
    ],
    platform: "Android",
    platformVersion: "14.0.0",
    architecture: "",
    model: "Pixel 8",
    mobile: true,
  },
});

async function load(url) {
  let inflight = 0;
  let lastActivity = Date.now();
  let docStatus = null;
  let docUrl = null;
  const off = c.on((m) => {
    if (m.method === "Network.requestWillBeSent") {
      inflight++;
      lastActivity = Date.now();
    } else if (
      m.method === "Network.loadingFinished" ||
      m.method === "Network.loadingFailed"
    ) {
      inflight = Math.max(0, inflight - 1);
      lastActivity = Date.now();
    } else if (
      m.method === "Network.responseReceived" &&
      m.params.type === "Document" &&
      docStatus === null
    ) {
      docStatus = m.params.response.status;
      docUrl = m.params.response.url;
    }
  });
  const loaded = c.waitFor("Page.loadEventFired", 45000);
  await c.send("Page.navigate", { url });
  await loaded;
  const idle = async (cap = 20000) => {
    const s = Date.now();
    while (Date.now() - s < cap) {
      if (inflight === 0 && Date.now() - lastActivity > opt.wait) break;
      await sleep(150);
    }
  };
  await idle();
  // Scroll the whole page once so lazy content is in the DOM before it is measured.
  await c.evaluate(
    `(async () => { const h = () => document.documentElement.scrollHeight; let y = 0; for (let i = 0; i < 70 && y < h(); i++) { y += Math.round(innerHeight * 0.8); window.scrollTo(0, y); await new Promise(r => setTimeout(r, 90)); } window.scrollTo(0, 0); await new Promise(r => setTimeout(r, 350)); return h(); })()`,
  );
  await idle(8000);
  if (opt.settle) await sleep(opt.settle);
  off();
  return { docStatus, docUrl };
}

async function shoot(file, w, h, beyond, noClip) {
  const params = { format: "png", captureBeyondViewport: beyond };
  if (!noClip) params.clip = { x: 0, y: 0, width: w, height: h, scale: 1 };
  const r = await c.send("Page.captureScreenshot", params);
  if (r.result?.data) writeFileSync(file, Buffer.from(r.result.data, "base64"));
}

const root = process.env.MOBILE_AUDIT_DIR || ".mobile-audit";
const outDir = join(root, opt.tag, opt.vp);
mkdirSync(outDir, { recursive: true });

let failed = 0;
for (const p of paths) {
  const url = p.startsWith("http") ? p : opt.base + p;
  const sg = slug(p.startsWith("http") ? new URL(p).pathname : p);
  let meta;
  try {
    meta = await load(url);
  } catch (e) {
    console.error("load failed", p, e.message);
    failed++;
    continue;
  }
  let res;
  try {
    await c.evaluate(`window.__TARGET_W=${W};window.__TARGET_H=${H};true`);
    res = await c.evaluate(analyzer);
  } catch (e) {
    console.error("analyze failed", p, e.message);
    failed++;
    continue;
  }
  res.requested = p;
  res.docStatus = meta.docStatus;
  res.finalUrl = meta.docUrl;
  res.viewport = opt.vp;

  const sw = Math.max(res.layoutW, res.scrollWidth);
  const fh = Math.min(res.scrollHeight, 9000);
  await shoot(join(outDir, sg + ".fold.png"), res.layoutW, res.layoutH, false);
  await shoot(join(outDir, sg + ".full.png"), sw, fh, true);
  await c.evaluate(
    `window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })`,
  );
  await sleep(500);
  await shoot(
    join(outDir, sg + ".end.png"),
    res.layoutW,
    res.layoutH,
    false,
    true,
  );
  await c.evaluate(`window.scrollTo({ top: 0, behavior: "instant" })`);
  await sleep(300);

  if (opt.menu) {
    const clicked = await c.evaluate(`(() => {
      const cands = [...document.querySelectorAll('header button, nav button, button[aria-label]')].filter(b => b.offsetParent !== null);
      const pick = cands.find(b => /menu|navigation|nav/i.test(b.getAttribute('aria-label') || '')) || cands[0];
      if (!pick) return null;
      const r = pick.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: pick.getAttribute('aria-label') || pick.textContent.trim().slice(0, 30), w: r.width, h: r.height };
    })()`);
    if (clicked) {
      for (const type of ["mousePressed", "mouseReleased"])
        await c.send("Input.dispatchMouseEvent", {
          type,
          x: clicked.x,
          y: clicked.y,
          button: "left",
          clickCount: 1,
        });
      await sleep(1200);
      const menuRes = await c.evaluate(analyzer);
      menuRes.menuButton = clicked;
      res.menuOpen = menuRes;
      await shoot(
        join(outDir, sg + ".menu.png"),
        menuRes.vw,
        menuRes.vh,
        false,
      );
      await c.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
      await c.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
    }
  }

  writeFileSync(join(outDir, sg + ".json"), JSON.stringify(res, null, 1));
  console.error(
    `${opt.vp} ${p} status=${meta.docStatus} layoutW=${res.layoutW} taps<24=${res.targetsUnder24Strict} tiny<11=${res.tinyText11Chars} input<16=${res.inputsUnder16pxCount}`,
  );
}
await c.close();
if (failed > 0) {
  console.error(`${failed} page(s) could not be measured`);
  process.exit(1);
}
