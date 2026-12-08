import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * A panel is one of two things, and the difference means something.
 *
 *   rounded-xl border border-border bg-card            the panel itself
 *   rounded-xl border border-border/50 bg-card/50      a panel inside a panel
 *
 * The second is quieter on purpose: it is what a section uses when it sits
 * inside something that is already a card, so the nesting reads as nesting
 * rather than as two competing boxes.
 *
 * There were seven combinations across 119 call sites: border-border/60 with a
 * solid card, /50 with a solid card, /60 with bg-card/40, /60 with bg-card/50,
 * /50 with bg-card/30. Nobody chose those; they are what happens when the
 * nearest file is copied and the opacity is typed from memory, and the result
 * is cards on /pricing, /repos, /teams and the support inbox each a shade
 * different from the same card elsewhere.
 *
 * This is the guard that keeps it at two. If a third tone is genuinely needed,
 * it belongs here and in STYLE.md's radius ladder first, so it is a decision
 * rather than a typo.
 */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const ALLOWED = new Set([
  "rounded-xl border border-border bg-card",
  "rounded-xl border border-border/50 bg-card/50",
]);
const PANEL = /rounded-xl border border-border(?:\/\d+)? bg-card(?:\/\d+)?/g;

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

/**
 * The tones that sneak past PANEL because the panel is not written out as
 * `rounded-xl border border-border bg-card` in one run: border-border/60 and
 * /40 with a solid or half card (the /tools, /checks and /alternatives cards
 * were a shade off the same card on /pricing), and muted-fill panels. A
 * `bg-muted/30` well is the one fill allowed beside the quiet border, because
 * that is how a code block or a diff well is drawn.
 */
const FILL = /\bborder border-border\/(\d+) bg-(card|muted)(?:\/(\d+))?/g;

function isStrayFill(match: string): boolean {
  const m = /border-border\/(\d+) bg-(card|muted)(?:\/(\d+))?/.exec(match);
  if (!m) return false;
  const [, border, fill, alpha] = m;
  if (border !== "50") return true;
  return !(
    (fill === "card" && alpha === "50") ||
    (fill === "muted" && alpha === "30")
  );
}

/**
 * Files other owners have not brought onto the two tones yet, by the number
 * of strays still in each. The list only shrinks: a file not named here, or
 * one past its count, fails. Delete an entry when its file reaches zero.
 */
const FILL_BASELINE: Record<string, number> = {
  "app/alternatives/[competitor]/page.tsx": 1,
  "app/browser/[id]/page.tsx": 1,
  "app/host/[hostname]/page.tsx": 1,
  "app/repos/page.tsx": 2,
  "app/shared/[token]/page.tsx": 1,
  "components/admin/features/backup-manager.tsx": 1,
  "components/admin/features/billing-overview-manager.tsx": 1,
  "components/admin/features/content-manager.tsx": 1,
  "components/admin/features/email-logs-manager.tsx": 6,
  "components/admin/features/error-logs-manager.tsx": 1,
  "components/admin/features/queue-status-manager.tsx": 3,
  "components/admin/features/updater-manager.tsx": 1,
  "components/admin/scans/scan-inspector.tsx": 3,
  "components/admin/shared/skeleton.tsx": 1,
  "components/admin/users/user-detail-panel.tsx": 4,
  "components/admin/users/user-edit-dialogs.tsx": 1,
  "components/ai-chat/chat-widget.tsx": 1,
  "components/auth/auth-shell.tsx": 1,
  "components/billing/checkout-shell.tsx": 1,
  "components/billing/credit-topup.tsx": 2,
  "components/contact/support-tickets.tsx": 2,
  "components/docs/docs-search.tsx": 1,
  "components/history/history-detail-header.tsx": 1,
  "components/landing/landing-api-example.tsx": 1,
  "components/profile/tabs/developer/api-keys-section.tsx": 2,
  "components/profile/tabs/profile-developer-tab.tsx": 1,
  "components/profile/tabs/profile-social-tab.tsx": 2,
  "components/scanner/issue-detail.tsx": 1,
  "components/shared/command-palette.tsx": 4,
  "components/teams/team-detail-header.tsx": 1,
  "components/teams/team-member-scans.tsx": 1,
  "components/ui/pagination-control.tsx": 1,
};
const CARD_BASELINE: Record<string, number> = {
  "app/docs/developers/page.tsx": 3,
  "app/docs/rate-limits/page.tsx": 5,
  "app/docs/setup/page.tsx": 19,
  "app/docs/webhooks/page.tsx": 6,
  "components/profile/tabs/profile-social-tab.tsx": 1,
};

