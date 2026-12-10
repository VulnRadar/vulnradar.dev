/**
 * No rows of big, individually coloured numbers (owner, ledger 6k17: "no rows
 * of big, individually coloured numbers anywhere", said twice, about the
 * shared reports and the email logs).
 *
 * Two patterns replace them, both in components/shared: `StatSummary` for
 * numbers that are parts of a whole (a total, a proportional bar, a legend),
 * and `StatCards` for independent counts (foreground numbers on a card grid, no
 * per-number colour). This test flags the two ways the old look comes back:
 *
 * 1. a call site that passes `textTone` or `iconTone` to a stat component. The
 *    props are gone, so passing one means the author still thinks the number
 *    should be coloured.
 * 2. a class string that sets a text size of text-lg or larger together with a
 *    severity, ok, warn or raw palette TEXT colour. A coloured background dot
 *    or bar is fine: it says which part is which. A coloured big number is the
 *    thing the owner rejected.
 *
 * KNOWN is the ratchet: today's offending files and their counts. It fails
 * when a file's count RISES or a new file appears, and never when a count
 * falls, so the clusters that fix their page do not have to edit this file.
 * ui-refresh-qa-gate (wave 8g) empties the map.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { countByFile, ratchet, stripComments } from "./_source-files";

const KNOWN: Record<string, number> = {
  "app/unsubscribe/page.tsx": 1,
  "components/assets/assets-stats.tsx": 6,
  "components/history/history-stats.tsx": 7,
  "components/repos/repos-stats.tsx": 6,
  "components/scanner/dashboard.tsx": 4,
  "components/scanner/scan-summary.tsx": 1,
  "components/shares/shares-stats.tsx": 7,
};

const LITERAL = /"([^"\n]*)"|`([^`]*)`/g;

/** text-lg, text-xl .. text-9xl, and text-[18px] or larger, with any variant prefix. */
function isBigText(token: string): boolean {
  const name = token.replace(/^(?:[\w-]+:)*/, "");
  if (/^text-(?:lg|[2-9]?xl)$/.test(name)) return true;
  const px = /^text-\[(\d+(?:\.\d+)?)px\]$/.exec(name);
  if (px) return Number(px[1]) >= 18;
  const rem = /^text-\[(\d+(?:\.\d+)?)rem\]$/.exec(name);
  return rem ? Number(rem[1]) >= 1.125 : false;
}

const PALETTE =
  "red|green|amber|orange|yellow|emerald|rose|lime|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink";

/** A text colour that says "this number is a state": severity, ok, warn, destructive or raw palette. */
function isStateTextColour(token: string): boolean {
  const name = token.replace(/^(?:[\w-]+:)*/, "");
  if (
    /^text-\[hsl\(var\(--(?:severity|success|warning|destructive|ok|warn|crit)/.test(
      name,
    )
  )
    return true;
  if (/^text-(?:destructive|success|warning)(?:\/\d+)?$/.test(name))
    return true;
  return new RegExp(`^text-(?:${PALETTE})-\\d{2,3}$`).test(name);
}

function isColouredBigNumber(tokens: string[]): boolean {
  return tokens.some(isBigText) && tokens.some(isStateTextColour);
}

/** The text of every cn(...) call, sliced at its matching close paren. */
function cnCalls(src: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const call of src.matchAll(/\bcn\(/g)) {
    const open = (call.index ?? 0) + 2;
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) {
        out.push({ start: open, end: i });
        break;
      }
    }
  }
  return out;
}

/** How many class groups in `source` pair a big text size with a state colour. */
export function colouredBigNumbers(source: string): number {
  const src = stripComments(source);
  const calls = cnCalls(src);
  let n = 0;
  for (const { start, end } of calls) {
    const tokens: string[] = [];
    for (const lit of src.slice(start, end).matchAll(LITERAL)) {
      tokens.push(...(lit[1] ?? lit[2]).split(/\s+/));
    }
    if (isColouredBigNumber(tokens)) n++;
  }
  for (const lit of src.matchAll(LITERAL)) {
    const at = lit.index ?? 0;
    // A literal inside a cn() call was judged with its siblings above.
    if (calls.some((c) => at >= c.start && at <= c.end)) continue;
    if (isColouredBigNumber((lit[1] ?? lit[2]).split(/\s+/))) n++;
  }
  return n;
}

/** How many times `source` passes textTone or iconTone as a prop or a key. */
export function toneProps(source: string): number {
  return (stripComments(source).match(/\b(?:textTone|iconTone)\s*[:=]/g) ?? [])
    .length;
}

function offences(): Record<string, number> {
  return countByFile(["app", "components"], (src, file) => {
    if (!file.endsWith(".tsx")) return 0;
    return colouredBigNumbers(src) + toneProps(src);
  });
}

/** Every file that lays stats out, which must stay a grid and never a line. */
const STAT_FILES = [
  "components/shared/stat-cards.tsx",
  "components/shared/stat-summary.tsx",
  "components/assets/assets-stats.tsx",
  "components/history/history-stats.tsx",
  "components/repos/repos-stats.tsx",
  "components/shares/shares-stats.tsx",
  "components/history/history-stats-skeleton.tsx",
];

describe("no coloured stat rows", () => {
  it.each(STAT_FILES)("%s does not render stats as a flex-wrap line", (rel) => {
    const src = stripComments(
      fs.readFileSync(path.join(process.cwd(), rel), "utf8"),
    );
    expect(src).not.toContain("flex-wrap");
  });

  it("StatCards has no state colour and no icon", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "components/shared/stat-cards.tsx"),
      "utf8",
    );
    expect(colouredBigNumbers(src)).toBe(0);
    expect(src).not.toContain("lucide-react");
  });

  it("has no file past its recorded count, and no new file", () => {
    expect(ratchet(offences(), KNOWN).over).toEqual([]);
  });

  describe("the detector", () => {
    it("flags a big number with a severity colour in one class string", () => {
      expect(
        colouredBigNumbers(
          `<span className="text-2xl font-semibold text-[hsl(var(--severity-high))]">`,
        ),
      ).toBe(1);
    });

    it("flags the pair when the size and the colour sit in different cn() arguments", () => {
      expect(
        colouredBigNumbers(
          `cn("text-2xl font-semibold", zero ? "text-muted-foreground" : "text-destructive")`,
        ),
      ).toBe(1);
    });

    it("flags raw palette colours and arbitrary sizes, behind variant prefixes", () => {
      expect(colouredBigNumbers(`"sm:text-[28px] text-green-500"`)).toBe(1);
      expect(colouredBigNumbers(`"md:text-3xl dark:text-amber-400"`)).toBe(1);
    });

    it("does not flag a big number in the foreground colour", () => {
      expect(
        colouredBigNumbers(`"text-lg font-semibold text-foreground"`),
      ).toBe(0);
    });

    it("does not flag a small coloured label or a coloured background", () => {
      expect(colouredBigNumbers(`"text-sm text-destructive"`)).toBe(0);
      expect(
        colouredBigNumbers(`"text-xl bg-[hsl(var(--severity-high))]"`),
      ).toBe(0);
    });

    it("ignores prose in comments", () => {
      expect(
        colouredBigNumbers(`// "text-2xl text-destructive" was the old look`),
      ).toBe(0);
    });

    it("flags textTone and iconTone passed to a strip, not the word in prose", () => {
      expect(
        toneProps(`items={[{ value: 1, label: "a", textTone: "x" }]}`),
      ).toBe(1);
      expect(toneProps(`<Item iconTone="destructive" />`)).toBe(1);
      expect(toneProps(`// textTone is ignored now`)).toBe(0);
    });
  });
});
