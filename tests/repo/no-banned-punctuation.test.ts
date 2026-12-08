import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * User-facing copy carries no em dash, en dash or middle dot (CLAUDE.md,
 * "Copy voice"). The failure pages joined their link rows with a middle dot
 * and the pricing, security and terms screens used one as a separator, and
 * the rule had no guard, so each new surface copied the nearest string.
 *
 * Parsed with the TypeScript compiler so a comment is not a hit and a
 * template literal is read piece by piece. JSX text counts as a literal, and
 * so do the HTML and unicode-escape spellings of the same characters.
 *
 * Walked: app, components, lib/email, lib/scanner and the lib/i18n/messages
 * catalogs. lib/ai is not walked on purpose: the prompts there name the
 * character in order to forbid it ("never write an em dash"), and a prompt
 * cannot tell a model to avoid a character without printing it. lib/scanner
 * has its own stricter guard for the em dash
 * (tests/repo/scanner-no-em-dash.test.ts), so it is held here to the two
 * characters that guard does not cover.
 *
 * DEBT is every file still carrying one, by count, so the list only shrinks:
 * a file that is not listed, or has more than its number, fails. Lower the
 * number when you clean a file, and delete the entry at zero.
 */
const ROOT = path.resolve(__dirname, "../..");

const EVERYWHERE =
  /[\u2014\u2013\u00b7]|\\u(?:2014|2013|00b7)|&(?:mdash|ndash|middot);|&#(?:8212|8211|183|x2014|x2013|xb7);/i;
const WITHOUT_EM_DASH =
  /[\u2013\u00b7]|\\u(?:2013|00b7)|&(?:ndash|middot);|&#(?:8211|183|x2013|xb7);/i;

const DEBT: Record<string, number> = {
  "app/browser/[id]/page.tsx": 1,
  "app/checks/category/[category]/page.tsx": 1,
  "components/admin/features/ai-chats-manager.tsx": 1,
  "components/admin/features/contact-submissions-view.tsx": 2,
  "components/admin/features/content-manager.tsx": 1,
  "components/admin/features/email-logs-manager.tsx": 1,
  "components/admin/features/engine-feedback-manager.tsx": 1,
  "components/admin/features/error-logs-manager.tsx": 1,
  "components/admin/features/ip-rules-manager.tsx": 1,
  "components/admin/features/queue-status-manager.tsx": 7,
  "components/admin/features/support-inbox.tsx": 6,
  "components/admin/scans/scan-inspector.tsx": 3,
  "components/admin/staff/staff-list.tsx": 1,
  "components/admin/users/user-detail-panel.tsx": 6,
  "components/admin/users/users-tab.tsx": 2,
  "components/contact/support-tickets.tsx": 5,
  "components/domains/domain-control-panel.tsx": 2,
  "components/history/history-scan-row.tsx": 1,
  "components/legal/legal-page-header.tsx": 6,
  "components/profile/tabs/profile-social-tab.tsx": 1,
  "components/scanner/issue-detail.tsx": 1,
  "components/scanner/panel-refresh.tsx": 1,
  "components/scanner/subdomain-discovery.tsx": 1,
  "components/teams/team-detail-header.tsx": 1,
  "components/teams/team-member-scans.tsx": 1,
  "lib/email/html-to-text.ts": 3,
};

const DIRS = ["app", "components", "lib/email", "lib/scanner"];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function jsonFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) jsonFiles(full, out);
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

function literalsWithBanned(source: string, file: string, banned: RegExp) {
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  let hits = 0;
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      if (banned.test(node.getText(sf))) hits += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

const rel = (file: string) => path.relative(ROOT, file).replace(/\\/g, "/");

describe("no banned punctuation in user-facing copy", () => {
  const counts = new Map<string, number>();
  for (const dir of DIRS) {
    for (const file of sourceFiles(path.join(ROOT, dir))) {
      const key = rel(file);
      const banned = key.startsWith("lib/scanner/")
        ? WITHOUT_EM_DASH
        : EVERYWHERE;
      const n = literalsWithBanned(fs.readFileSync(file, "utf8"), file, banned);
      if (n > 0) counts.set(key, n);
    }
  }
  for (const file of jsonFiles(path.join(ROOT, "lib/i18n/messages"))) {
    const n = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => EVERYWHERE.test(line)).length;
    if (n > 0) counts.set(rel(file), n);
  }

  it("never grows a file past its recorded count", () => {
    const over = [...counts]
      .filter(([file, n]) => n > (DEBT[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} (allowed ${DEBT[file] ?? 0})`);
    expect(over).toEqual([]);
  });

  it("only lists files that exist", () => {
    const gone = Object.keys(DEBT).filter(
      (file) => !fs.existsSync(path.join(ROOT, file)),
    );
    expect(gone).toEqual([]);
  });

  it("keeps the failure pages and the pages cleaned with them clean", () => {
    for (const file of [
      "app/error.tsx",
      "app/not-found.tsx",
      "app/global-error.tsx",
      "components/shared/not-found-view.tsx",
      "components/shared/maintenance-screen.tsx",
      "app/pricing/page.tsx",
      "app/security/page.tsx",
      "components/modals/tos-modal.tsx",
      "app/tools/link-checker/page.tsx",
    ]) {
      expect(counts.get(file) ?? 0, file).toBe(0);
    }
  });

  it("recognises each spelling of each character", () => {
    const hit = (text: string) => EVERYWHERE.test(text);
    expect(hit("Security \u00b7 Responsible disclosure")).toBe(true);
    expect(hit("a \u2013 b")).toBe(true);
    expect(hit("a \u2014 b")).toBe(true);
    expect(hit("a &middot; b")).toBe(true);
    expect(hit("a \\u2014 b")).toBe(true);
    expect(hit("Security: responsible disclosure")).toBe(false);
    expect(WITHOUT_EM_DASH.test("a \u2014 b")).toBe(false);
  });
});
