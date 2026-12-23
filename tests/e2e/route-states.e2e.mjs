/**
 * Every route and state the wave 8f4, 8f5 and 8f6 clusters listed in
 * tests/e2e/routes (tasks 1h, 1j, 1k), at 320, 390 and 1440 in the project's
 * theme.
 *
 * A state fails on sideways scrolling, a [data-primary-action] under 44px
 * tall below 640px, any other control under 24x24 that is not a link inside a
 * sentence, a dialog footer that is not stacked full width at 320 (ledger 7),
 * an overflow menu off screen or within 4px of its trigger (6k9), and a save
 * bar over the last row of the page (6k12). A state whose selector finds
 * nothing fails too, so a hook a page drops cannot rot unseen.
 *
 * A state with `widths` exists only at those widths (a bottom sheet a phone
 * opens, a button a desktop row shows) and is not run at the others.
 *
 * A route or state with `skip` names the service CI does not have (Stripe, the
 * GitHub API, a live scan); it is reported as skipped with that reason.
 */
import { test } from "@playwright/test";
import {
  VIEWPORTS,
  accountFor,
  applyIntercepts,
  expectNone,
  goto,
  openPage,
  openState,
  resolvePath,
  routeLists,
} from "./lib/harness.mjs";
import {
  dialogFooters,
  horizontalOverflow,
  menuPlacement,
  saveBarCover,
  targetSizes,
} from "./lib/measure.mjs";
import { RUN_WIDTHS } from "./lib/personas.mjs";

const WIDTHS = RUN_WIDTHS;

for (const list of routeLists()) {
  test.describe(list.file, () => {
    for (const [index, route] of list.routes.entries()) {
      const states = route.states.length
        ? route.states
        : [{ name: "loaded", open: null }];
      for (const state of states) {
        for (const width of state.widths ?? WIDTHS) {
          test(`${route.path} #${index} ${state.name} at ${width}`, async ({
            browser,
          }, testInfo) => {
            const skip = state.skip ?? route.skip;
            test.skip(Boolean(skip), skip);
            const viewport = VIEWPORTS[width];
            const { context, page } = await openPage(browser, {
              viewport,
              theme: testInfo.project.name,
              as: accountFor(route, state, testInfo.project.name, width),
            });
            try {
              await applyIntercepts(page, [
                ...(route.intercept ?? []),
                ...(state.intercept ?? []),
              ]);
              await goto(page, resolvePath(route.path));
              await openState(page, route, state);

              expectNone(
                await page.evaluate(horizontalOverflow, width),
                "horizontal overflow",
              );
              expectNone(
                await page.evaluate(targetSizes, width),
                "target sizes",
              );
              expectNone(
                await page.evaluate(dialogFooters, [
                  width,
                  viewport.height,
                  width === 320,
                ]),
                "dialog footers",
              );
              expectNone(
                await page.evaluate(menuPlacement, [width, viewport.height]),
                "menu placement",
              );
              expectNone(await page.evaluate(saveBarCover), "save bar");
            } finally {
              await context.close();
            }
          });
        }
      }
    }
  });
}
