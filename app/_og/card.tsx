import type { ReactNode } from "react";
import { APP_NAME, APP_URL, TOTAL_CHECKS_LABEL } from "@/lib/config/constants";
import type { SiteGrade } from "@/lib/scanner/site-grade";

/**
 * The layouts every dynamic social card in the app renders, so a check page, a
 * host report, a shared report and the "link unavailable" card read as one
 * family. Dark only: a card is an image on somebody else's page and has no
 * theme to follow.
 *
 * Underscore-prefixed, so Next treats app/_og as a private folder and never
 * routes it.
 *
 * next/og renders with satori, which supports a subset of CSS: flexbox only,
 * every element with more than one child needs an explicit display, a number
 * is not a valid child of a div that has siblings (pass String(n)), and there
 * is no cascade to inherit from. Hence the explicit styles on every node. No
 * font is loaded on purpose: the product ships in the system stack (nothing
 * consumes a webfont anywhere in the app), so satori's default is consistent
 * with the product rather than a deviation. The monospace family therefore
 * falls back to the same face; it is named so a font added later lands here.
 */
export const OG_SIZE = { width: 1200, height: 630 };
export const OG_CONTENT_TYPE = "image/png";

/**
 * Bump when the templates below change how a card looks. The check card URLs
 * hash this with the text they draw (./check-card.ts), and cached copies of a
 * card live for a year, so a redesign nobody bumped this for never reaches them.
 */
export const OG_CARD_VERSION = "4";

// The app's dark theme tokens from app/globals.css, as hex because satori has
// no hsl(var(--x)). Same values the result page draws with, so a card and the
// page it links to read as one product.
const INK = {
  bg: "#0c0e12", // --background
  panel: "#13151b", // --card
  stroke: "#23262f", // --border
  track: "#25272d", // --muted, the empty part of a bar
  text: "#f0f2f5", // --foreground
  muted: "#9fa3ad", // --muted-foreground
  zero: "#6b7384", // a count of zero, dimmer than --muted-foreground
  accent: "#60a5fa", // --primary
  good: "#22c35d", // --success
  bad: "#f87272", // --destructive
};

const SEVERITY_INK = {
  critical: "#f7a1a1", // --severity-critical
  high: "#f97415", // --severity-high
  medium: "#e7b008", // --severity-medium
  low: "#429cf5", // --severity-low
  info: "#8a96a8", // --severity-info
} as const;

export type OgSeverityKey = keyof typeof SEVERITY_INK;

const SANS = "system-ui, sans-serif";
const MONO = "ui-monospace, monospace";

// One type scale for every card, so a check, a host, a shared report and the
// site card are set the same way: headline, a step down for a long one, body,
// label.
const TYPE = { headline: 72, long: 56, longest: 44, body: 32, label: 26 };

// Past this the headline is cut, not shrunk further: a DNS name tops out at
// 253 characters and nothing a person scans is near it.
const MAX_HOST_CHARS = 64;
const MAX_TITLE_CHARS = 100;

/** The host a card prints under the wordmark and in its footer. */
export const OG_APP_HOST = (() => {
  try {
    return new URL(APP_URL).host;
  } catch {
    return APP_URL;
  }
})();

function cut(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const head = clean.slice(0, max - 3);
  // Back up to a word boundary unless that would throw away most of the line.
  const space = head.lastIndexOf(" ");
  return `${(space > max * 0.6 ? head.slice(0, space) : head).trimEnd()}...`;
}

export interface OgSeverityCount {
  key: OgSeverityKey;
  label: string;
  count: number;
  color: string;
}

/** The five severities in the order a report lists them. */
export function severityRow(counts: {
  critical?: number;
  high?: number;
  medium?: number;
  low?: number;
  info?: number;
}): OgSeverityCount[] {
  const row: [OgSeverityKey, string][] = [
    ["critical", "Critical"],
    ["high", "High"],
    ["medium", "Medium"],
    ["low", "Low"],
    ["info", "Info"],
  ];
  return row.map(([key, label]) => ({
    key,
    label,
    count: counts[key] ?? 0,
    color: SEVERITY_INK[key],
  }));
}

