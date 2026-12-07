import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Absolute dates come from lib/ui/format-date.ts. Nine local copies of
 * toLocaleDateString("en-US", ...) had drifted apart, and two with no locale
 * at all printed "9/16/2026" on one machine and "16/09/2026" on the next.
 *
 * This is a ratchet, not a ban on the existing sites: BASELINE is how many
 * hand-formatted calls each file had when the admin and always-English
 * surfaces moved over. A file may not exceed its count, an unlisted file may
 * not add one, and a count that dropped has to be lowered here so the gain
 * cannot be given back. What is left is deliberate (email and report
 * renderers, server routes, legal pages, the terms modal, the audit log) or
 * locale-less user-facing code that waits for the user-locale formatters.
 */
const ROOT = path.resolve(__dirname, "..", "..");
const SCANNED = ["app", "components", "lib"];

/** toLocaleString is also how numbers are grouped, so only a date-style call counts. */
const DATE_OPTION =
  /\b(?:year|month|day|weekday|hour|minute|dateStyle|timeStyle)\s*:/;

const BASELINE: Record<string, number> = {
  "app/actions/stripe.ts": 1,
  "app/api/internal/admin/route.ts": 1,
  "app/api/internal/ai/chat/route.ts": 1,
  "app/api/v3/badge/[token]/route.ts": 1,
  "app/api/v3/webhooks/stripe/route.ts": 1,
  "app/legal/accessibility/page.tsx": 1,
  "app/legal/page.tsx": 1,
  "components/admin/audit/audit-log.tsx": 1,
  "components/host/danger-score-trend-utils.ts": 1,
  "components/legal/legal-page-header.tsx": 1,
  "components/modals/tos-modal.tsx": 1,
  "components/profile/tabs/developer/schedule-time-utils.ts": 1,
  "components/profile/tabs/profile-billing-tab.tsx": 4,
  "components/scanner/dashboard.tsx": 1,
  "components/scanner/screenshot-panel.tsx": 1,
  "components/scanner/share-expiry.ts": 1,
  "lib/email/email.ts": 2,
  "lib/reports/format-instant.ts": 2,
  "lib/ui/format-date.ts": 4,
  "lib/ui/relative-time.ts": 1,
};

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
}

/** Calls in `src` that format a date by hand. Exported shape is tested below. */
function countHandFormattedDates(src: string): number {
  const code = stripComments(src);
  let count = (code.match(/\.toLocale(?:Date|Time)String\(/g) ?? []).length;
  for (const m of code.matchAll(/\.toLocaleString\(/g)) {
    if (DATE_OPTION.test(code.slice(m.index, m.index + 300))) count++;
  }
  return count;
}

let cached: Record<string, number> | undefined;

function actualCounts(): Record<string, number> {
  if (cached) return cached;
  const found: Record<string, number> = {};
  for (const dir of SCANNED) {
    for (const file of sourceFiles(path.join(ROOT, dir))) {
      const n = countHandFormattedDates(readFileSync(file, "utf8"));
      if (n > 0) found[path.relative(ROOT, file).split(path.sep).join("/")] = n;
    }
  }
  return (cached = found);
}

describe("hand-formatted dates", () => {
  it("counts date calls but not comments or number grouping", () => {
    expect(
      countHandFormattedDates(
        `// a.toLocaleDateString("en-US")\n/* b.toLocaleTimeString() */\nx.toLocaleString("en-US");\nn.toLocaleString();`,
      ),
    ).toBe(0);
    expect(
      countHandFormattedDates(
        `d.toLocaleDateString(); d.toLocaleTimeString([], {}); d.toLocaleString("en-US", { month: "short" });`,
      ),
    ).toBe(3);
  });

  it("finds the source tree at all", () => {
    expect(sourceFiles(path.join(ROOT, "components")).length).toBeGreaterThan(
      100,
    );
  });

  it("adds no new toLocaleDateString, toLocaleTimeString or date-style toLocaleString", () => {
    const actual = actualCounts();
    const over = Object.entries(actual)
      .filter(([file, n]) => n > (BASELINE[file] ?? 0))
      .map(([file, n]) => `${file}: ${n}, allowed ${BASELINE[file] ?? 0}`);
    expect(
      over,
      "use formatDate, formatDateTime, formatMonthDay or formatTime from lib/ui/format-date.ts",
    ).toEqual([]);
  }, 120_000);

  it("keeps the baseline honest: a file that improved lowers its count", () => {
    const actual = actualCounts();
    const stale = Object.entries(BASELINE)
      .filter(([file, n]) => (actual[file] ?? 0) < n)
      .map(([file, n]) => `${file}: baseline ${n}, now ${actual[file] ?? 0}`);
    expect(stale).toEqual([]);
  }, 120_000);
});
