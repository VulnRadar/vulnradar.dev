import type { Vulnerability } from "@/lib/scanner/types";
import { getSafetyRating } from "@/lib/scanner/safety-rating";
import { SEVERITY_TONE } from "@/components/scanner/severity-badge";
import { SAFETY_RATING_LABEL } from "@/components/public-scans/public-scans-types";

export interface ScanEntry {
  id: number;
  url: string;
  share_token: string | null;
  /** Stable, auto-updating badge token for this URL (app/api/v3/badge/site/route.ts). */
  site_badge_token: string | null;
  /** 'user' (default): only this account's own scans update the badge. 'global': anyone's latest scan of the URL does. */
  site_badge_scope: "user" | "global" | null;
  findings: Vulnerability[];
  findings_count: number;
  scanned_at: string;
  summary?: {
    critical?: number;
    high?: number;
    medium?: number;
    low?: number;
    info?: number;
    total?: number;
  };
}

/**
 * The badge page rates a whole scan safe/caution/unsafe rather than one
 * finding, and it used to paint that with its own red-500/amber-500/
 * emerald-500 scale. That was a second severity scale beside the single source
 * of truth in components/scanner/severity-badge.tsx, so /badge could rate a
 * scan on colours that drift from the real ones, and raw palette colours do
 * not follow the theme at all. unsafe and caution map onto the real scale;
 * "safe" has no severity equivalent, so it uses --success, the token the rest
 * of the product already uses for a clean result.
 *
 * `label` used to be its own literal here ("Unsafe"/"Caution"/"Safe"), which
 * had drifted from the "Clean"/"Caution"/"Exploitable" wording /assets and
 * /public-scans use for the exact same safetyRating -- SAFETY_RATING_LABEL is
 * the one place that word is decided now.
 */
const RATING_TONE = {
  unsafe: {
    text: SEVERITY_TONE.critical.text,
    surface: SEVERITY_TONE.critical.surface,
    label: SAFETY_RATING_LABEL.unsafe,
    solid: SEVERITY_TONE.critical.solid,
  },
  caution: {
    text: SEVERITY_TONE.medium.text,
    surface: SEVERITY_TONE.medium.surface,
    label: SAFETY_RATING_LABEL.caution,
    solid: SEVERITY_TONE.medium.solid,
  },
  safe: {
    text: "text-[hsl(var(--success))]",
    surface: "bg-[hsl(var(--success))]/10",
    label: SAFETY_RATING_LABEL.safe,
    solid: "bg-[hsl(var(--success))]",
  },
} as const;

function ratingTone(scan: ScanEntry) {
  return RATING_TONE[getSafetyRating(scan.findings || [])];
}

export function getSeverityColor(scan: ScanEntry) {
  return ratingTone(scan).text;
}

export function getSeverityBg(scan: ScanEntry) {
  return ratingTone(scan).surface;
}

export function getSeverityLabel(scan: ScanEntry) {
  return ratingTone(scan).label;
}

/**
 * The dot for the rating, from the same RATING_TONE row as the colour and the
 * label. The scan list used to draw a glyph per rating, a shield among them,
 * picked separately from the word beside it (ledger 6k18: no shield as a
 * decorative icon). A dot in the rating's own colour says the same thing and
 * cannot contradict the label.
 */
export function getSeverityDot(scan: ScanEntry) {
  return ratingTone(scan).solid;
}

// Canonical relative-time formatter (see lib/ui/relative-time.ts).
export { formatRelativeTime as getRelativeTime } from "@/lib/ui/relative-time";

export function getHostname(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

// One splitter for the whole app, next to the component that renders its
// output: components/shared/url-display.tsx.
export { parseUrl, type ParsedUrl } from "@/components/shared/url-display";
