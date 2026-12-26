/**
 * Long languages (task 1c): German and Brazilian Portuguese on a 375px phone,
 * Japanese on a 1440px desktop. A page fails on sideways scrolling and on
 * clipped text, a box that hides part of its own words with no title to read
 * them from. Once, in dark, the theme the owner reviews; the layout is the
 * same in light. It runs under the light project because that runner has
 * less of the rest of the suite to do; openPage still renders it dark.
 */
import { test } from "@playwright/test";
import { ALL_ROUTES, routeLabel } from "./lib/core-routes.mjs";
import {
  VIEWPORTS,
  expectNone,
  openPage,
  resolvePath,
  settle,
} from "./lib/harness.mjs";
import { clippedText, horizontalOverflow } from "./lib/measure.mjs";

test.skip(
  ({ colorScheme }) => colorScheme !== "light",
  "the language pass runs once, on the light runner",
);

const PASSES = [
  { locale: "de", width: 375 },
  { locale: "pt-BR", width: 375 },
  { locale: "ja", width: 1440 },
];

for (const { locale, width } of PASSES) {
  for (const route of ALL_ROUTES) {
    test(`${locale}: ${routeLabel(route)} at ${width}`, async ({ browser }) => {
      const viewport = VIEWPORTS[width];
      const { context, page } = await openPage(browser, {
        viewport,
        as: route.as ?? null,
        locale,
      });
      const missing = [];
      page.on("console", (msg) => {
        if (msg.text().includes("MISSING_MESSAGE")) missing.push(msg.text());
      });
      try {
        await page.goto(resolvePath(route.path), { waitUntil: "load" });
        await settle(page);
        expectNone(
          await page.evaluate(horizontalOverflow, width),
          "horizontal overflow",
        );
        expectNone(await page.evaluate(clippedText), "clipped text");
        // A section that is not sent a word shows its key instead.
        expectNone(missing, "words the page was not sent");
      } finally {
        await context.close();
      }
    });
  }
}
