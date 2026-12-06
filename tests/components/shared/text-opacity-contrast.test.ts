/**
 * Words are never set in a faded muted-foreground (ux-a11y-2).
 *
 * --muted-foreground only clears AA at full strength, so any `/NN` opacity
 * variant on text falls below 4.5:1 in one theme or both, which contradicts the
 * conformance claim at /legal/accessibility. components/auth had this pinned
 * for its footer (auth-footer-contrast.test.ts); this is the same rule over
 * every .tsx under app/ and components/.
 *
 * "Text" here is a class string that sets a text size beside the faded colour:
 * decorative glyphs and disabled controls fade without one. Hierarchy comes
 * from size and weight instead.
 *
 * BASELINE is what was already there when this landed, counted per file. It
 * only shrinks: a file may hold fewer than its entry (and its owner should
 * lower the entry), never more, and a new file gets none.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { THEMES, contrast, over, rgbToken, ROOT } from "./_contrast";

const SIZE = /(^|\s)text-(xs|sm|base|lg|xl|2xl|\[\d+(?:\.\d+)?px\])(\s|$)/;
const FADED = /(^|\s)text-muted-foreground\/\d+(\s|$)/;

/** How many class strings in `source` set a text size beside a faded muted-foreground. */
export function fadedTextCount(source: string): number {
  let n = 0;
  for (const m of source.matchAll(/["'`]([^"'`]*)["'`]/g)) {
    if (FADED.test(m[1]) && SIZE.test(m[1])) n++;
  }
  return n;
}

const BASELINE: Record<string, number> = {
  "app/browser/[id]/page.tsx": 5,
  "app/unsubscribe/page.tsx": 1,
  "components/admin/features/contact-submissions-view.tsx": 1,
  "components/admin/features/email-logs-manager.tsx": 1,
  "components/admin/features/settings-field.tsx": 1,
  "components/admin/features/system-settings-manager.tsx": 1,
  "components/ai-chat/chat-widget.tsx": 4,
  "components/compare/compare-host-picker.tsx": 2,
  "components/history/history-notes.tsx": 1,
  "components/scanner/crawl-url-selector.tsx": 1,
  "components/scanner/issue-detail.tsx": 1,
  "components/scanner/port-scan-panel.tsx": 1,
  "components/scanner/scan-result-detail.tsx": 1,
  "components/scanner/scanning-indicator.tsx": 1,
  "components/scanner/third-party-lookups-panel.tsx": 1,
  "components/shared/route-error.tsx": 1,
  "components/teams/team-join-success.tsx": 1,
};

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(ROOT, dir), {
    withFileTypes: true,
  })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) tsxFiles(rel, out);
    else if (e.name.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

const FILES = [...tsxFiles("app"), ...tsxFiles("components")];
const ACTUAL: Record<string, number> = {};
for (const rel of FILES) {
  const n = fadedTextCount(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  if (n > 0) ACTUAL[rel] = n;
}

describe("fadedTextCount", () => {
  it("counts text with a size, not a bare glyph or a placeholder variant", () => {
    expect(fadedTextCount('"text-xs text-muted-foreground/70"')).toBe(1);
    expect(fadedTextCount('"mt-1 text-[11px] text-muted-foreground/60"')).toBe(
      1,
    );
    expect(fadedTextCount('"h-4 w-4 text-muted-foreground/50"')).toBe(0);
    expect(
      fadedTextCount('"text-sm placeholder:text-muted-foreground/60"'),
    ).toBe(0);
    expect(fadedTextCount('"text-xs text-muted-foreground"')).toBe(0);
  });
});

describe("why the rule exists", () => {
  it.each([40, 60, 80])(
    "text-muted-foreground/%i misses AA on the page in at least one theme",
    (pct) => {
      const worst = Math.min(
        ...THEMES.map((theme) => {
          const bg = rgbToken(theme, "background");
          return contrast(
            over(rgbToken(theme, "muted-foreground"), bg, pct / 100),
            bg,
          );
        }),
      );
      expect(worst).toBeLessThan(4.5);
    },
  );
});

describe("no new faded text", () => {
  it("reads the source tree", () => {
    expect(FILES.length).toBeGreaterThan(300);
  });

  it("no file holds more faded text than its baseline", () => {
    const over = Object.entries(ACTUAL)
      .filter(([rel, n]) => n > (BASELINE[rel] ?? 0))
      .map(([rel, n]) => `${rel}: ${n} (baseline ${BASELINE[rel] ?? 0})`);
    expect(over).toEqual([]);
  });

  it("the baseline names no file that is already clean", () => {
    const stale = Object.keys(BASELINE).filter((rel) => !(rel in ACTUAL));
    expect(stale).toEqual([]);
  });
});
