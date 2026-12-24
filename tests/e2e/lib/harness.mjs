/**
 * What every spec in the layout gate shares: the viewports, opening a page as
 * a seeded account in a theme and a language, collecting CSP violations,
 * waiting for the page to settle, and reaching a route list's state.
 */
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect } from "@playwright/test";
import { ownAccountKey } from "./personas.mjs";

export const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
export const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
// Outside the checkout, so a run leaves nothing for git to see. A fixed name in
// the shared temp folder could be created first by another account, and the
// seed file holds session tokens, so a local run gets its own private folder;
// the workers Playwright starts later inherit it through the environment.
export const OUTPUT_DIR = (process.env.E2E_OUTPUT_DIR ??= mkdtempSync(
  path.join(tmpdir(), "vulnradar-e2e-"),
));
export const SEED_FILE = path.join(OUTPUT_DIR, "seed.json");
export const ROUTES_DIR = path.join(ROOT, "tests", "e2e", "routes");

export const VIEWPORTS = Object.freeze({
  320: { width: 320, height: 640 },
  375: { width: 375, height: 812 },
  390: { width: 390, height: 844 },
  768: { width: 768, height: 1024 },
  1440: { width: 1440, height: 900 },
});

let seedCache = null;
export function seedState() {
  seedCache ??= JSON.parse(readFileSync(SEED_FILE, "utf8"));
  return seedCache;
}

/** A path with its {placeholders} filled from the seed. */
export function resolvePath(p) {
  const { values } = seedState();
  return p.replace(/{([a-zA-Z]+)}/g, (_, key) => {
    if (values[key] === undefined)
      throw new Error(`the seed has no value for {${key}} in ${p}`);
    return encodeURIComponent(String(values[key]));
  });
}

/**
 * A fresh context and page: the viewport (phones get touch and mobile
 * emulation, as the audit measured them), the theme through
 * prefers-color-scheme (the app's default theme is "system"), the cookie
 * notice dismissed so it does not stand in front of the page, and, for a
 * seeded account, its session cookie.
 */
export async function openPage(
  browser,
  {
    viewport,
    theme = "dark",
    as = null,
    locale = "en",
    reducedMotion = "no-preference",
  },
) {
  const phone = viewport.width < 768;
  const context = await browser.newContext({
    baseURL: BASE_URL,
    viewport,
    colorScheme: theme,
    reducedMotion,
    isMobile: phone,
    hasTouch: phone,
    locale: locale === "en" ? "en-US" : locale,
  });
  const url = new URL(BASE_URL);
  const cookies = [
    { name: "vr_locale", value: locale, domain: url.hostname, path: "/" },
  ];
  if (as) {
    const account = seedState().accounts[as];
    if (!account) throw new Error(`no seeded account "${as}"`);
    cookies.push({
      name: "vulnradar_session",
      value: account.sessionToken,
      domain: url.hostname,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    });
  }
  await context.addCookies(cookies);
  await context.addInitScript(() => {
    try {
      localStorage.setItem("vr-cookie-notice-dismissed", "1");
    } catch {
      // Storage refused: the notice simply shows.
    }
    window.__vrCsp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      // The Trusted Types policy is report-only on purpose (middleware.ts):
      // the framework's own chunk loader assigns script URLs and trips it on
      // every page, and nothing is blocked. Every other violation counts,
      // enforced or not.
      if (
        e.disposition === "report" &&
        e.violatedDirective.startsWith("require-trusted-types-for")
      )
        return;
      window.__vrCsp.push(
        `${e.violatedDirective} blocked ${e.blockedURI || "inline"}`,
      );
    });
  });
  const page = await context.newPage();
  const csp = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && /Content Security Policy/i.test(msg.text())) {
      csp.push(msg.text().slice(0, 200));
    }
  });
  return { context, page, csp };
}

/**
 * Loaded and still: the network quiet (a cap, since some pages poll), the
 * fonts in, and every finite animation finished, so a dialog is measured
 * where it lands and not halfway through its entrance.
 */
