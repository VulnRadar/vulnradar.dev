/**
 * Error, warning and success boxes are InlineAlert (components/shared/
 * inline-alert.tsx), not a div wearing its own border and fill.
 *
 * About twenty-five hand-rolled boxes used their own border and background
 * opacities, so the feedback that only appears when something has gone wrong
 * rendered in five shades across the product, and the ones that did not set
 * role="alert" were silent to a screen reader: an admin who clicked Block and
 * got a failure heard nothing.
 *
 * Two rules, both over source:
 *
 *   1. A class string that pairs a tone's border with its fill
 *      (border-destructive/N with bg-destructive/N, and the same for success
 *      and warning) lives in inline-alert.tsx. A pill, dot or badge, which is
 *      `rounded-full` and is a chip rather than a box, is not an alert and is
 *      the allowance.
 *   2. A box that is still hand-rolled in the destructive tone carries
 *      role="alert" or role="status", so it is at least announced while its
 *      owner converts it.
 *
 * BASELINE_BOXES and BASELINE_SILENT are the files other owners still have to
 * convert, by count. They only shrink.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(__dirname, "..", "..", "..");

const TONES = [
  "destructive",
  "\\[hsl\\(var\\(--success\\)\\)\\]",
  "\\[hsl\\(var\\(--warning\\)\\)\\]",
];
const PAIRS = TONES.map((t) => ({
  // The opacity is part of the match: a tinted border and fill is a box, a
  // solid fill with a solid border is a swatch or a checked checkbox.
  border: new RegExp(`(?:^|\\s)border-${t}/\\d+(?=\\s|$)`),
  fill: new RegExp(`(?:^|\\s)bg-${t}/\\d+(?=\\s|$)`),
}));

/** Hand-rolled boxes by file. Only shrinks. */
const BASELINE_BOXES: Record<string, number> = {
  "app/admin/page.tsx": 2,
  "app/browser/[id]/page.tsx": 2,
  "app/docs/api/playground/page.tsx": 1,
  "app/repos/page.tsx": 2,
  "components/admin/audit/audit-drawer.tsx": 1,
  "components/admin/features/blocked-data-manager.tsx": 3,
  "components/admin/features/contact-submissions-view.tsx": 1,
  "components/admin/features/engine-feedback-manager.tsx": 3,
  "components/admin/features/ip-rules-manager.tsx": 6,
  "components/admin/features/mass-email-manager.tsx": 1,
  "components/admin/features/queue-status-manager.tsx": 1,
  "components/admin/features/security-alerts-manager.tsx": 1,
  "components/admin/features/support-inbox.tsx": 3,
  "components/admin/notifications/notifications-manager.tsx": 4,
  "components/admin/shared/action-card.tsx": 2,
  "components/admin/shared/status-pill.tsx": 3,
  "components/admin/shared/toast.tsx": 2,
  "components/admin/staff/staff-list.tsx": 5,
  "components/admin/users/user-detail-panel.tsx": 4,
  "components/admin/users/user-edit-dialogs.tsx": 1,
  "components/admin/users/users-tab.tsx": 5,
  "components/ai-chat/chat-widget.tsx": 1,
  "components/auth/auth-shell.tsx": 1,
  "components/badge/badge-preview.tsx": 1,
  "components/browser/session-countdown.tsx": 2,
  "components/contact/contact-form.tsx": 1,
  "components/contact/support-tickets.tsx": 4,
  "components/domains/domain-control-panel.tsx": 1,
  "components/history/history-scan-row.tsx": 2,
  "components/modals/discord-profile-modal.tsx": 1,
  "components/modals/github-profile-modal.tsx": 1,
  "components/profile/tabs/developer/domains-section.tsx": 2,
  "components/profile/tabs/developer/webhooks-section.tsx": 2,
  "components/profile/tabs/profile-billing-tab.tsx": 10,
  "components/profile/tabs/profile-privacy-tab.tsx": 1,
  "components/profile/tabs/profile-security-tab.tsx": 1,
  "components/profile/tabs/profile-social-tab.tsx": 3,
  "components/repos/github-repo-picker-modal.tsx": 1,
  "components/repos/repo-detail.tsx": 1,
  "components/repos/repos-list.tsx": 1,
  "components/scanner/response-headers.tsx": 1,
  "components/scanner/scan-result-detail.tsx": 1,
  "components/shared/backup-codes-modal.tsx": 1,
  "components/shared/empty-state.tsx": 3,
  "components/shared/route-error.tsx": 1,
  "components/shared/save-confirmation-modal.tsx": 1,
};
/** Destructive boxes with no role, by file. Only shrinks. */
const BASELINE_SILENT: Record<string, number> = {
  "app/admin/page.tsx": 1,
  "components/admin/audit/audit-drawer.tsx": 1,
  "components/admin/features/blocked-data-manager.tsx": 1,
  "components/admin/features/engine-feedback-manager.tsx": 3,
  "components/admin/features/ip-rules-manager.tsx": 3,
  "components/admin/features/queue-status-manager.tsx": 1,
  "components/admin/shared/action-card.tsx": 1,
  "components/admin/staff/staff-list.tsx": 1,
  "components/admin/users/user-detail-panel.tsx": 2,
  "components/admin/users/users-tab.tsx": 2,
  "components/browser/session-countdown.tsx": 1,
  "components/domains/domain-control-panel.tsx": 1,
  "components/profile/tabs/profile-billing-tab.tsx": 1,
  "components/profile/tabs/profile-privacy-tab.tsx": 1,
  "components/shared/backup-codes-modal.tsx": 1,
  "components/shared/route-error.tsx": 1,
  "components/shared/save-confirmation-modal.tsx": 1,
};

