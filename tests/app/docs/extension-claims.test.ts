import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { PLANS } from "@/lib/billing/catalog";
import {
  planChangesInEffectOn,
  withPre40Floor,
} from "@/lib/billing/plan-transition";
import { CONFIG_BILLING_PLAN_CHANGES_EFFECTIVE_DATE } from "@/lib/config/config-values";
import { escapeRegExp } from "@/lib/scanner/_helpers";
import { EXTENSION_FACTS } from "../../fixtures/extension/facts";

/**
 * The docs page states numbers about what the extension does: how long the
 * card stays quiet, how often a site is looked up, how often auto-scan may
 * fire. The numbers live in the extension's code; the prose is written by
 * hand, and a privacy or behaviour statement is the last place a stale figure
 * belongs. The docs page said 24 hours for a suppression window that has been
 * 4 hours since it was written.
 *
 * The extension lives in VulnRadar/vulnradar-extension, so the numbers come
 * from tests/fixtures/extension/facts.ts. Its README and its own copy are
 * checked in that repository.
 */

const ROOT = resolve(__dirname, "../../..");
const DOCS = readFileSync(
  resolve(ROOT, "app/docs/extension/page.tsx"),
  "utf8",
).replace(/\s+/g, " ");

const HOUR = 60 * 60 * 1000;

function numberAfter(source: string, pattern: RegExp): number {
  const m = pattern.exec(source);
  expect(m, `${pattern} not found`).toBeTruthy();
  return Number(m![1]);
}

describe("docs/extension states the extension's real numbers", () => {
  it("says the card stays quiet for the suppression window, in hours", () => {
    expect(
      numberAfter(DOCS, /stays quiet on later page loads[^.]*?for (\d+) hours/),
    ).toBe(EXTENSION_FACTS.shownSuppressMs / HOUR);
  });

  it("says Snooze lasts as long as the snooze constant", () => {
    expect(EXTENSION_FACTS.snoozeDurationMs / HOUR).toBe(24);
    expect(DOCS).toContain("Snooze 24h");
  });

  it("states the lookup interval from the throttle constant", () => {
    expect(numberAfter(DOCS, /at most once every (\d+) seconds per site/)).toBe(
      EXTENSION_FACTS.reputationThrottleMs / 1000,
    );
  });

  it("states the auto-scan cooldown and throttle defaults", () => {
    expect(
      numberAfter(
        DOCS,
        /at most one automatic scan of a site every (\d+) hours/,
      ),
    ).toBe(EXTENSION_FACTS.defaultSettings.autoScanHostCooldownHours);
    expect(
      numberAfter(DOCS, /at most one every (\d+) seconds across all sites/),
    ).toBe(EXTENSION_FACTS.defaultSettings.autoScanThrottleSeconds);
  });

  it("lists every private suffix the extension skips", () => {
    // includes() and a boolean, not toContain: a failure would otherwise print
    // the whole page source as the "received" value.
    for (const suffix of EXTENSION_FACTS.nonPublicSuffixes) {
      // ".local" must not be satisfied by ".localhost", so the suffix has to end
      // where a word does.
      const named = new RegExp(`${escapeRegExp(suffix)}(?![a-z])`);
      expect(named.test(DOCS), `docs page: ${suffix}`).toBe(true);
    }
  });

  it("does not call the global throttle per-host, which it is not", () => {
    expect(DOCS).not.toMatch(/throttled per host/i);
  });

  it("describes the Site Alerts lookup as origin and path, never the query", () => {
    expect(DOCS).toMatch(/without (?:its|the) query string/);
    expect(DOCS).not.toMatch(/full URL|full page URL/i);
  });

  it("tells new users the free plan's daily scans, as the catalog has them", () => {
    // The welcome page states it in its own copy, so a catalog change has to
    // reach the extension too. Until the plan-changes date a free account
    // still gets the pre-4.0 number, so either one is true until then; from
    // that date only the catalog's is.
    const free = PLANS.find((p) => p.id === "free");
    expect(free, "a free plan in lib/billing/catalog.ts").toBeDefined();
    // No number on the page is nothing to go stale.
    if (EXTENSION_FACTS.welcomeFreeDailyScans === null) return;
    const trueNow = new Set([free!.limits.dailyScans]);
    if (
      !planChangesInEffectOn(
        CONFIG_BILLING_PLAN_CHANGES_EFFECTIVE_DATE,
        new Date(),
      )
    ) {
      trueNow.add(withPre40Floor("free", free!.limits).dailyScans);
    }
    expect(
      trueNow.has(EXTENSION_FACTS.welcomeFreeDailyScans),
      `the extension's welcome page (VulnRadar/vulnradar-extension) and tests/fixtures/extension/facts.ts say ${EXTENSION_FACTS.welcomeFreeDailyScans}, a free account gets ${[...trueNow].join(" or ")}`,
    ).toBe(true);
  });

  it("has auto-scan off by default, as the page says", () => {
    expect(EXTENSION_FACTS.defaultSettings.autoScan).toBe("off");
    expect(DOCS).toContain("Off by default");
  });
});
