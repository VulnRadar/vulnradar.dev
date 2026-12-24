/**
 * Skeleton accuracy and layout shift (task 1l, wave 8f7). Every API answer is
 * held back 1.5s so the skeleton is on screen, then at 390 and 1440:
 *
 * - the layout shifts from navigation to one second after the last answer
 *   (input-driven shifts aside) add up to no more than 0.001;
 * - each [data-skeleton-section] has the top and height, within 2px, of the
 *   section it stands in for once the page has loaded, apart from what an
 *   element marked data-skeleton-varies accounts for
 *   (lib/skeleton-compare.mjs);
 * - the waiting region carries aria-busy and a visually hidden label.
 *
 * Once more with reduced motion, where no skeleton may be animating. The
 * layout shift of each page is recorded as a "cls" annotation in the JSON
 * report, for the audit report's numbers.
 */
import { expect, test } from "@playwright/test";
import {
  VIEWPORTS,
  expectNone,
  ignoreClosed,
  openPage,
  resolvePath,
} from "./lib/harness.mjs";
import { compareSkeleton, measureSkeleton } from "./lib/skeleton-compare.mjs";

test.skip(
  ({ colorScheme }) => colorScheme !== "dark",
  "skeletons are measured once",
);

const PAGES = [
  ["/dashboard", "member"],
  ["/history?scan={scanId}", "member"],
  ["/history?scan={scanId}&finding={findingId}", "member"],
  ["/history", "member"],
  ["/compare?a={scanIdA}&b={scanIdB}", "member"],
  ["/repos", "member"],
  ["/badge", "member"],
  ["/shares", "member"],
  ["/teams", "member"],
  ["/teams?team={teamId}", "member"],
  ...[
    "general",
    "security",
    "social",
    "billing",
    "developer",
    "ai",
    "notifications",
    "privacy",
    "data",
    "referrals",
  ].map((tab) => [`/profile?tab=${tab}`, "profile"]),
  ["/support", "member"],
  ["/support?ticket={ticketId}", "member"],
  ["/notifications", "member"],
  ["/alerts", "member"],
  ["/schedules", "watched"],
  ["/pricing", "member"],
  ["/credits", "member"],
  ...[
    "overview",
    "users",
    "billing-overview",
    "referrals",
    "audit",
    "settings",
  ].map((tab) => [`/admin?tab=${tab}`, "staff"]),
  ["/admin?tab=users&user={memberId}", "staff"],
];
const HOLD_MS = 1500;

/** Holds every API answer back, and counts them in the page. */
async function holdApi(context) {
  await context.route("**/api/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
    await route.fallback().catch(ignoreClosed);
  });
  await context.addInitScript(() => {
    window.__vrShifts = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        window.__vrShifts.push({
          value: e.value,
          at: e.startTime,
          input: e.hadRecentInput,
        });
      }
    }).observe({ type: "layout-shift", buffered: true });
    window.__vrApi = { inFlight: 0, lastEnd: 0 };
    const realFetch = window.fetch;
    window.fetch = async (...args) => {
      const url = String(args[0] instanceof Request ? args[0].url : args[0]);
      if (!url.includes("/api/")) return realFetch(...args);
      window.__vrApi.inFlight++;
      try {
        return await realFetch(...args);
      } finally {
        window.__vrApi.inFlight--;
        window.__vrApi.lastEnd = performance.now();
      }
    };
  });
}

const BUSY = '[role="status"][aria-busy="true"], [aria-busy="true"]';

/** Admin tabs held to the 2px rule everywhere (owner decision): their gaps are
 *  fixed by reading the data first, never by marking them. */
const UNMARKED = ["overview", "billing-overview", "audit"].map(
  (tab) => `/admin?tab=${tab}`,
);

async function waitForQuiet(page) {
  await page.waitForFunction(
    () =>
      window.__vrApi.inFlight === 0 &&
      performance.now() - window.__vrApi.lastEnd >= 1000 &&
      !document.querySelector('[aria-busy="true"]'),
    null,
    { timeout: 45_000, polling: 100 },
  );
}

