/**
 * Every route at every width, in the project's theme (tasks 1, 1e and 1g).
 *
 * At the audit's three widths (375, 768, 1440) a page fails on sideways
 * scrolling, a CSP violation, text running into text in the rows the audit
 * caught doing it, an axe WCAG 2.1 AA violation, or an icon off its heading's
 * centre line. The two narrow phones (320, 390) add the sideways check and,
 * at 320, a dialog whose actions do not stack full width.
 *
 * The scan result also carries the ledger's own measurements: the severity
 * strip's five equal columns on a phone (item 1) and the Host tab's fact
 * columns on a desktop (6i). Each admin tab is loaded at 390 against its own
 * desktop height (6k21).
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { ADMIN_ROUTES, ALL_ROUTES, routeLabel } from "./lib/core-routes.mjs";
import {
  VIEWPORTS,
  cspErrors,
  expectNone,
  openPage,
  resolvePath,
  settle,
} from "./lib/harness.mjs";
import {
  dialogFooters,
  horizontalOverflow,
  hostFactColumns,
  iconCentring,
  overlappingText,
  severityColumns,
} from "./lib/measure.mjs";

const AUDIT_WIDTHS = [375, 768, 1440];
const NARROW_WIDTHS = [320, 390];
const KNOWN_ROWS = ["[data-host-rows] > *", '[data-tour="history-row"]'];
const WCAG_21_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

for (const route of ALL_ROUTES) {
  for (const width of [...AUDIT_WIDTHS, ...NARROW_WIDTHS]) {
    test(`${routeLabel(route)} at ${width}`, async ({ browser }, testInfo) => {
      const viewport = VIEWPORTS[width];
      const { context, page, csp } = await openPage(browser, {
        viewport,
        theme: testInfo.project.name,
        as: route.as ?? null,
      });
      try {
        const response = await page.goto(resolvePath(route.path), {
          waitUntil: "load",
        });
        expect(response?.status(), "status").toBe(route.status ?? 200);
        await settle(page);

        expectNone(
          await page.evaluate(horizontalOverflow, viewport.width),
          "horizontal overflow",
        );

        if (AUDIT_WIDTHS.includes(width)) {
          expectNone(await cspErrors(page, csp), "CSP violations");
          for (const rows of KNOWN_ROWS) {
            expectNone(
              await page.evaluate(overlappingText, rows),
              `overlapping text in ${rows}`,
            );
          }
          expectNone(
            await page.evaluate(iconCentring),
            "icons centred on their text",
          );
          const axe = await new AxeBuilder({ page })
            .withTags(WCAG_21_AA)
            .analyze();
          expectNone(
            axe.violations.map(
              (v) =>
                `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ")}`,
            ),
            "axe WCAG 2.1 AA",
          );
        }

        if (width === 320) {
          expectNone(
            await page.evaluate(dialogFooters, [320, viewport.height, true]),
            "dialog footers",
          );
        }

        if (route.result && width === 390) {
          expectNone(
            await page.evaluate(severityColumns),
            "severity strip columns",
          );
        }
        if (route.result && width === 1440) {
          await page.getByRole("tab", { name: "Host" }).first().click();
          await settle(page);
          expectNone(await page.evaluate(hostFactColumns), "host fact columns");
        }
      } finally {
        await context.close();
      }
    });
  }
}

/**
 * Ledger 6k21: every admin page at 390 against its desktop self. A phone
 * column narrower than 240px, or a page more than three times its desktop
 * height, is the inline-grid trap that left the broadcast form 20px wide.
 */
for (const route of ADMIN_ROUTES) {
  test(`${routeLabel(route)} holds its shape on a phone`, async ({
    browser,
  }, testInfo) => {
    const heights = {};
    for (const width of [1440, 390]) {
      const viewport = VIEWPORTS[width];
      const { context, page } = await openPage(browser, {
        viewport,
        theme: testInfo.project.name,
        as: route.as,
      });
      try {
        await page.goto(resolvePath(route.path), { waitUntil: "load" });
        await settle(page);
        heights[width] = await page.evaluate(
          () => document.scrollingElement.scrollHeight,
        );
        if (width === 390) {
          const narrow = await page.evaluate(() => {
            const content = document.querySelector("aside")?.nextElementSibling;
            if (!content)
              return ["no admin content column next to the sidebar"];
            const out = [];
            for (const el of [
              content,
              ...content.querySelectorAll("div, section, form, article"),
            ]) {
              const r = el.getBoundingClientRect();
              if (r.width > 0 && r.width < 240 && r.height > 600) {
                out.push(
                  `a ${Math.round(r.width)}px wide, ${Math.round(r.height)}px tall column`,
                );
                break;
              }
            }
            return out;
          });
          expectNone(narrow, "admin content column width");
        }
      } finally {
        await context.close();
      }
    }
    expect(
      heights[390],
      "phone height against three times the desktop height",
    ).toBeLessThanOrEqual(heights[1440] * 3);
  });
}