/** Grade colours as the result page tiers them: A green, B brand, C amber, D and F red. */
function gradeInk(grade: string): string {
  if (grade === "A+" || grade === "A") return INK.good;
  if (grade === "B") return INK.accent;
  if (grade === "C") return SEVERITY_INK.medium;
  return INK.bad;
}

/** The risk score's tier, as the result page colours it. */
function riskInk(score: number): string {
  if (score >= 8) return SEVERITY_INK.critical;
  if (score >= 5) return SEVERITY_INK.medium;
  return INK.good;
}

function Logo({ size }: { size: number }) {
  // The favicon mark, inline: satori has no way to fetch public/favicon.svg.
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle cx="12" cy="12" r="11" fill="#0f172a" />
      <path
        d="M12 2a10 10 0 1 1-7.07 17.07l1.41-1.41A8 8 0 1 0 12 4V2z"
        fill="#3b82f6"
        opacity="0.2"
      />
      <path
        d="M12 6a6 6 0 1 1-4.24 10.24l1.41-1.41A4 4 0 1 0 12 8V6z"
        fill="#3b82f6"
        opacity="0.4"
      />
      <g
        fill="none"
        stroke="#60a5fa"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M19.07 4.93A10 10 0 0 0 6.99 3.34" />
        <path d="M2.29 9.62A10 10 0 1 0 21.31 8.35" />
        <path d="M16.24 7.76A6 6 0 1 0 8.23 16.67" />
        <path d="M17.99 11.66A6 6 0 0 1 15.77 16.67" />
        <path d="m13.41 10.59 5.66-5.66" stroke="#ffffff" strokeWidth="2.5" />
        <circle cx="12" cy="12" r="2" fill="#60a5fa" stroke="none" />
        <circle cx="4" cy="6" r="1" fill="#fbbf24" stroke="none" />
        <circle cx="12" cy="18" r="1" fill="#fbbf24" stroke="none" />
      </g>
    </svg>
  );
}

/** Wordmark top left, a muted context label top right, content in between. */
function Frame({ where, children }: { where: string; children: ReactNode }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "52px 72px 56px",
        backgroundColor: INK.bg,
        color: INK.text,
        fontFamily: SANS,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center" }}>
          <Logo size={44} />
          <div
            style={{
              display: "flex",
              marginLeft: 14,
              fontSize: 34,
              fontWeight: 600,
              letterSpacing: -0.5,
            }}
          >
            {APP_NAME}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            fontSize: TYPE.label,
            color: INK.muted,
          }}
        >
          {where}
        </div>
      </div>
      {children}
    </div>
  );
}

/** The result page's grade tile: a tinted square, the letter in the verdict's colour. */
function GradeTile({ grade, size }: { grade: SiteGrade; size: number }) {
  const ink = gradeInk(grade);
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        // flexShrink 0: a long hostname beside the tile squashed it to a sliver
        // in the first mockup, the "B" the owner flagged.
        flexShrink: 0,
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.16),
        backgroundColor: `${ink}1a`,
        color: ink,
        fontSize: Math.round(size * (grade.length > 1 ? 0.46 : 0.54)),
        fontWeight: 700,
        lineHeight: 1,
      }}
    >
      {grade}
    </div>
  );
}

/** A panel as the app draws one: card surface, hairline border, rounded-xl. */
const PANEL = {
  display: "flex",
  flexDirection: "column",
  borderRadius: 16,
  border: `2px solid ${INK.stroke}`,
  backgroundColor: INK.panel,
} as const;

/**
 * The same strip the result page draws: a thin bar proportional to the
 * non-info severities (green when there are none), then a dot, a count and a
 * label per severity, with a zero count muted and its dot hollow.
 */