export async function settle(page) {
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Asked again after each wait, and settled only when two looks 250ms
    // apart both find nothing moving: one dialog closing hands over to the
    // next a moment later (the API key form to the key it created), and a
    // single early look measured the second one at 95% of its size mid-zoom.
    const frame = () =>
      new Promise((resolve) => requestAnimationFrame(resolve));
    const running = () =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === "running" &&
            a.effect &&
            a.effect.getComputedTiming().iterations !== Infinity,
        );
    const deadline = performance.now() + 2000;
    let quiet = 0;
    while (quiet < 2 && performance.now() < deadline) {
      await frame();
      const finite = running();
      if (finite.length === 0) {
        quiet++;
        if (quiet < 2) await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      quiet = 0;
      await Promise.race([
        Promise.all(finite.map((a) => a.finished.catch(() => {}))),
        new Promise((resolve) =>
          setTimeout(resolve, Math.max(0, deadline - performance.now())),
        ),
      ]);
    }
  });
}

/**
 * Closes the toasts on screen and waits for the chat launcher to come back.
 * The launcher hands its corner to a toast and stays hidden until the last
 * one closes (components/ai-chat/chat-launcher.tsx), and the seed publishes a
 * site toast with a link, which stays up for 20 seconds.
 */
export async function closeToasts(page) {
  // Clicked in the page: Playwright's click waits for the card to stop
  // moving, and a toast's entrance can outlast that wait.
  await page.waitForFunction(() => {
    for (const close of document.querySelectorAll(
      'button[aria-label="Dismiss toast"]',
    ))
      close.click();
    return !document.documentElement.hasAttribute("data-vr-toast");
  });
  // The launcher's fade back in (LAUNCHER_TOAST_HIDE) is 200ms.
  await page.waitForTimeout(300);
}

export async function goto(page, routePath) {
  const response = await page.goto(routePath, { waitUntil: "load" });
  expect(response?.status(), `${routePath} answered`).toBeLessThan(400);
  await settle(page);
}

/** CSP violations seen so far, from the console and from the page's own event. */
export async function cspErrors(page, consoleErrors) {
  const fromPage = await page.evaluate(() => window.__vrCsp ?? []);
  return [...consoleErrors, ...fromPage];
}

const INTERACTIVE = new Set([
  "A",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "SUMMARY",
  "LABEL",
]);
const INTERACTIVE_ROLES = new Set([
  "button",
  "tab",
  "radio",
  "menuitem",
  "switch",
  "checkbox",
  "link",
  "option",
]);

/**
 * One step of a route list's `open`: a control is clicked, anything else (a
 * panel, a heading, the page's main), or a `{ "see": selector }`, is the
 * state's anchor and only has to be on screen. Either way a selector that finds nothing fails, so a hook a
 * page dropped shows up here rather than rotting.
 */
async function openStep(page, step) {
  const selector = typeof step === "string" ? step : step.see;
  const target = page.locator(selector).filter({ visible: true }).first();
  await target.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {
    throw new Error(`the selector ${selector} finds nothing on screen`);
  });
  if (typeof step !== "string") return;
  const clickable = await target.evaluate(
    (el, [tags, roles]) =>
      tags.includes(el.tagName) ||
      roles.includes(el.getAttribute("role") ?? ""),
    [[...INTERACTIVE], [...INTERACTIVE_ROLES]],
  );
  if (!clickable) return;
  // The seeded site toast stays up for 20 seconds, and on a phone it can sit
  // over the control a state opens with (the privacy switch, Join the referral
  // program), so the click waited out its timeout behind it. Only then is it
  // closed: elsewhere the page is measured with it up, as a visitor sees it.
  await target.scrollIntoViewIfNeeded();
  const underToast = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2,
    );
    return Boolean(hit?.closest(".toast-card"));
  });
  if (underToast) {
    await closeToasts(page);
    await settle(page);
  }
  await target.click();
}

