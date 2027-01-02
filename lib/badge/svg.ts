/**
 * The one badge renderer: the public image route (app/api/badge/[token])
 * and the /badge builder's live preview both draw with it, so the preview is
 * the embed. Pure and client-safe.
 *
 * Text widths are a fixed per-character approximation of 11px Verdana (6.5
 * regular, 6.2 bold), scaled by the font size, the same estimate the badge has
 * always used: an <img> SVG cannot measure its own text, and a font import
 * would be an external reference.
 */
import { BRAND } from "@/lib/config/brand";
import { APP_NAME } from "@/lib/config/client-constants";
import { pluralize } from "@/lib/ui/plural";
import {
  GRADE_RULES_VERSION,
  type BadgeOptions,
  type BadgePart,
  type BadgeStyle,
} from "./options";

export type BadgeStatus = "safe" | "caution" | "unsafe";
export type BadgeState = BadgeStatus | "neutral";

/** What a Baseline badge prints instead of a grade it cannot stand behind. */
export const BASELINE_REFUSALS = {
  unverified: "Domain not verified",
  outdated: "Out of date",
  ungraded: "Not graded",
} as const;

export type BaselineBadge =
  { grade: string } | { refused: keyof typeof BASELINE_REFUSALS };

/** What a badge can show. Any field is null when the scan has no value. */
export interface BadgeData {
  status: BadgeStatus | null;
  grade: string | null;
  /** ISO timestamp. */
  scannedAt: string | null;
  dangerScore: number | null;
  checksRun: number | null;
  /** ASCII hostname (an IDN arrives as punycode from new URL().hostname). */
  host: string | null;
  /** For the baseline label only. Absent reads as not graded. */
  baseline?: BaselineBadge;
}

/**
 * Status fills for every saved style, each 4.5:1 or better under white text,
 * at the lightest point of the classic sheen included (tests/lib/badge/
 * contrast.test.ts). The legacy badge keeps its own lighter fills.
 */
export const BADGE_STATE_FILLS: Record<BadgeState, string> = {
  safe: BRAND.onLight.success,
  caution: BRAND.onLight.severity.medium,
  unsafe: BRAND.onLight.severity.critical,
  // #6b7280, the legacy grey, drops to 3.96:1 under the sheen.
  neutral: "#4b5563",
};

/** The label segment per theme. `auto` draws light, and dark under the media query. */
export const BADGE_LABEL_COLORS = {
  dark: { bg: "#1a1a2e", text: "#fff" },
  light: { bg: "#e5e7eb", text: "#111827" },
} as const;

export const BADGE_VALUE_TEXT = "#fff";

/** The white overlay at the top of the sheen, its lightest point. */
export const BADGE_SHEEN_TOP_OPACITY = 0.1;

export function badgeHasSheen(style: BadgeStyle): boolean {
  return style === "classic" || style === "compact";
}

const FONT_FAMILY = "Verdana,Geneva,DejaVu Sans,sans-serif";
const LABEL_CHAR = 6.5;
const VALUE_CHAR = 6.2;
const HOST_MAX = 40;

const STATUS_WORDS: Record<BadgeStatus, string> = {
  safe: "Safe",
  caution: "Caution",
  unsafe: "Unsafe",
};

const SHEEN = `<linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity="${BADGE_SHEEN_TOP_OPACITY}"/>
    <stop offset="1" stop-opacity=".15"/>
  </linearGradient>`;

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The badge exactly as it rendered before options existed. Every badge with
 * no saved options draws this, so nobody's README changes; the bytes are
 * pinned by tests/lib/badge/legacy-golden. Its fills (1.98 to 3.76:1 under
 * white) are the documented exception to the contrast rule (decision B2).
 */