function SeverityStrip({
  counts,
  compact = false,
}: {
  counts: OgSeverityCount[];
  compact?: boolean;
}) {
  const weighted = counts.filter((c) => c.key !== "info" && c.count > 0);
  const dot = compact ? 14 : 16;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
      }}
    >
      <div
        style={{
          display: "flex",
          height: compact ? 10 : 14,
          borderRadius: 7,
          overflow: "hidden",
          backgroundColor: INK.track,
          marginBottom: compact ? 20 : 22,
        }}
      >
        {weighted.length === 0 ? (
          <div
            style={{ display: "flex", flexGrow: 1, backgroundColor: INK.good }}
          />
        ) : (
          weighted.map((c, i) => (
            <div
              key={c.key}
              style={{
                display: "flex",
                flexGrow: c.count,
                flexBasis: 0,
                marginLeft: i === 0 ? 0 : 4,
                backgroundColor: c.color,
              }}
            />
          ))
        )}
      </div>
      <div
        style={{
          display: "flex",
          flexWrap: compact ? "wrap" : "nowrap",
          justifyContent: compact ? "flex-start" : "space-between",
        }}
      >
        {counts.map((c) => {
          const zero = c.count === 0;
          return (
            <div
              key={c.key}
              style={{
                display: "flex",
                alignItems: "center",
                marginRight: compact ? 20 : 0,
                marginBottom: compact ? 8 : 0,
              }}
            >
              <div
                style={{
                  display: "flex",
                  width: dot,
                  height: dot,
                  borderRadius: dot / 2,
                  marginRight: 10,
                  ...(zero
                    ? { border: `3px solid ${INK.zero}` }
                    : { backgroundColor: c.color }),
                }}
              />
              <div
                style={{
                  display: "flex",
                  fontSize: compact ? 28 : 40,
                  fontWeight: 700,
                  letterSpacing: -1,
                  marginRight: 8,
                  color: zero ? INK.zero : INK.text,
                }}
              >
                {/* A string, not the number. Satori rejects a number child
                    here as "more than one child node" on a div without
                    display: flex, and throws after the response has started,
                    so every host or shared report card failed with "failed to
                    pipe response" (a 502 through Cloudflare), whatever the
                    counts were. tests/app/_og/card-render.test.tsx renders
                    both cards for real. */}
                {String(c.count)}
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: compact ? 22 : TYPE.label + 2,
                  color: zero ? INK.zero : INK.muted,
                }}
              >
                {c.label}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Size steps for a hostname: shorter names get the room, long ones wrap. */
function hostFontSize(host: string): number {
  if (host.length <= 16) return TYPE.headline;
  if (host.length <= 24) return 60;
  if (host.length <= 34) return 46;
  return 36;
}

function titleFontSize(title: string): number {
  if (title.length <= 36) return TYPE.headline;
  if (title.length <= 60) return TYPE.long;
  return TYPE.longest;
}

/**
 * Host report and shared report: the grade tile and hostname side by side, a
 * line of detail under the name, and the severity strip in a panel along the
 * bottom. A scan that carries no grade gets no tile rather than an invented one.
 */
export function OgReportCard({
  where,
  headline,
  grade,
  subline,
  severities,
}: {
  where: string;
  headline: string;
  grade?: SiteGrade | null;
  /** "Risk score 3 of 10, last scanned Dec 5, 2026": bold up to the first comma. */
  subline: string;
  /** Left out on a report that shows only part of its findings. */
  severities?: OgSeverityCount[];
}) {
  const name = cut(headline, MAX_HOST_CHARS);
  const comma = subline.indexOf(", ");
  const lead = comma === -1 ? subline : subline.slice(0, comma);
  const rest = comma === -1 ? "" : subline.slice(comma);
  return (
    <Frame where={where}>
      <div style={{ display: "flex", alignItems: "center" }}>
        {grade ? (
          <div style={{ display: "flex", marginRight: 44 }}>
            <GradeTile grade={grade} size={176} />
          </div>
        ) : null}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flexGrow: 1,
            flexBasis: 0,
            minWidth: 0,
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: hostFontSize(name),
              fontWeight: 600,
              fontFamily: MONO,
              lineHeight: 1.05,
              letterSpacing: -3,
              wordBreak: "break-word",
            }}
          >
            {name}
          </div>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              fontSize: TYPE.body,
              lineHeight: 1.35,
              marginTop: 22,
              color: INK.muted,
            }}
          >
            <span style={{ color: INK.text, fontWeight: 600 }}>{lead}</span>
            {rest ? <span>{rest}</span> : null}
          </div>
        </div>
      </div>
      {severities ? (
        <div style={{ ...PANEL, padding: "30px 36px" }}>
          <SeverityStrip counts={severities} />
        </div>
      ) : null}
    </Frame>
  );
}

