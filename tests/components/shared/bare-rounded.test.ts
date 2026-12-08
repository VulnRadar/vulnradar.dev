/**
 * No bare `rounded` anywhere in app/ or components/ (CLAUDE.md, "Radius
 * ladder"). It is a 4px radius, which is not a rung: it sat beside 6px chips
 * and 8px buttons on about sixty code chips, kbd tags, link focus shapes and
 * skeletons.
 *
 *   rounded-md    chip, code, kbd, badge, input
 *   rounded-full  icon button, dot, avatar
 *   rounded-sm    the focus ring of a link that has no background, with
 *                 focus.ring
 *
 * tests/components/ui/primitive-radius.test.ts pins the shared primitives
 * one by one; this is the whole tree. BASELINE is every file that still has
 * one, by count, so it only shrinks and a new one fails. Comments are not
 * code: "the rounded label" in prose is not a class.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..", "..");

/** `rounded` as a whole class, not the start of rounded-md or a variant of it. */
const BARE_ROUNDED = /(?:^|[\s"'`])rounded(?=[\s"'`])/g;

/** Files not brought onto the ladder yet, by count. Only shrinks. */
const BASELINE: Record<string, number> = {
  "app/docs/api/playground/page.tsx": 2,
  "components/admin/features/backup-manager.tsx": 1,
  "components/admin/features/engine-feedback-manager.tsx": 1,
  "components/ai-chat/chat-widget.tsx": 1,
  "components/auth/auth-layout.tsx": 1,
  "components/auth/login-2fa-form.tsx": 1,
  "components/auth/login-form.tsx": 4,
  "components/auth/reset-password-form.tsx": 1,
  "components/auth/signup-form.tsx": 1,
  "components/compare/compare-header.tsx": 1,
  "components/compare/compare-host-picker.tsx": 1,
  "components/compare/compare-host-scan-picker.tsx": 1,
  "components/dashboard/dashboard-skeleton.tsx": 1,
  "components/docs/docs-endpoint-card.tsx": 1,
  "components/docs/docs-search.tsx": 1,
  "components/landing/landing-api-example.tsx": 1,
  "components/profile/tabs/developer/api-keys-section.tsx": 1,
  "components/profile/tabs/developer/developer-tab-skeleton.tsx": 1,
  "components/scanner/dashboard.tsx": 6,
  "components/shared/command-palette.tsx": 4,
  "components/shared/cookie-notice.tsx": 1,
  "components/shared/stat-strip.tsx": 2,
};

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsxFiles(full));
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/** Drops block comments, JSX comments and whole-line or trailing `//` comments. */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[\s;{(,])\/\/.*$/gm, "$1");
}

function bareRoundedIn(source: string): number {
  return withoutComments(source).match(BARE_ROUNDED)?.length ?? 0;
}

describe("bare rounded", () => {
  const counts: Record<string, number> = {};
  for (const file of ["app", "components"].flatMap((d) =>
    tsxFiles(path.join(ROOT, d)),
  )) {
    const n = bareRoundedIn(readFileSync(file, "utf8"));
    if (n > 0) counts[path.relative(ROOT, file).replace(/\\/g, "/")] = n;
  }

  it("is not in a file past its recorded count", () => {
    const over = Object.entries(counts)
      .filter(([file, n]) => n > (BASELINE[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} (allowed ${BASELINE[file] ?? 0})`);
    expect(over).toEqual([]);
  });

  it("finds a class and ignores prose", () => {
    expect(bareRoundedIn('<code className="rounded bg-muted">')).toBe(1);
    expect(bareRoundedIn('<code className="px-1 rounded">')).toBe(1);
    expect(bareRoundedIn('<code className="rounded-md bg-muted">')).toBe(0);
    expect(bareRoundedIn("// the rounded label, not the exact total")).toBe(0);
    expect(bareRoundedIn("{/* a rounded overflow box */}")).toBe(0);
  });

  it("keeps the marketing, pricing and failure pages on the ladder", () => {
    for (const rel of [
      "app/pricing/page.tsx",
      "app/security/page.tsx",
      "app/checks/page.tsx",
      "app/checks/checks-filter.tsx",
      "components/landing/landing-categories.tsx",
      "components/landing/landing-sample-finding.tsx",
      "components/pricing/pricing-features.tsx",
    ]) {
      expect(bareRoundedIn(readFileSync(path.join(ROOT, rel), "utf8"))).toBe(0);
    }
  });
});