for (const [routePath, as] of PAGES) {
  for (const width of [390, 1440]) {
    test(`${routePath} at ${width}: the skeleton is the page`, async ({
      browser,
    }, testInfo) => {
      const viewport = VIEWPORTS[width];
      const { context, page } = await openPage(browser, { viewport, as });
      try {
        await holdApi(context);
        await page.goto(resolvePath(routePath), {
          waitUntil: "domcontentloaded",
        });

        const skeleton = await page
          .locator(`:is(${BUSY}) [data-skeleton-section]`)
          .first()
          .waitFor({ state: "attached", timeout: 5000 })
          .then(() => true)
          .catch(() => false);

        let loading = { sections: {}, marks: [] };
        if (skeleton) {
          const unlabelled = await page.evaluate(() =>
            [...document.querySelectorAll('[aria-busy="true"]')]
              .filter((region) => {
                if (region.getAttribute("aria-label")) return false;
                return ![...region.querySelectorAll(".sr-only")].some((s) =>
                  s.textContent.trim(),
                );
              })
              .map((region) => region.className || region.tagName),
          );
          expectNone(unlabelled, "loading regions without a hidden label");
          loading = await page.evaluate(measureSkeleton, true);
        }

        await waitForQuiet(page);
        const cls = await page.evaluate(() =>
          window.__vrShifts
            .filter((s) => !s.input && s.at <= window.__vrApi.lastEnd + 1000)
            .reduce((sum, s) => sum + s.value, 0),
        );
        testInfo.annotations.push({
          type: "cls",
          description: `${routePath} ${width}: ${cls.toFixed(4)}`,
        });

        const loaded = await page.evaluate(measureSkeleton, false);
        if (UNMARKED.includes(routePath)) {
          expect(
            [...loading.marks, ...loaded.marks],
            "this page may not use data-skeleton-varies",
          ).toEqual([]);
        }
        expectNone(
          compareSkeleton(loading, loaded),
          "skeleton sections against the loaded page",
        );
        expect(cls, "layout shift").toBeLessThanOrEqual(0.001);
      } finally {
        await context.close();
      }
    });
  }

  test(`${routePath}: no skeleton animates under reduced motion`, async ({
    browser,
  }) => {
    const { context, page } = await openPage(browser, {
      viewport: VIEWPORTS[390],
      as,
      reducedMotion: "reduce",
    });
    try {
      await holdApi(context);
      await page.goto(resolvePath(routePath), {
        waitUntil: "domcontentloaded",
      });
      const shown = await page
        .locator(BUSY)
        .first()
        .waitFor({ state: "attached", timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      test.skip(!shown, "this page renders without a loading state");
      const running = await page.evaluate(() =>
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === "running" &&
              a.effect?.target?.closest?.('[aria-busy="true"]'),
          )
          .map((a) => a.animationName ?? a.constructor.name),
      );
      expectNone(running, "running skeleton animations");
    } finally {
      await context.close();
    }
  });
}

// The server sends the dashboard whole, so the cases above only meet its
// skeleton on a slow run. Opening it from another page always shows it.
for (const width of [390, 1440]) {
  test(`/dashboard from another page at ${width}: the skeleton is the page`, async ({
    browser,
  }) => {
    const { context, page } = await openPage(browser, {
      viewport: VIEWPORTS[width],
      as: "member",
    });
    try {
      await page.goto("/history", { waitUntil: "networkidle" });
      let release;
      const held = new Promise((resolve) => (release = resolve));
      await context.route(/\/dashboard\?.*_rsc=/, async (route) => {
        await held;
        await route.fallback().catch(ignoreClosed);
      });
      await page.locator('a[href="/dashboard"]:visible').first().click();
      await page
        .locator(`:is(${BUSY}) [data-skeleton-section="scan-form"]`)
        .waitFor();
      const loading = await page.evaluate(measureSkeleton, true);
      release();
      await page.waitForFunction(
        () =>
          document.querySelector('[data-skeleton-section="totals"]') &&
          !document.querySelector('[aria-busy="true"]'),
      );
      await page.waitForLoadState("networkidle");
      expectNone(
        compareSkeleton(loading, await page.evaluate(measureSkeleton, false)),
        "skeleton sections against the loaded page",
      );
    } finally {
      await context.close();
    }
  });
}

test("a list that opens at its end is measured from its start", async ({
  page,
}) => {
  const measure = async (busy, padding) => {
    await page.setContent(
      `<div aria-busy="${busy}"><div data-skeleton-section="messages"
        data-skeleton-varies="rows" id="list"
        style="height:200px;overflow-y:auto;padding:${padding}px 0">
        ${'<div style="height:100px;margin-bottom:10px"></div>'.repeat(4)}
      </div></div>`,
    );
    if (!busy)
      await page.evaluate(() => {
        const list = document.getElementById("list");
        list.scrollTop = list.scrollHeight;
        if (list.scrollTop === 0) throw new Error("the list did not scroll");
      });
    return page.evaluate(measureSkeleton, busy);
  };
  const loading = await measure(true, 20);
  expect(compareSkeleton(loading, await measure(false, 20))).toEqual([]);
  expect(compareSkeleton(loading, await measure(false, 30))).toEqual([
    '"messages" (rows) changed the space above its rows',
  ]);
});