function Tag({
  label,
  dot,
  plain,
}: {
  label: string;
  dot?: string;
  plain?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        border: `2px solid ${INK.stroke}`,
        backgroundColor: INK.panel,
        borderRadius: 8,
        padding: "10px 20px",
        marginRight: 16,
        fontSize: TYPE.label + 2,
        fontWeight: plain ? 400 : 600,
        color: plain ? INK.muted : INK.text,
      }}
    >
      {dot ? (
        <div
          style={{
            display: "flex",
            width: 16,
            height: 16,
            borderRadius: 8,
            marginRight: 12,
            backgroundColor: dot,
          }}
        />
      ) : null}
      {label}
    </div>
  );
}

/** A check's reference card: where it sits, what it is, how bad, what is on the page. */
export function OgCheckCard({
  category,
  headline,
  subline,
  severity,
  hasFixSteps,
}: {
  category: string;
  headline: string;
  subline: string;
  severity: string;
  hasFixSteps: boolean;
}) {
  const name = cut(headline, MAX_TITLE_CHARS);
  const sev = severity.toLowerCase();
  const color = SEVERITY_INK[sev as OgSeverityKey] ?? SEVERITY_INK.info;
  return (
    <Frame where={`${OG_APP_HOST}/checks`}>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div
          style={{
            display: "flex",
            fontSize: TYPE.label + 2,
            color: INK.muted,
            marginBottom: 22,
          }}
        >
          <span style={{ color: INK.accent, fontWeight: 600 }}>Checks</span>
          <span style={{ marginLeft: 14 }}>/</span>
          <span style={{ marginLeft: 14 }}>{category}</span>
        </div>
        <div
          style={{
            display: "flex",
            fontSize: titleFontSize(name),
            fontWeight: 700,
            lineHeight: 1.06,
            letterSpacing: -2.4,
          }}
        >
          {name}
        </div>
        {/* Descriptions run to nearly 600 characters; unclamped, the longest
            pushed the tags through the bottom of the card. */}
        <div
          style={{
            display: "flex",
            fontSize: TYPE.body,
            lineHeight: 1.35,
            color: INK.muted,
            marginTop: 22,
          }}
        >
          {cut(subline, name.length > 60 ? 80 : 120)}
        </div>
      </div>
      <div style={{ display: "flex" }}>
        <Tag label={sev.charAt(0).toUpperCase() + sev.slice(1)} dot={color} />
        <Tag label={category} plain />
        {hasFixSteps ? <Tag label="Fix steps included" plain /> : null}
      </div>
    </Frame>
  );
}

function Footer() {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        fontSize: TYPE.label + 2,
        color: INK.muted,
      }}
    >
      <div style={{ display: "flex" }}>
        Scan your own site, no signup for the first scan
      </div>
      <div style={{ display: "flex", color: INK.text, fontWeight: 600 }}>
        {OG_APP_HOST}
      </div>
    </div>
  );
}

/**
 * A card with a sentence and nothing to report: the share link that no longer
 * resolves, a check that does not exist, a host nobody has scanned. Callers
 * pass fixed copy or a validated hostname, never text from a request.
 */