export function renderLegacyBadge(
  status: string,
  rightText: string,
  color: string,
): string {
  const leftText = `Secured by ${APP_NAME}`;
  const leftWidth = leftText.length * 6.5 + 20;
  const rightWidth = rightText.length * 6.2 + 20;
  const totalWidth = leftWidth + rightWidth;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="24" role="img" aria-label="${escapeXml(leftText)}: ${escapeXml(rightText)}">
  <title>${escapeXml(leftText)}: ${escapeXml(rightText)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".15"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="24" rx="6" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${leftWidth}" height="24" fill="#1a1a2e"/>
    <rect x="${leftWidth}" width="${rightWidth}" height="24" fill="${color}"/>
    <rect width="${totalWidth}" height="24" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">
    <text x="${leftWidth / 2}" y="16" fill="#fff">${escapeXml(leftText)}</text>
    <text x="${leftWidth + rightWidth / 2}" y="16" fill="#fff" font-weight="bold">${escapeXml(rightText)}</text>
  </g>
</svg>`;
}

/** The grey every legacy refusal is drawn in: invalid, busy and expired. */
const LEGACY_GREY = "#6b7280";

/** What a badge with no live scan draws. */
export function renderExpiredBadge(): string {
  return renderLegacyBadge("expired", "Link Expired", LEGACY_GREY);
}

/**
 * The legacy badge for a resolved scan: the grade and the date on the status
 * colour, formatted exactly as before (decision B2), so no embedded badge
 * changes. The builder previews "Use the original badge" with this too.
 */
export function renderLegacyBadgeFor(data: {
  status: BadgeStatus;
  grade: string | null;
  scannedAt: string | null;
}): string {
  const color = {
    safe: BRAND.success,
    caution: BRAND.severity.medium,
    unsafe: BRAND.severity.critical,
  }[data.status];
  const scanDate = new Date(data.scannedAt ?? NaN).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return renderLegacyBadge(
    data.status,
    data.grade ? `${data.grade} - ${scanDate}` : scanDate,
    color,
  );
}

const r1 = (n: number) => Math.round(n * 10) / 10;

interface Metrics {
  height: number;
  font: number;
  /** Padding on each side of a text. */
  pad: number;
  rx: number;
  /** Font size over 11px, the size the per-character factors are measured at. */
  scale: number;
}

function metrics(style: BadgeStyle, large: boolean): Metrics {
  if (style === "compact") {
    return { height: 20, font: 10, pad: 7, rx: 4, scale: 10 / 11 };
  }
  const scale = large ? 14.5 / 11 : 1;
  return {
    height: large ? 32 : 24,
    font: large ? 14.5 : 11,
    pad: r1(10 * scale),
    rx: r1((style === "classic" ? 6 : 3) * scale),
    scale,
  };
}

/** The image height an option set draws at; null options are the legacy 24. */
export function badgeHeight(options: BadgeOptions | null): number {
  if (!options) return 24;
  return metrics(options.style, options.size === "large").height;
}

export function badgeLabelText(
  label: BadgeOptions["label"],
  host: string | null,
): string {
  if (label === "brand") return APP_NAME;
  if (label === "baseline")
    return `${APP_NAME} Baseline ${GRADE_RULES_VERSION}`;
  if (label === "host" && host) {
    return host.length > HOST_MAX ? `${host.slice(0, HOST_MAX - 3)}...` : host;
  }
  return `Secured by ${APP_NAME}`;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function formatDate(
  scannedAt: string | null,
  format: BadgeOptions["date"],
): string | null {
  if (!scannedAt) return null;
  const date = new Date(scannedAt);
  if (Number.isNaN(date.getTime())) return null;
  if (format === "iso") return date.toISOString().slice(0, 10);
  // formatDate's "Nov 29, 2026", but in UTC rather than the clock's zone, so
  // the builder's preview in a browser and the image the server draws agree.
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

const finite = (n: number | null): n is number =>
  typeof n === "number" && Number.isFinite(n);

/** One part's text, or null when the scan has no value for it. */
export function badgePartText(
  part: BadgePart,
  options: BadgeOptions,
  data: BadgeData,
): string | null {
  switch (part) {
    case "status":
      return data.status ? STATUS_WORDS[data.status] : null;
    case "grade":
      return data.grade || null;
    case "date":
      return formatDate(data.scannedAt, options.date);
    case "risk":
      return finite(data.dangerScore)
        ? `Risk ${r1(data.dangerScore)}/10`
        : null;
    case "checks":
      return finite(data.checksRun) && data.checksRun >= 0
        ? pluralize(data.checksRun, "check")
        : null;
  }
}

/** The data a badge draws from: the baseline label has its own grade and colour. */
function baselineData(data: BadgeData): BadgeData {
  const b = data.baseline;
  if (!b || "refused" in b) return { ...data, grade: null, status: null };
  const status =
    b.grade === "D" || b.grade === "F"
      ? "unsafe"
      : b.grade === "C"
        ? "caution"
        : "safe";
  return { ...data, grade: b.grade, status };
}

/** The value text: the chosen parts that have a value, in BADGE_PARTS order. */
export function badgeValueText(options: BadgeOptions, data: BadgeData): string {
  if (options.label === "baseline") {
    const b = data.baseline;
    if (!b || "refused" in b)
      return BASELINE_REFUSALS[b ? b.refused : "ungraded"];
    data = baselineData(data);
  }
  const texts = options.parts
    .map((part) => badgePartText(part, options, data))
    .filter((t): t is string => t !== null);
  if (texts.length > 0) return texts.join(" - ");
  return data.status ? STATUS_WORDS[data.status] : "Unknown";
}

/**
 * A badge drawn from a saved option set. English on purpose (decision B6): an
 * image embedded in someone else's README has no viewer locale.
 */
export function renderBadgeSvg(options: BadgeOptions, data: BadgeData): string {
  const m = metrics(options.style, options.size === "large");
  const label = badgeLabelText(options.label, data.host);
  const value = badgeValueText(options, data);
  const { status } = options.label === "baseline" ? baselineData(data) : data;
  const fill = BADGE_STATE_FILLS[status ?? "neutral"];
  const labelW = label.length * LABEL_CHAR * m.scale;
  const valueW = value.length * VALUE_CHAR * m.scale;
  const y = r1(m.height / 2 + (m.font * 4) / 11);
  const name = `${escapeXml(label)}: ${escapeXml(value)}`;
  const text = `font-family="${FONT_FAMILY}" text-rendering="geometricPrecision" font-size="${m.font}"`;

  if (options.style === "minimal") {
    // One segment in the status colour, so the theme has nothing to recolour.
    const gap = r1(6 * m.scale);
    const divX = r1(m.pad + labelW + gap);
    const valueX = r1(divX + 1 + gap);
    const width = r1(valueX + valueW + m.pad);
    const divH = r1(m.height / 2);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${m.height}" role="img" aria-label="${name}">
  <title>${name}</title>
  <rect width="${width}" height="${m.height}" rx="${m.rx}" fill="${fill}"/>
  <rect x="${divX}" y="${r1((m.height - divH) / 2)}" width="1" height="${divH}" fill="#fff" fill-opacity=".45"/>
  <g ${text}>
    <text x="${m.pad}" y="${y}" fill="${BADGE_VALUE_TEXT}">${escapeXml(label)}</text>
    <text x="${valueX}" y="${y}" fill="${BADGE_VALUE_TEXT}" font-weight="bold">${escapeXml(value)}</text>
  </g>
</svg>`;
  }

  const leftW = r1(labelW + 2 * m.pad);
  const rightW = r1(valueW + 2 * m.pad);
  const width = r1(leftW + rightW);
  const auto = options.theme === "auto";
  const left = BADGE_LABEL_COLORS[options.theme === "dark" ? "dark" : "light"];
  const sheen = badgeHasSheen(options.style);
  // auto draws the light label and swaps it under the media query; a CSS rule
  // outranks the presentation attribute it overrides.
  const style = auto
    ? `\n  <style>@media (prefers-color-scheme: dark){.vl{fill:${BADGE_LABEL_COLORS.dark.bg}}.vt{fill:${BADGE_LABEL_COLORS.dark.text}}}</style>`
    : "";
  const lc = (cls: string) => (auto ? ` class="${cls}"` : "");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${m.height}" role="img" aria-label="${name}">
  <title>${name}</title>${style}${sheen ? `\n  ${SHEEN}` : ""}
  <clipPath id="r">
    <rect width="${width}" height="${m.height}" rx="${m.rx}" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${leftW}" height="${m.height}" fill="${left.bg}"${lc("vl")}/>
    <rect x="${leftW}" width="${rightW}" height="${m.height}" fill="${fill}"/>${sheen ? `\n    <rect width="${width}" height="${m.height}" fill="url(#s)"/>` : ""}
  </g>
  <g text-anchor="middle" ${text}>
    <text x="${r1(leftW / 2)}" y="${y}" fill="${left.text}"${lc("vt")}>${escapeXml(label)}</text>
    <text x="${r1(leftW + rightW / 2)}" y="${y}" fill="${BADGE_VALUE_TEXT}" font-weight="bold">${escapeXml(value)}</text>
  </g>
</svg>`;
}
