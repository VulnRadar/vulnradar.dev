/**
 * The API quality report on a result page, held to the same rules as the
 * refresh QA suite (layout.e2e.mjs, shell.e2e.mjs), which ran before the
 * report existed: one API scan with a report is seeded here, and its result
 * is loaded at 375, 390, 320, 768 and 1440 in the project's theme.
 *
 * A page fails on sideways scrolling, a CSP violation, an axe WCAG 2.1 AA
 * violation, an icon off its heading's centre line, or an Ask AI launcher over
 * the footer; the API quality tab is held to the same with every fix open.
 * Separately it asserts the security grade is drawn first and the API grade
 * carries its "Separate from the security grade" line in a block of its own.
 *
 * The scan is inserted straight into the seeded database, as seed.mjs does,
 * because the pass that writes the report runs in a scan this suite never
 * starts. Its host is a .test name, so nothing it triggers can reach a site.
 * The file is .e2e.mjs, not .spec.ts: vitest collects *.spec.ts under tests/.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import pg from "pg";
import {
  VIEWPORTS,
  cspErrors,
  expectNone,
  openPage,
  seedState,
  settle,
} from "./lib/harness.mjs";
import {
  horizontalOverflow,
  iconCentring,
  launcherPlacement,
} from "./lib/measure.mjs";
import { assertLocalDatabase } from "./lib/seed-guard.mjs";

const WIDTHS = [375, 390, 320, 768, 1440];
const WCAG_21_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

const CHECK = (id, title, state, extra = {}) => ({
  id,
  title,
  state,
  evidence: [],
  ...extra,
});

/** Fourteen items: eleven checked, so the report is graded. */
const API_QUALITY = {
  grade: "C",
  score: 61,
  version: 1,
  items: [
    CHECK("api-auth", "Authentication", "pass", {
      evidence: ["401 with WWW-Authenticate: Bearer on /v1/orders"],
    }),
    CHECK("api-rate-limit", "Rate limits", "warn", {
      evidence: ["RateLimit headers appear only on a 429"],
      explanation: "Clients cannot see their budget before they hit it.",
      fixSteps: ["Send RateLimit and RateLimit-Policy on every response."],
    }),
    CHECK("api-cors", "CORS policy", "fail", {
      evidence: [
        "Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true",
      ],
      explanation: "Any website can read a signed-in user's responses.",
      fixSteps: [
        "Answer with the exact origin, not a wildcard.",
        "Keep credentials off for origins you do not control.",
      ],
    }),
    CHECK("api-openapi", "OpenAPI document", "pass"),
    CHECK("api-versioning", "Versioning", "pass"),
    CHECK("api-errors", "Consistent error format", "pass"),
    CHECK("api-status", "Status codes", "pass"),
    CHECK("api-content-type", "Content types", "warn", {
      evidence: ["application/json without a charset"],
    }),
    CHECK("api-pagination", "Pagination", "pass"),
    CHECK("api-https", "HTTPS only", "pass"),
    CHECK("api-verbose", "Verbose errors", "fail", {
      evidence: ["Stack trace in the body of a 500 on /v1/orders/0"],
      explanation: "A trace tells an attacker which framework and paths run.",
      fixSteps: ["Return a short error body and log the trace server-side."],
    }),
    CHECK("api-methods", "Allowed methods", "not_checked", {
      reason: "Needs active probes on a verified domain",
    }),
    CHECK("api-graphql-depth", "GraphQL query depth", "not_checked", {
      reason: "Needs active probes on a verified domain",
    }),
    CHECK("api-hsts", "HSTS", "not_applicable", {
      reason: "The API is only reachable over a private network.",
    }),
  ],
};

const FINDINGS = [
  {
    id: "api-verbose-error-internal-path",
    title: "Error responses name internal file paths",
    severity: "medium",
    category: "api",
    description: "A 500 answer includes a stack trace with server paths.",
    evidence: "at /srv/app/orders.js:41",
    riskImpact: "Paths and framework versions help an attacker plan.",
    explanation: "The trace is returned to the caller.",
    fixSteps: ["Return a short error body."],
    codeExamples: [],
    references: [],
    confidence: 90,
  },
  {
    id: "cors-wildcard-credentials",
    title: "CORS allows any origin with credentials",
    severity: "high",
    category: "api",
    description: "The API reflects a wildcard origin and allows credentials.",
    evidence: "Access-Control-Allow-Origin: *",
    riskImpact: "Another site can read a signed-in user's data.",
    explanation: "The policy trusts every origin.",
    fixSteps: ["Answer with the exact origin."],
    codeExamples: [],
    references: [],
    confidence: 90,
  },
];

