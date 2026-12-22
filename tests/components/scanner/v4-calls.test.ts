/**
 * What the scanner components send to the v4 operations they call, pinned from
 * source: tsconfig keeps `jsx: preserve`, so a .tsx component cannot be
 * imported into a test, and the call a component makes is a contract between
 * lines. Each assertion is the v3 spelling that would answer a v4 request with
 * an error the person sees as "the AI service refused the request".
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../..");

function code(rel: string): string {
  return fs
    .readFileSync(path.join(ROOT, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const MENU = code("components/scanner/scan-actions-menu.tsx");
const DISCOVERY = code("components/scanner/subdomain-discovery.tsx");
const DASH_PAGE = code("app/dashboard/page.tsx");

describe("the scan actions menu on v4", () => {
  it("names the scan to verify as scanId, the v4 field", () => {
    expect(MENU).toMatch(/API\.SCAN_VERIFY,\s*\{ scanId \}/);
    expect(MENU).not.toContain("scanHistoryId");
  });

  it("reads a scan's teams from teamIds, which v4 sends and teamId it does not", () => {
    expect(MENU).not.toMatch(/\bteamId\?:/);
    expect(MENU).toContain("setAssignedTeamIds(d.teamIds ?? [])");
  });

  it("files the GitHub issue and opens the browser view through their own entries", () => {
    expect(MENU).toContain("API.SCAN_GITHUB_ISSUE");
    expect(MENU).toContain("API.BROWSER_SESSIONS");
  });

  it("keeps report generation on the client", () => {
    // Summary and verify call the API; the downloads do not.
    expect(MENU).not.toMatch(/API\.HISTORY_REPORT/);
  });
});

describe("subdomain discovery on v4", () => {
  it("sends the progress token under its v4 name", () => {
    expect(DISCOVERY).toContain("progressToken");
    expect(DISCOVERY).toMatch(
      /JSON\.stringify\(\{ url, forceRefresh, progressToken \}\)/,
    );
    expect(DISCOVERY).not.toMatch(/\brequestId\b/);
  });

  it("polls progress with that same token", () => {
    expect(DISCOVERY).toContain("API.SCAN_DISCOVER_PROGRESS(progressToken)");
  });
});

describe("the dashboard page on v4", () => {
  it("queues a bulk batch through its own entry, never a suffix on API.SCAN", () => {
    expect(DASH_PAGE).toContain("fetch(API.SCAN_BULK");
    expect(DASH_PAGE).not.toMatch(/\$\{API\.SCAN\}/);
  });

  it("follows the bulk answer's own rows, not v3's total", () => {
    expect(DASH_PAGE).toContain("startBulk(data?.results");
    expect(DASH_PAGE).not.toContain("data?.total");
  });

  it("branches a refused bulk batch on its code, not on statusCode", () => {
    expect(DASH_PAGE).toContain('data?.code === "CONCURRENT_SCAN_LIMIT"');
    expect(DASH_PAGE).toContain('data?.code === "DAILY_LIMIT"');
    expect(DASH_PAGE).not.toContain("statusCode");
  });

  it("verifies with scanId and cancels through the status entry", () => {
    expect(DASH_PAGE).toContain("JSON.stringify({ scanId })");
    expect(DASH_PAGE).toMatch(
      /fetch\(API\.SCAN_STATUS\(runningScanId\), \{ method: "DELETE" \}\)/,
    );
  });

  it("holds one id for the finished scan, the public one", () => {
    expect(DASH_PAGE).not.toMatch(/scanHistoryId|scanPublicId/);
  });

  it("opens, patches and rereads the scan through the history item entry", () => {
    // The verdict refresh, the notes save and the target type reload.
    expect(DASH_PAGE.match(/API\.HISTORY_ITEM\(scanId\)/g)?.length).toBe(3);
  });
});