function fillTemplate(value) {
  const { password, accounts } = seedState();
  return value
    .replace("{password}", password)
    .replace(/{emailOf:([a-z-]+)}/, (_, key) => accounts[key].email);
}

async function runStep(page, step) {
  if (step.fill) {
    await page
      .locator(step.fill)
      .filter({ visible: true })
      .first()
      .fill(fillTemplate(step.value));
  } else if (step.select) {
    await page
      .locator(step.select)
      .filter({ visible: true })
      .first()
      .selectOption(step.value);
  } else if (step.click) {
    await page.locator(step.click).filter({ visible: true }).first().click();
  } else if (step.press) {
    await page.keyboard.press(step.press);
  } else if (step.see) {
    // After a click the server has to answer: settle() cannot see a dialog
    // that has not opened yet, and measured it halfway through its entrance.
    await page
      .locator(step.see)
      .filter({ visible: true })
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });
  } else {
    throw new Error(`unknown step ${JSON.stringify(step)}`);
  }
}

/** A body of "{fixture:name}" is a response the seed built, too large to inline. */
function fixture(body) {
  const m = typeof body === "string" && /^{fixture:([a-zA-Z]+)}$/.exec(body);
  return m ? seedState().fixtures[m[1]] : body;
}

/** Routes the state's API calls the way its list says: held back, failed, answered, or patched. */
export async function applyIntercepts(page, intercepts = []) {
  for (const i of intercepts) {
    await page.route(i.url, async (route) => {
      if (i.method && ![].concat(i.method).includes(route.request().method()))
        return route.fallback();
      if (i.delayMs)
        await new Promise((resolve) => setTimeout(resolve, i.delayMs));
      if (i.patch) {
        // The real answer with these top-level fields replaced: for state the
        // seed cannot hold, such as a Stripe subscription CI has no keys for.
        const real = await route.fetch().catch(ignoreClosed);
        if (!real) return;
        const json = { ...(await real.json()), ...i.patch };
        return route.fulfill({ response: real, json }).catch(ignoreClosed);
      }
      const answer = i.abort
        ? route.abort("internetdisconnected")
        : i.status || i.body !== undefined
          ? route.fulfill({
              status: i.status ?? 200,
              contentType: "application/json",
              body: JSON.stringify(fixture(i.body ?? {})),
            })
          : route.fallback();
      await answer.catch(ignoreClosed);
    });
  }
}

/**
 * A held answer can outlive its test, and answering a closed page throws into
 * whichever test the worker is running by then. Any other error still throws.
 */
export function ignoreClosed(err) {
  if (!/has been closed/.test(String(err?.message))) throw err;
}

/** Reach a state: its `after` state first, then each `open` selector, then its steps. */
export async function openState(page, route, state) {
  if (state.after) {
    const before = route.states.find((s) => s.name === state.after);
    if (!before)
      throw new Error(`state "${state.name}" names a missing "after" state`);
    await openState(page, route, before);
  }
  const chain =
    state.open === null || state.open === undefined
      ? []
      : [].concat(state.open);
  for (const selector of chain) {
    await openStep(page, selector);
    await settle(page);
  }
  for (const step of state.steps ?? []) {
    await runStep(page, step);
    await settle(page);
  }
  if (state.offline) {
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await settle(page);
  }
}

/** Every route list, as written by the 8f4, 8f5 and 8f6 clusters. */
export function routeLists() {
  return readdirSync(ROUTES_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((file) => ({
      file,
      ...JSON.parse(readFileSync(path.join(ROUTES_DIR, file), "utf8")),
    }));
}

/** Which account a route's state signs in as, or null for a signed-out visit. */
export function accountFor(route, state, theme, width) {
  if (route.auth === "anonymous") return null;
  const as = state?.as ?? route.as ?? (route.auth === "staff" ? "staff" : null);
  return ownAccountKey(as, theme, width);
}

export function expectNone(problems, what) {
  expect(problems, what).toEqual([]);
}