export function OgMessageCard({
  where,
  headline,
  accent,
  subline,
  mono,
}: {
  where: string;
  headline: string;
  accent?: string;
  subline: string;
  /** Set the title as a hostname rather than a sentence. */
  mono?: boolean;
}) {
  return (
    <Frame where={where}>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            fontSize: mono ? hostFontSize(headline) : TYPE.headline,
            fontWeight: mono ? 600 : 700,
            fontFamily: mono ? MONO : SANS,
            lineHeight: 1.06,
            letterSpacing: mono ? -3 : -2.4,
            ...(mono ? { wordBreak: "break-word" as const } : {}),
          }}
        >
          <span style={accent ? { marginRight: 20 } : undefined}>
            {headline}
          </span>
          {accent ? <span style={{ color: INK.accent }}>{accent}</span> : null}
        </div>
        <div
          style={{
            display: "flex",
            fontSize: TYPE.body,
            lineHeight: 1.35,
            color: INK.muted,
            marginTop: 22,
          }}
        >
          {subline}
        </div>
      </div>
      <Footer />
    </Frame>
  );
}

/** One reading of the sample report: a small label over a value in its tier colour. */
function Reading({
  label,
  value,
  ink,
  last,
}: {
  label: string;
  value: string;
  ink: string;
  last?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flexGrow: 1,
        flexBasis: 0,
        paddingLeft: 18,
        paddingRight: 8,
        borderRight: last ? "none" : `2px solid ${INK.stroke}`,
        marginLeft: 0,
      }}
    >
      <div style={{ display: "flex", fontSize: 20, color: INK.muted }}>
        {label}
      </div>
      <div
        style={{
          display: "flex",
          fontSize: 34,
          fontWeight: 700,
          marginTop: 6,
          color: ink,
        }}
      >
        {value}
      </div>
    </div>
  );
}

/**
 * The site default: the pitch on the left, the result summary card on the
 * right, drawn the way the app draws it for a clean scan: grade tile, verdict,
 * severity strip, then the readings. The sample is fixed example data for
 * example.com, not a real scan.
 */
export function OgDefaultCard() {
  const sample = severityRow({ low: 2, info: 5 });
  const total = 7;
  const risk = 2;
  return (
    <Frame where={OG_APP_HOST}>
      <div style={{ display: "flex", alignItems: "center" }}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flexGrow: 1,
            flexBasis: 0,
            marginRight: 52,
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: 60,
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: -2,
            }}
          >
            Scan any website for security issues.
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 28,
              lineHeight: 1.4,
              color: INK.muted,
              marginTop: 24,
            }}
          >
            {`${TOTAL_CHECKS_LABEL} checks run from our servers and come back with the evidence behind each finding and the fix for your stack.`}
          </div>
        </div>
        <div
          style={{
            ...PANEL,
            flexShrink: 0,
            width: 480,
            padding: "30px 30px 26px",
          }}
        >
          <div
            style={{ display: "flex", alignItems: "center", marginBottom: 26 }}
          >
            <GradeTile grade="A" size={76} />
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                marginLeft: 20,
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontSize: 23,
                  fontWeight: 700,
                  color: INK.good,
                }}
              >
                Nothing exploitable found
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: 22,
                  color: INK.muted,
                  marginTop: 4,
                  fontFamily: MONO,
                }}
              >
                example.com
              </div>
            </div>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              marginBottom: 14,
            }}
          >
            <div style={{ display: "flex", fontSize: 32, fontWeight: 700 }}>
              {String(total)}
            </div>
            <div
              style={{
                display: "flex",
                fontSize: 22,
                color: INK.muted,
                marginLeft: 10,
              }}
            >
              findings
            </div>
          </div>
          <SeverityStrip counts={sample} compact />
          <div
            style={{
              display: "flex",
              marginTop: 16,
              paddingTop: 20,
              borderTop: `2px solid ${INK.stroke}`,
            }}
          >
            <Reading
              label="Risk score"
              value={`${risk}/10`}
              ink={riskInk(risk)}
            />
            <Reading label="SSL grade" value="A+" ink={gradeInk("A+")} />
            <Reading
              label="Checks run"
              value={TOTAL_CHECKS_LABEL}
              ink={INK.accent}
              last
            />
          </div>
        </div>
      </div>
      <div
        style={{ display: "flex", fontSize: TYPE.label + 2, color: INK.muted }}
      >
        Free, no card. Open source, GPL-3.0.
      </div>
    </Frame>
  );
}