const OWN_HOME = "components/shared/inline-alert.tsx";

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

function isBox(text: string): boolean {
  if (/(?:^|\s)rounded-full(?=\s|$)/.test(text)) return false;
  return PAIRS.some((p) => p.border.test(text) && p.fill.test(text));
}

function isDestructiveBox(text: string): boolean {
  return isBox(text) && PAIRS[0].border.test(text) && PAIRS[0].fill.test(text);
}

interface Counts {
  boxes: number;
  silent: number;
}

function scan(source: string, file = "source.tsx"): Counts {
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const counts: Counts = { boxes: 0, silent: 0 };
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node)
    ) {
      if (isBox(node.text)) {
        counts.boxes += 1;
        if (isDestructiveBox(node.text)) {
          // Walk up to the JSX element whose className this literal feeds.
          let el: ts.JsxOpeningLikeElement | null = null;
          for (let up: ts.Node | undefined = node; up; up = up.parent) {
            if (ts.isJsxAttribute(up)) {
              const o = up.parent.parent;
              el = ts.isJsxOpeningLikeElement(o) ? o : null;
              break;
            }
          }
          const hasRole =
            el !== null &&
            el.attributes.properties.some(
              (p) => ts.isJsxAttribute(p) && p.name.getText(sf) === "role",
            );
          if (el !== null && !hasRole) counts.silent += 1;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return counts;
}

describe("alert boxes", () => {
  const boxes: Record<string, number> = {};
  const silent: Record<string, number> = {};
  for (const file of ["app", "components"].flatMap((d) =>
    tsxFiles(path.join(ROOT, d)),
  )) {
    const rel = path.relative(ROOT, file).replace(/\\/g, "/");
    if (rel === OWN_HOME) continue;
    const c = scan(readFileSync(file, "utf8"), rel);
    if (c.boxes > 0) boxes[rel] = c.boxes;
    if (c.silent > 0) silent[rel] = c.silent;
  }

  function over(
    found: Record<string, number>,
    baseline: Record<string, number>,
  ) {
    return Object.entries(found)
      .filter(([file, n]) => n > (baseline[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} (allowed ${baseline[file] ?? 0})`);
  }

  it("pairs a tone's border and fill only inside InlineAlert", () => {
    expect(over(boxes, BASELINE_BOXES)).toEqual([]);
  });

  it("announces a hand-rolled destructive box", () => {
    expect(over(silent, BASELINE_SILENT)).toEqual([]);
  });

  it("knows a box from a chip", () => {
    const box = "rounded-lg border border-destructive/30 bg-destructive/10 p-3";
    const chip =
      "rounded-full border border-destructive/30 bg-destructive/10 px-2";
    expect(isBox(box)).toBe(true);
    expect(isBox(chip)).toBe(false);
    expect(isBox("border border-border bg-card")).toBe(false);
    expect(
      isBox("border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10"),
    ).toBe(true);
    expect(scan(`<div role="alert" className="${box}" />`).silent).toBe(0);
    expect(scan(`<div className="${box}" />`).silent).toBe(1);
  });

  it("InlineAlert still carries the pairs and the roles", () => {
    const src = readFileSync(path.join(ROOT, OWN_HOME), "utf8");
    expect(src).toContain("border-destructive/30 bg-destructive/10");
    expect(src).toMatch(/role=\{alertRole\(tone, live\)\}/);
  });
});
