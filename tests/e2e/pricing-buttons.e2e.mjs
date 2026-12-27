/**
 * The plan buttons on /pricing from the first paint until /auth/me, held back
 * two seconds, has answered. They are the right ones from the start and never
 * change: a Pro member used to read "Start 7-day trial" on their own plan
 * until the browser knew who they were.
 *
 * True with trials on (as the gate runs) and off (as 4.0 ships). The labels
 * themselves are held by tests/app/pricing/first-html-buttons.test.tsx.
 */
import { expect, test } from "@playwright/test";
import { VIEWPORTS, ignoreClosed, openPage } from "./lib/harness.mjs";

test.skip(
  ({ colorScheme }) => colorScheme !== "dark",
  "the buttons are the same in both themes",
);

const HOLD_MS = 2000;

const VIEWERS = [
  { as: null, own: null },
  { as: "free", own: "free" },
  { as: "trial-used", own: "free" },
  { as: "teamless", own: "pro" },
  { as: "member", own: "team" },
  { as: "business", own: "business" },
];

/** Records every different set of visible plan buttons, frame by frame. */
function watchButtons() {
  window.__vrButtons = [];
  const look = () => {
    const cards = {};
    for (const heading of document.querySelectorAll('h3[id^="plan-"]')) {
      if (heading.getClientRects().length === 0) continue;
      const card = heading.parentElement.parentElement;
      const button = card.querySelector("a, button");
      cards[heading.id.slice("plan-".length)] =
        button?.textContent.trim() ?? "";
    }
    const seen = JSON.stringify(cards);
    // The HTML can stop between a card's heading and its button. Nothing is
    // wrong yet: only a button missing once it has all arrived is.
    const halfRead =
      document.readyState === "loading" && Object.values(cards).includes("");
    if (
      !halfRead &&
      Object.keys(cards).length === 4 &&
      window.__vrButtons.at(-1) !== seen
    )
      window.__vrButtons.push(seen);
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

for (const { as, own } of VIEWERS) {
  test(`${as ?? "signed out"}: the plan buttons never change`, async ({
    browser,
  }) => {
    const { context, page } = await openPage(browser, {
      viewport: VIEWPORTS[1440],
      as,
    });
    try {
      await context.route("**/auth/me", async (route) => {
        await new Promise((r) => setTimeout(r, HOLD_MS));
        await route.fallback().catch(ignoreClosed);
      });
      await context.addInitScript(watchButtons);
      const answered = page.waitForResponse((r) =>
        r.url().endsWith("/auth/me"),
      );
      await page.goto("/pricing", { waitUntil: "domcontentloaded" });
      await answered;
      await page.waitForTimeout(1000);

      const seen = (await page.evaluate(() => window.__vrButtons)).map((s) =>
        JSON.parse(s),
      );
      expect(seen, "the buttons changed while the page settled").toHaveLength(
        1,
      );
      if (own) expect(seen[0][own]).toBe("Current Plan");
      else expect(seen[0].free).toBe("Start Free");
      if (as === "trial-used")
        expect(JSON.stringify(seen)).not.toMatch(/trial/i);
    } finally {
      await context.close();
    }
  });
}