let scanId = null;

test.beforeAll(async () => {
  const databaseUrl = process.env.E2E_DATABASE_URL;
  if (!databaseUrl) throw new Error("E2E_DATABASE_URL is not set");
  assertLocalDatabase(databaseUrl);
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const summary = { critical: 0, high: 1, medium: 1, low: 0, info: 0 };
    const { rows } = await client.query(
      `INSERT INTO scan_history (user_id, url, summary, findings, findings_count, duration,
         response_headers, scanned_at, status, is_public, result_meta,
         categories_total, categories_completed)
       VALUES ($1, $2, $3, $4, $5, 2400, $6, NOW(), 'completed', true, $7, 18, 18)
       RETURNING public_id`,
      [
        seedState().accounts.member.id,
        "https://api.quality-gate.test/v1/",
        JSON.stringify({ ...summary, total: FINDINGS.length }),
        JSON.stringify(FINDINGS),
        FINDINGS.length,
        JSON.stringify({ "content-type": "application/json; charset=utf-8" }),
        JSON.stringify({
          scoreVersion: 2,
          target: {
            type: "rest-api",
            confidence: 0.94,
            label: "high",
            source: "detected",
            evidence: [
              {
                signal: "content-type",
                detail: "The answer is application/json.",
              },
            ],
          },
          apiQuality: API_QUALITY,
        }),
      ],
    );
    scanId = rows[0].public_id;
  } finally {
    await client.end();
  }
});

async function openResult(browser, width, theme) {
  const viewport = VIEWPORTS[width];
  const opened = await openPage(browser, { viewport, theme, as: "member" });
  const response = await opened.page.goto(
    `/history?scan=${encodeURIComponent(scanId)}`,
    { waitUntil: "load" },
  );
  expect(response?.status(), "status").toBe(200);
  await settle(opened.page);
  return { ...opened, viewport };
}

async function axeViolations(page) {
  const axe = await new AxeBuilder({ page }).withTags(WCAG_21_AA).analyze();
  return axe.violations.map(
    (v) =>
      `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ")}`,
  );
}

for (const width of WIDTHS) {
  test(`the API quality result at ${width}`, async ({ browser }, testInfo) => {
    const { context, page, csp, viewport } = await openResult(
      browser,
      width,
      testInfo.project.name,
    );
    try {
      const grade = page.locator("[data-api-quality-grade]");
      await expect(grade).toBeVisible();

      // The security grade is drawn first and is a different element.
      const order = await page.evaluate(() => {
        const security = document.querySelector("[data-grade-tile]");
        const api = document.querySelector("[data-api-quality-grade]");
        return {
          securityFirst: Boolean(
            security &&
            api &&
            security.compareDocumentPosition(api) &
              Node.DOCUMENT_POSITION_FOLLOWING,
          ),
          shared: Boolean(security && api && api.contains(security)),
        };
      });
      expect(order.securityFirst, "the security grade comes first").toBe(true);
      expect(order.shared, "the grades share no element").toBe(false);
      await expect(grade).toContainText("Separate from the security grade");
      await expect(grade.locator("[data-api-grade-tile]")).toContainText("C");

      expectNone(
        await page.evaluate(horizontalOverflow, viewport.width),
        "horizontal overflow",
      );
      expectNone(await cspErrors(page, csp), "CSP violations");
      expectNone(await page.evaluate(iconCentring), "icons centred on text");
      expectNone(await axeViolations(page), "axe WCAG 2.1 AA, findings tab");

      // The panel, from the grade's own link, with every fix open.
      await grade.getByRole("button", { name: /API checks?$/ }).click();
      const panel = page.locator("[data-api-quality-panel]");
      await expect(panel).toBeVisible();
      await expect(panel.locator("[data-api-item]")).toHaveCount(14);
      for (const details of await panel.locator("details").all()) {
        await details.locator("summary").click();
      }
      await settle(page);
      expectNone(
        await page.evaluate(horizontalOverflow, viewport.width),
        "horizontal overflow, API quality tab",
      );
      expectNone(await page.evaluate(iconCentring), "icons centred, tab");
      expectNone(await axeViolations(page), "axe WCAG 2.1 AA, API quality tab");

      // A phone has no launcher, and launcherPlacement fails if one shows.
      await page.evaluate(() =>
        window.scrollTo(0, document.scrollingElement.scrollHeight),
      );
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
