/**
 * The parts of the app shell that float: the admin sidebar (task 1b, ledger
 * 8), toasts (task 1d), the Ask AI launcher (task 1f, ledger 6f and 6k8), and
 * the audit's before-and-after numbers (task 3). Dark only: these are about
 * position, which the theme does not change.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ALL_ROUTES } from "./lib/core-routes.mjs";
import {
  OUTPUT_DIR,
  VIEWPORTS,
  closeToasts,
  expectNone,
  goto,
  openPage,
  resolvePath,
  settle,
} from "./lib/harness.mjs";
import {
  auditNumbers,
  launcherPlacement,
  toastPlacement,
} from "./lib/measure.mjs";

test.skip(
  ({ colorScheme }) => colorScheme !== "dark",
  "position checks run once",
);

const scrollToEnd = (page) =>
  page.evaluate(() =>
    window.scrollTo({
      top: document.scrollingElement.scrollHeight,
      behavior: "instant",
    }),
  );

test("admin: the sidebar stays put while the page scrolls, and scrolls on its own", async ({
  browser,
}) => {
  const { context, page } = await openPage(browser, {
    viewport: VIEWPORTS[1440],
    as: "staff",
  });
  try {
    await goto(page, "/admin?tab=users");
    const nav = page.locator('nav[aria-label="Admin sections"]');
    // The sidebar starts under the page title, so it moves until it pins.
    // Compare two positions past that point.
    const at = async (top) => {
      await page.evaluate(
        (y) => window.scrollTo({ top: y, behavior: "instant" }),
        top,
      );
      await page.waitForTimeout(300);
      expect(
        await page.evaluate(() => window.scrollY),
        "the seeded user list is long enough to scroll",
      ).toBe(top);
      return nav.boundingBox();
    };
    const before = await at(300);
    const after = await at(800);
    expect(
      Math.abs(after.y - before.y),
      "sidebar moved with the page",
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    for (const box of [before, after]) {
      expect(box.y, "sidebar top is inside the window").toBeGreaterThanOrEqual(
        0,
      );
      expect(box.y).toBeLessThan(VIEWPORTS[1440].height);
    }

    // At 900px the 23 tabs may fit; at 600 they cannot, which is the case the
    // ledger is about: a sidebar taller than the window scrolls by itself.
    await page.setViewportSize({ width: 1440, height: 600 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await settle(page);
    const overflow = await nav.evaluate(
      (el) => el.scrollHeight - el.clientHeight,
    );
    expect(
      overflow,
      "the sidebar is taller than a 600px window",
    ).toBeGreaterThan(0);
    const pageY = await page.evaluate(() => window.scrollY);
    const box = await nav.boundingBox();
    await page.mouse.move(
      box.x + box.width / 2,
      box.y + Math.min(box.height / 2, 200),
    );
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(400);
    expect(
      await nav.evaluate((el) => el.scrollTop),
      "the sidebar scrolled",
    ).toBeGreaterThan(0);
    expect(
      await page.evaluate(() => window.scrollY),
      "the page did not move",
    ).toBe(pageY);
  } finally {
    await context.close();
  }
});

for (const width of [375, 1440]) {
  for (const [kind, response] of [
    ["success", { status: 202, body: { status: "queued" } }],
    ["error", { status: 500, body: { error: "Scanner unavailable" } }],
  ]) {
    test(`toasts: a ${kind} toast at ${width} keeps clear of the launcher, the tab bar and the edges`, async ({
      browser,
    }) => {
      const viewport = VIEWPORTS[width];
      const { context, page } = await openPage(browser, {
        viewport,
        as: "member",
      });
      try {
        // The rescan is answered here, so no scan is queued.
        await page.route("**/api/*/scan", (route) =>
          route.request().method() === "POST"
            ? route.fulfill({
                status: response.status,
                contentType: "application/json",
                body: JSON.stringify(response.body),
              })
            : route.fallback(),
        );
        await goto(page, "/history");
        await page
          .locator(
            '[data-tour="history-row"] button[aria-label="Scan actions"]',
          )
          .first()
          .click();
        await page
          .getByRole("menuitem", { name: "Rescan" })
          .or(page.getByRole("button", { name: "Rescan" }))
          .first()
          .click();
        await page
          .locator('[role="alertdialog"], [role="dialog"]')
          .getByRole("button", { name: "Scan again" })
          .click();
        await page
          .locator(`li[data-variant="${kind}"][data-state="open"]`)
          .waitFor();
        await settle(page);
        expectNone(
          await page.evaluate(toastPlacement, [
            viewport.width,
            viewport.height,
          ]),
          "toast placement",
        );
      } finally {
        await context.close();
      }
    });
  }
}

for (const [label, as, routePath] of [
  ["a long app page", "member", "/history"],
  ["a long public page", null, "/"],
]) {
  for (const width of [390, 1440]) {
    test(`launcher on ${label} at ${width}, scrolled to the end`, async ({
      browser,
    }) => {
      const viewport = VIEWPORTS[width];
      const { context, page } = await openPage(browser, { viewport, as });
      try {
        await goto(page, routePath);
        await closeToasts(page);
        await scrollToEnd(page);
        await page.waitForTimeout(400);
        expectNone(
          await page.evaluate(launcherPlacement, [
            viewport.width,
            viewport.height,
          ]),
          "launcher",
        );
      } finally {
        await context.close();
      }
    });
  }
}

test("the audit's numbers, measured again", async ({ browser }) => {
  // One test loads every route in turn, and settle() alone can wait 12s on a page.
  test.setTimeout(ALL_ROUTES.length * 15_000);
  const viewport = VIEWPORTS[375];
  const numbers = {
    measuredAt: new Date().toISOString(),
    viewport: "375x812",
    theme: "dark",
    routes: {},
  };
  for (const route of ALL_ROUTES) {
    const { context, page } = await openPage(browser, {
      viewport,
      as: route.as ?? null,
    });
    try {
      await page.goto(resolvePath(route.path), { waitUntil: "load" });
      await settle(page);
      numbers.routes[`${route.path}${route.as ? ` as ${route.as}` : ""}`] =
        await page.evaluate(auditNumbers);
    } finally {
      await context.close();
    }
  }
  const home = numbers.routes["/"];
  const result = numbers.routes["/history?scan={scanId} as member"];
  expect(home.height, "home page height").toBeGreaterThan(0);
  expect(
    result.firstFindingY,
    "the scan result shows a finding",
  ).not.toBeNull();

  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(
    path.join(OUTPUT_DIR, "audit-numbers.json"),
    JSON.stringify(numbers, null, 2),
  );
  if (process.env.GITHUB_STEP_SUMMARY) {
    const small = Object.entries(numbers.routes).map(
      ([r, n]) => `| ${r} | ${n.smallTargets} |`,
    );
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [
        "### The UI audit's numbers, after the refresh (375x812, dark)",
        "",
        `- Home page height: ${home.height}px (${(home.height / viewport.height).toFixed(1)} screens; the audit measured 15,452px)`,
        `- First finding on the scan result: y=${result.firstFindingY} (the audit measured y=1768)`,
        "",
        "| Route | Tap targets under 24px |",
        "|---|---|",
        ...small,
        "",
      ].join("\n"),
    );
  }
});