const CARD_TAG = /<Card\b[^>]*?className="([^"]*)"/gs;

/** `<Card className>` keeps the primitive's tone or swaps in the quiet pair. */
function isStrayCard(className: string): boolean {
  const border = /(?:^|\s)border-border(?:\/(\d+))?(?=\s|$)/.exec(className);
  const bg = /(?:^|\s)bg-card(?:\/(\d+))?(?=\s|$)/.exec(className);
  if (!border && !bg) return false;
  if (!border || !bg) return true;
  return (border[1] ?? "") !== (bg[1] ?? "");
}

function rel(file: string) {
  return path.relative(ROOT, file).replace(/\\/g, "/");
}

describe("panel tones", () => {
  const files = ["app", "components"].flatMap((d) =>
    tsxFiles(path.join(ROOT, d)),
  );

  it("has panels to check", () => {
    const total = files.reduce(
      (n, f) => n + (readFileSync(f, "utf8").match(PANEL)?.length ?? 0),
      0,
    );
    expect(total).toBeGreaterThan(50);
  });

  it("uses only the two documented tones", () => {
    const strays: string[] = [];
    for (const file of files) {
      for (const match of readFileSync(file, "utf8").match(PANEL) ?? []) {
        if (!ALLOWED.has(match)) {
          strays.push(`${rel(file)}: ${match}`);
        }
      }
    }
    expect(strays).toEqual([]);
  });

  it("catches the border and fill pairs that dodge the panel pattern", () => {
    const counts: Record<string, number> = {};
    for (const file of files) {
      const n = (readFileSync(file, "utf8").match(FILL) ?? []).filter(
        isStrayFill,
      ).length;
      if (n > 0) counts[rel(file)] = n;
    }
    const over = Object.entries(counts)
      .filter(([file, n]) => n > (FILL_BASELINE[file] ?? 0))
      .map(
        ([file, n]) => `${file}: ${n} (allowed ${FILL_BASELINE[file] ?? 0})`,
      );
    expect(over).toEqual([]);
  });

  it("holds <Card className> to the same two tones", () => {
    const counts: Record<string, number> = {};
    for (const file of files) {
      const n = [...readFileSync(file, "utf8").matchAll(CARD_TAG)].filter((m) =>
        isStrayCard(m[1]),
      ).length;
      if (n > 0) counts[rel(file)] = n;
    }
    const over = Object.entries(counts)
      .filter(([file, n]) => n > (CARD_BASELINE[file] ?? 0))
      .map(
        ([file, n]) => `${file}: ${n} (allowed ${CARD_BASELINE[file] ?? 0})`,
      );
    expect(over).toEqual([]);
  });

  it("recognises a stray when it sees one", () => {
    expect(isStrayFill("border border-border/60 bg-card")).toBe(true);
    expect(isStrayFill("border border-border/40 bg-muted/20")).toBe(true);
    expect(isStrayFill("border border-border/50 bg-card/50")).toBe(false);
    expect(isStrayFill("border border-border/50 bg-muted/30")).toBe(false);
    expect(isStrayCard("p-6 border-border/40")).toBe(true);
    expect(isStrayCard("border-border/50 bg-card/50 overflow-hidden")).toBe(
      false,
    );
    expect(isStrayCard("p-6 border-primary/50 bg-primary/5")).toBe(false);
  });

  it("keeps the Card primitive on the panel rung with the top-level tone", () => {
    const card = readFileSync(
      path.join(ROOT, "components/ui/card.tsx"),
      "utf8",
    );
    expect(card).toContain("rounded-xl border border-border bg-card");
    expect(card).not.toMatch(/rounded-lg border bg-card/);
  });
});
