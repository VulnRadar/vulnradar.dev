/**
 * What a saved badge shows and how it looks, stored with the badge
 * (host_badges.options) and never read from the embed URL: an embed cannot be
 * changed by editing its link. Pure and client-safe, so the /badge builder
 * renders its controls from these lists instead of typing the values again.
 *
 * A badge with no saved options (every badge issued before options existed,
 * and every per-scan share link) renders the legacy bytes instead
 * (renderLegacyBadge in lib/badge/svg.ts).
 */

/**
 * The version of the grade rules (lib/scanner/grade-rules.ts), here because the
 * badge prints it and the builder's bundle must not carry every rule.
 */
export const GRADE_RULES_VERSION = "1.0";

/** How old the scan behind a Baseline badge may be before its grade comes off. */
export const BASELINE_BADGE_MAX_AGE_DAYS = 30;

export const BADGE_LABELS = ["secured", "brand", "host", "baseline"] as const;
/** Also the order the parts are always drawn in, whatever order was sent. */
export const BADGE_PARTS = [
  "status",
  "grade",
  "date",
  "risk",
  "checks",
] as const;
export const BADGE_DATE_FORMATS = ["short", "iso"] as const;
export const BADGE_STYLES = ["classic", "flat", "minimal", "compact"] as const;
export const BADGE_SIZES = ["default", "large"] as const;
export const BADGE_THEMES = ["dark", "light", "auto"] as const;

/**
 * The longest an embed may hold a badge (decision B7), whatever the setting
 * says, so an edit in the builder reaches every README within five minutes.
 * The image route's ETag lets a cache revalidate for a 304 instead.
 */
export const BADGE_MAX_AGE_CAP_SECONDS = 300;

export type BadgeLabel = (typeof BADGE_LABELS)[number];
export type BadgePart = (typeof BADGE_PARTS)[number];
export type BadgeDateFormat = (typeof BADGE_DATE_FORMATS)[number];
export type BadgeStyle = (typeof BADGE_STYLES)[number];
export type BadgeSize = (typeof BADGE_SIZES)[number];
export type BadgeTheme = (typeof BADGE_THEMES)[number];

export interface BadgeOptions {
  v: 1;
  label: BadgeLabel;
  parts: readonly BadgePart[];
  date: BadgeDateFormat;
  style: BadgeStyle;
  size: BadgeSize;
  theme: BadgeTheme;
}

const KEYS = [
  "v",
  "label",
  "parts",
  "date",
  "style",
  "size",
  "theme",
] as const satisfies readonly (keyof BadgeOptions)[];

export type ParsedBadgeOptions =
  { ok: true; options: BadgeOptions } | { ok: false; error: string };

function oneOf<T extends string>(
  list: readonly T[],
  value: unknown,
): value is T {
  return (
    typeof value === "string" && (list as readonly string[]).includes(value)
  );
}

/**
 * The only way an option set gets in: every key present, nothing else, each
 * value from its list. The result has a fixed key order and parts in
 * BADGE_PARTS order, so equal choices always serialise to the same JSON.
 */
export function parseBadgeOptions(input: unknown): ParsedBadgeOptions {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "Options must be an object" };
  }
  const o = input as Record<string, unknown>;
  const unknown = Object.keys(o).find(
    (k) => !(KEYS as readonly string[]).includes(k),
  );
  if (unknown !== undefined) {
    return { ok: false, error: `Unknown option "${unknown.slice(0, 32)}"` };
  }
  const missing = KEYS.find((k) => !(k in o));
  if (missing !== undefined) {
    return { ok: false, error: `Missing option "${missing}"` };
  }
  if (o.v !== 1) return { ok: false, error: "Unsupported options version" };
  if (!oneOf(BADGE_LABELS, o.label)) return invalid("label");
  if (!oneOf(BADGE_DATE_FORMATS, o.date)) return invalid("date");
  if (!oneOf(BADGE_STYLES, o.style)) return invalid("style");
  if (!oneOf(BADGE_SIZES, o.size)) return invalid("size");
  if (!oneOf(BADGE_THEMES, o.theme)) return invalid("theme");

  const parts = o.parts;
  if (
    !Array.isArray(parts) ||
    parts.length === 0 ||
    parts.length > BADGE_PARTS.length ||
    !parts.every((p) => oneOf(BADGE_PARTS, p)) ||
    new Set(parts).size !== parts.length
  ) {
    return {
      ok: false,
      error: "Parts must be one to five different values from the list",
    };
  }
  // The Baseline badge says one thing: this grade, by these rules, on this day.
  if (o.label === "baseline" && !isBaselineParts(parts)) {
    return {
      ok: false,
      error: "The baseline label shows the grade and the date, and only those",
    };
  }
  // The compact style is the small one; a large compact badge is a contradiction.
  if (o.style === "compact" && o.size === "large") {
    return { ok: false, error: "The compact style has no large size" };
  }

  return {
    ok: true,
    options: {
      v: 1,
      label: o.label,
      parts: BADGE_PARTS.filter((p) => parts.includes(p)),
      date: o.date,
      style: o.style,
      size: o.size,
      theme: o.theme,
    },
  };
}

export const BASELINE_PARTS = ["grade", "date"] as const;

function isBaselineParts(parts: readonly unknown[]): boolean {
  return (
    parts.length === BASELINE_PARTS.length &&
    BASELINE_PARTS.every((part) => parts.includes(part))
  );
}

function invalid(key: string): ParsedBadgeOptions {
  return { ok: false, error: `Invalid value for "${key}"` };
}

const BASE = {
  v: 1,
  label: "secured",
  date: "short",
  style: "classic",
  size: "default",
  theme: "dark",
} as const;

/** "grade-date" is the badge since 3.8.0; "status" is the look before it;
 * "baseline" is the grade rules' own badge. */
export const BADGE_PRESETS = {
  "grade-date": { ...BASE, parts: ["grade", "date"] },
  status: { ...BASE, parts: ["status"] },
  baseline: { ...BASE, label: "baseline", parts: BASELINE_PARTS },
} as const satisfies Record<string, BadgeOptions>;

export type BadgePresetName = keyof typeof BADGE_PRESETS;

/** The option set a new badge starts on (decision B1). */
export const DEFAULT_BADGE_PRESET: BadgePresetName = "grade-date";

function sameOptions(a: BadgeOptions, b: BadgeOptions): boolean {
  return KEYS.every((k) =>
    k === "parts"
      ? a.parts.length === b.parts.length &&
        a.parts.every((p, i) => p === b.parts[i])
      : a[k] === b[k],
  );
}

/** The preset an option set equals, or "custom". */
export function presetOf(options: BadgeOptions): BadgePresetName | "custom" {
  for (const name of Object.keys(BADGE_PRESETS) as BadgePresetName[]) {
    if (sameOptions(options, BADGE_PRESETS[name])) return name;
  }
  return "custom";
}
