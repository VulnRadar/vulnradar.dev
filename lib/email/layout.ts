/**
 * The email design system: the branded shell plus every block a message is
 * built from, as pure functions of their inputs.
 *
 * This exists because there were two of it. lib/email/email.ts owned the real
 * `layout()` (server-only: it reads APP_URL/LOGO_URL/SUPPORT_EMAIL from
 * constants and is reached through nodemailer), and
 * components/admin/shared/email-preview-html.ts owned a hand-kept client-side
 * copy for the admin preview iframes, with a comment asking whoever edited one
 * to remember the other. They drifted on four things: the preview hardcoded
 * `${appUrl}/favicon.svg` instead of the deployment's LOGO_URL, it shipped no
 * `@media (max-width: 600px)` rules so it could not show the mobile rendering,
 * it never rendered the "Manage email preferences" button, and its footer
 * stopped before the support address. An admin composing a broadcast was
 * previewing a message that was not the one recipients received.
 *
 * The body blocks (heading, lead, button, note, detail rows, code block,
 * severity strip) moved here for the same reason: they were private to
 * email.ts, so the admin preview hand-rolled an `<h1>` at a different font
 * weight than every real message used.
 *
 * Nothing in here imports server-only code or reads deployment config, so the
 * admin preview and the mail sender can both call it. Everything that differs
 * between the two callers (which app URL, which logo, whether there is an
 * unsubscribe token) is an argument.
 *
 * WHAT THE SHELL LOOKS LIKE, AND WHY IT CHANGED
 *
 * The first version of this shell put a wordmark on the canvas, floating above
 * a white card with a 3px brand-blue bar across its top, and drew every
 * label/value pair as a bordered table with row rules. Read in an inbox that
 * is a 2010 newsletter: a masthead stripe, dead space, then spreadsheet
 * output. The rebuild:
 *
 *  - The canvas is two steps lighter (lib/config/brand.ts explains the value),
 *    so card-on-canvas reads as a sheet on a page rather than as white on mud.
 *  - The wordmark moved INSIDE the card, top-left, which is where it sits on
 *    every other surface of the product. The message now opens with the
 *    product's own header instead of a detached logo and 60px of nothing.
 *  - The blue top bar is gone. A hairline border is the only card edge, and
 *    the brand shows up where it means something: the button, the links, the
 *    logo.
 *  - Detail rows are a bordered panel with a hairline between rows and a quiet
 *    label column, which is how the same information is drawn in the app.
 *  - Notes are that same panel with a 3px rail in the message's tone, not a
 *    box tinted red or amber from edge to edge.
 *  - Severity counts are a proportional bar with a dot, a number and a word
 *    per severity (never colour alone), and findings are stacked rows with a
 *    rail, not a row of outlined chips and a bulleted list.
 *  - The footer is one sentence and one row of quiet links, not a weak
 *    outlined button over three lines of grey text.
 *
 * WHAT THIS IS WRITTEN AGAINST
 *
 * Email HTML is not web HTML, and the rules below are the reason this file
 * looks like 2004:
 *
 *  - Outlook 2016-2021 on Windows renders with Word, not a browser. No
 *    flexbox, no grid, no `max-width` on a table, no `border-radius` (corners
 *    come out square, which is fine, it just cannot be load-bearing), no
 *    background images. Layout is nested `<table>` with a real `width`
 *    attribute, and the fixed-width column is additionally wrapped in an
 *    `<!--[if mso]>` table so Word has something with an explicit width.
 *  - Word also ignores padding on a `<table>` element, which the old detail
 *    panel relied on, so its rows sat flush against the panel edge in every
 *    Outlook. Padding goes on a `<td>` here, never on a `<table>`.
 *  - The primary button is a VML `<v:roundrect>` under `<!--[if mso]>` with
 *    the anchor hidden from Word, because `border-radius` on an `<a>` is
 *    dropped there and a square, unfilled link is not a call to action.
 *  - Gmail strips `<head>` and `<style>` entirely for messages read through
 *    the Gmail app on a non-Gmail account (the "GANGA" case), so the
 *    stylesheet is only ever progressive enhancement. Every element also
 *    carries the inline style that matters.
 *  - Gmail does not honour `prefers-color-scheme`; it force-inverts instead,
 *    and does so partially. So the default palette is LIGHT (the palette that
 *    survives being left alone on white and reads sanely when inverted), and
 *    dark mode is an override, never the baseline.
 *  - Outlook.com rewrites the document in dark mode and marks it with
 *    `[data-ogsc]` / `[data-ogsb]` rather than answering the media query, so
 *    the dark rules are emitted twice under both selector sets.
 *  - No webfont: Gmail, Outlook and Yahoo all drop `@font-face`. The stacks
 *    below are faces that actually ship on the platforms that matter.
 *  - No JavaScript, no external stylesheet, no CSS custom properties (Word
 *    and several webmail sanitisers drop `var()` and leave the property
 *    unset, which is worse than a literal hex).
 *  - Gmail clips a message past 102KB and hides the rest behind a "view entire
 *    message" link, which would cut the footer off. The largest template
 *    renders around 15KB, so there is room, but that is the ceiling every
 *    addition here is spending against.
 */
import { BRAND } from "@/lib/config/brand";
// The English file rather than a second copy of its sentences: the admin
// preview has no translator and renders in English, and it should say exactly
// what an English recipient reads.
import enEmail from "@/lib/i18n/messages/en/email.json";

/**
 * The wordmark is monospace on every other surface (the app header, the
 * landing nav and the auth layout all render APP_NAME with `font-mono
 * font-semibold tracking-tight`, backed by JetBrains Mono). Email was the one
 * place it was set in bold sans, so the first thing a recipient saw did not
 * look like the product they signed up for.
 *
 * Email clients cannot load a webfont reliably, so this is a stack of faces
 * that actually ship on the platforms that matter, ending in the generic
 * `monospace` keyword. JetBrains Mono is listed first for the handful of
 * desktop clients where the recipient happens to have it installed.
 */
export const MONO_STACK =
  "'JetBrains Mono', ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

/** Body copy. Ends in a generic so Word has something to fall back to. */
export const SANS_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The palette every inline style in this file uses, and therefore what the
 * message looks like before any stylesheet is applied.
 *
 * This was BRAND.onLight, and the messages rendered as a white card on a pale
 * canvas, with dark values available only behind a prefers-color-scheme
 * override. That was a defensible reading of "email is read on white far more
 * often than not", and it is not what this product looks like: VulnRadar is
 * dark everywhere else a user sees it, so its mail arrived looking like it
 * came from somebody else.
 *
 * Dark by default now, with two things carrying the weight that the light
 * default used to:
 *
 *  - color-scheme: dark, in a meta tag and in CSS. This is the signal that
 *    stops a client "helpfully" inverting an already-dark message, which is
 *    the failure mode a dark email actually has. Gmail and Apple Mail both
 *    read it.
 *  - The Outlook.com rules further down still exist, but they now put the
 *    dark values BACK rather than introducing them: that client rewrites the
 *    document and stamps [data-ogsc]/[data-ogsb] rather than answering the
 *    media query, so it is the one place a dark message can be lightened
 *    against its will.
 *
 * The trade-off this accepts, stated plainly because the previous comment
 * measured it: a client that strips background colours but keeps text
 * colours renders near-white text on white. That is rare and mostly ancient,
 * and every surface here carries both a bgcolor attribute and an inline
 * background-color so it takes two independent failures to reach it.
 */
const PALETTE = {
  canvas: BRAND.bg,
  surface: BRAND.surface,
  surfaceRaised: BRAND.surfaceRaised,
  border: BRAND.border,
  borderStrong: BRAND.borderStrong,
  text: BRAND.text,
  textMuted: BRAND.textMuted,
  textFaint: BRAND.textFaint,
  // The button is the app's own primary button: --primary (#60a5fa) under
  // near-black text, 7.6:1, and it is the only fill a button ever has. A
  // salmon "danger" variant used to exist for the critical-findings mail; it
  // was off-brand, and the owner's rule is one button text on every filled
  // button.
  button: BRAND.primaryLight,
  onButton: BRAND.bg,
  primaryText: BRAND.primaryLight,
  success: BRAND.successLight,
  successBg: BRAND.successBg,
  warning: BRAND.warningLight,
  danger: BRAND.dangerLight,
  dangerBg: BRAND.dangerBg,
  severity: BRAND.severity,
} as const;

/**
 * The spacing and radius scale, in one place so a block cannot invent a
 * seventh value. STYLE.md's radius ladder in email terms: the card is the
 * panel (12), a detail group, note or finding list is the card (10), the
 * button is a control (6), the severity bar is a pill. Nothing nested ever gets a larger radius
 * than what contains it.
 */
const R = { card: "12px", block: "10px", control: "6px", pill: "999px" };

/** Vertical rhythm between blocks, and the card's own padding. */
const SPACE = {
  /** Gap under a block that another block follows. */
  block: "20px",
  cardPad: "30px 36px 32px 36px",
  shellPad: "32px 16px",
};

/**
 * Class hooks. Inline styles carry the light rendering; these exist only so
 * the stylesheet has something to override in dark mode. Names are short
 * because every one of them is repeated through the document and the rendered
 * copy has to stay under email.ts's EMAIL_LOG_HTML_MAX_CHARS.
 */
const C = {
  canvas: "v-bg",
  card: "v-card",
  panel: "v-panel",
  heading: "v-h",
  // Bright body text that is not a heading. The heading class carries the
  // phone font-size, so a lead or a value that wore it would shrink with it.
  text: "v-tx",
  body: "v-t",
  faint: "v-t2",
  link: "v-a",
  rule: "v-rule",
  button: "v-btn",
} as const;

export type EmailAccent = "brand" | "ok" | "warn" | "bad" | "neutral";
export type EmailSeverity = "critical" | "high" | "medium" | "low" | "info";

/**
 * Accent pairs. A template names the tone it means and never a hex, so it
 * cannot pick a colour that fails contrast on one of the two grounds: the
 * light value is measured on #f5f7fa (surfaceRaised, the tighter of the two
 * surfaces an accent lands on) and the dark value on #12151c.
 */
// `light` is the baseline (now dark) value used inline; `dark` is what the
// Outlook.com rules restore. They are the same colour, which is the point:
// that client rewrites a dark message and these put it back.
const ACCENTS: Record<EmailAccent, { light: string; dark: string }> = {
  brand: { light: BRAND.primaryLight, dark: BRAND.primaryLight },
  ok: { light: BRAND.successLight, dark: BRAND.successLight },
  warn: { light: BRAND.warningLight, dark: BRAND.warningLight },
  bad: { light: BRAND.dangerLight, dark: BRAND.dangerLight },
  neutral: { light: BRAND.textMuted, dark: BRAND.textMuted },
};

/** See BRAND.severityCriticalOnRaised: critical is nudged to pass AA inside panels. */
const CRITICAL_ON_DARK = BRAND.severityCriticalOnRaised;

const SEVERITIES: Record<EmailSeverity, { light: string; dark: string }> = {
  critical: { light: CRITICAL_ON_DARK, dark: CRITICAL_ON_DARK },
  high: { light: BRAND.severity.high, dark: BRAND.severity.high },
  medium: { light: BRAND.severity.medium, dark: BRAND.severity.medium },
  low: { light: BRAND.severity.low, dark: BRAND.severity.low },
  info: { light: BRAND.severity.info, dark: BRAND.severity.info },
};

function accentClass(name: string): string {
  return `v-ac-${name}`;
}

/**
 * The colour of a filled edge bar (a note's left edge, a finding row's
 * severity rail). A bar is a cell background, so Outlook.com's rewrite
 * repaints it through its own class rather than the text-colour one above.
 */
function fillClass(name: string): string {
  return `v-fl-${name}`;
}

/**
 * A note's edge. It is a bar of fill, not text, so it takes the severity ramp's
 * red and amber (the same two the findings' rails use) instead of the paler
 * text accents: a salmon block is exactly what the owner called off-brand on
 * the button. Neutral is a rule, not a hue.
 */
function noteEdge(accent: EmailAccent): string {
  switch (accent) {
    case "bad":
      return BRAND.severityCriticalOnRaised;
    case "warn":
      return BRAND.severity.medium;
    case "neutral":
      return PALETTE.borderStrong;
    default:
      return ACCENTS[accent].light;
  }
}

/** Class + inline colour for an accent, ready to drop into an element. */
function accentAttrs(accent: EmailAccent): { cls: string; color: string } {
  return { cls: accentClass(accent), color: ACCENTS[accent].light };
}

// ---------------------------------------------------------------------------
// Dark mode
// ---------------------------------------------------------------------------

/**
 * Every dark override, emitted once per selector prefix. Inline styles beat a
 * class, so all of it is `!important`; that is the standard cost of doing
 * dark mode in email and the reason the light rendering has to be the one
 * that is correct without any stylesheet at all.
 */
function darkRules(prefix: string): string {
  const p = (cls: string) => `${prefix}.${cls}`;
  const accentRules = (
    Object.entries(ACCENTS) as [EmailAccent, { dark: string }][]
  )
    .map(
      ([name, v]) =>
        `${p(accentClass(name))}{color:${v.dark}!important;border-color:${v.dark}!important}`,
    )
    .join("");
  const severityRules = (
    Object.entries(SEVERITIES) as [EmailSeverity, { dark: string }][]
  )
    .map(
      ([name, v]) =>
        `${p(accentClass(name))}{color:${v.dark}!important;border-color:${v.dark}!important}`,
    )
    .join("");
  const fillRules = [
    ...(Object.keys(ACCENTS) as EmailAccent[]).map(
      (name) =>
        `${p(fillClass(name))}{background-color:${noteEdge(name)}!important}`,
    ),
    ...(Object.entries(SEVERITIES) as [EmailSeverity, { dark: string }][]).map(
      ([name, v]) =>
        `${p(fillClass(name))}{background-color:${v.dark}!important}`,
    ),
  ].join("");
  return [
    `${prefix}body,${p(C.canvas)}{background-color:${BRAND.bg}!important}`,
    `${p(C.card)}{background-color:${BRAND.surface}!important;border-color:${BRAND.border}!important}`,
    `${p(C.panel)}{background-color:${BRAND.surfaceRaised}!important;border-color:${BRAND.border}!important}`,
    `${p(C.heading)},${p(C.text)}{color:${BRAND.text}!important}`,
    `${p(C.body)}{color:${BRAND.textMuted}!important}`,
    `${p(C.faint)}{color:${BRAND.textFaint}!important}`,
    `${p(C.link)}{color:${BRAND.primaryLight}!important}`,
    `${p(C.rule)}{border-color:${BRAND.border}!important}`,
    `${p(C.button)}{background-color:${BRAND.primaryLight}!important;color:${BRAND.bg}!important}`,
    `${p("v-tint-ok")}{background-color:${BRAND.successBg}!important}`,
    `${p("v-tint-bad")}{background-color:${BRAND.dangerBg}!important}`,
    accentRules,
    severityRules,
    fillRules,
  ].join("");
}

function styleBlock(): string {
  return [
    ":root{color-scheme:dark;supported-color-schemes:dark}",
    "body{margin:0;padding:0;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}",
    // separate, not collapse. Under border-collapse:collapse a cell's border
    // ignores border-radius but its background is still clipped to it, so in
    // every client that applies this stylesheet (Gmail web, Apple Mail, iOS
    // Mail, Outlook on the web) the card and every callout drew a square
    // hairline around a rounded fill, with the canvas showing through at all
    // four corners. border-spacing:0 does what collapse was here for, and every
    // table already carries cellspacing="0" for Word, which reads neither.
    "table{border-collapse:separate;border-spacing:0;mso-table-lspace:0;mso-table-rspace:0}",
    "img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic}",
    // iOS turns dates, addresses and phone-shaped strings into blue links
    // inside the footer and the detail rows. This keeps them the colour
    // they were set to.
    "a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important;font-size:inherit!important;font-family:inherit!important;font-weight:inherit!important;line-height:inherit!important}",
    "@media only screen and (max-width:600px){",
    ".v-shell{padding:12px 8px!important}",
    ".v-card{padding:24px 20px 26px 20px!important}",
    ".v-w{width:100%!important}",
    "h1.v-h{font-size:21px!important}",
    // A 128px label column next to a long value is unreadable at 320px, so
    // label and value stack instead. The value loses its own top padding so
    // it sits under its label rather than a row-gap away from it, and the
    // row divider moves to the label (the top of the stacked pair).
    ".v-dt,.v-dd{box-sizing:border-box;display:block!important;width:100%!important;padding-left:16px!important;padding-right:16px!important}",
    ".v-dt{padding-top:12px!important;padding-bottom:0!important}",
    ".v-dd{padding-top:2px!important;padding-bottom:12px!important;border-top:0!important}",
    // Full-bleed button on a phone. `display:block` on the anchor alone did
    // nothing here, which is what shipped: the anchor filled a cell inside a
    // shrink-to-fit table, so it stayed exactly as wide as its own label. The
    // wrapper table has to be told to span first.
    ".v-btnw{width:100%!important}",
    ".v-btn a{display:block!important;text-align:center!important;padding-left:0!important;padding-right:0!important}",
    // A severity count and its word sit on one line on a desktop and stack on
    // a phone, where five columns of "N Critical" do not fit in 280px.
    ".sv-l{display:block!important;margin-top:1px}",
    "}",
    // No prefers-color-scheme block: the baseline is already dark, so it
    // would emit every rule a second time to no effect.
    //
    // Outlook.com does not answer the media query. It rewrites the document
    // and stamps these attributes on what it changed, which for a dark
    // message means lightening it. These put the palette back.
    darkRules("[data-ogsc] "),
    darkRules("[data-ogsb] "),
  ].join("");
}

// ---------------------------------------------------------------------------
// Body blocks
// ---------------------------------------------------------------------------

/**
 * weight 600, not 700: the app ships three weights (default, medium,
 * semibold) and bold appears nowhere in it, so an email heading at 700 was
 * heavier than any heading the recipient sees after they click through. The
 * wordmark below is 600 for the same reason.
 */
export function emailHeading(text: string): string {
  return `<h1 class="${C.heading}" style="margin:0 0 12px 0;font-family:${SANS_STACK};font-size:22px;line-height:1.28;font-weight:600;color:${PALETTE.text};letter-spacing:-0.3px;word-break:break-word;mso-line-height-rule:exactly;">${text}</h1>`;
}

/**
 * The sentence under the heading, in the foreground colour: it is the one
 * sentence that says what happened, and the muted paragraphs after it are the
 * detail. It was a muted 16px, which read as a second paragraph and left the
 * heading with nothing to lead into.
 */
export function emailLead(text: string): string {
  return `<p class="${C.text}" style="margin:0 0 22px 0;font-family:${SANS_STACK};font-size:15px;color:${PALETTE.text};line-height:1.6;word-break:break-word;mso-line-height-rule:exactly;">${text}</p>`;
}

export function emailParagraph(text: string): string {
  return `<p class="${C.body}" style="margin:0 0 18px 0;font-family:${SANS_STACK};font-size:14px;color:${PALETTE.textMuted};line-height:1.65;word-break:break-word;mso-line-height-rule:exactly;">${text}</p>`;
}

/**
 * A plain bulleted list in body-copy styling: the colour, dark-mode class hook
 * and word breaking every other body block has. The campaign builder
 * hand-rolled one with none of the three, so it was the only text in the
 * system dark-mode repainting did not reach.
 */
export function emailBulletList(items: string[]): string {
  if (items.length === 0) return "";
  return `<ul class="${C.body}" style="margin:0 0 ${SPACE.block} 0;padding-left:20px;font-family:${SANS_STACK};color:${PALETTE.textMuted};">${items
    .map(
      (item) =>
        `<li class="${C.body}" style="margin:0 0 6px 0;font-size:14px;line-height:1.6;color:${PALETTE.textMuted};word-break:break-word;">${escapeHtml(item)}</li>`,
    )
    .join("")}</ul>`;
}

/**
 * A block of already-built HTML in body-copy styling. The admin broadcast
 * composer's only content block: an admin writes markup, and this gives it the
 * same colour, size and dark-mode behaviour as a real template's prose.
 */
export function emailProse(
  html: string,
  tone: "muted" | "bright" = "muted",
): string {
  const bright = tone === "bright";
  return `<div class="${bright ? C.text : C.body}" style="font-family:${SANS_STACK};font-size:${bright ? "14.5px" : "15px"};color:${bright ? PALETTE.text : PALETTE.textMuted};line-height:1.65;word-break:break-word;">${html}</div>`;
}

/**
 * Emphasis inside a lead or paragraph, in the foreground colour.
 *
 * The blocks it sits in break long words (word-break:break-word) because this
 * is usually a URL, hostname or email address: a scanned URL with no break
 * point held the whole message wider than a 320px phone.
 */
export function emailStrong(text: string): string {
  return `<strong class="${C.text}" style="color:${PALETTE.text};font-weight:600;">${text}</strong>`;
}

/**
 * A hostname or URL inside a sentence or a heading, in the monospace stack at
 * a hair under the surrounding size so it does not look larger than the words
 * around it. Already-escaped HTML in, like the other inline blocks.
 */
export function emailMono(html: string): string {
  return `<span style="font-family:${MONO_STACK};font-size:0.93em;">${html}</span>`;
}

/**
 * A trailing aside inside a line that is mostly something else: the previous
 * value next to the current one, a unit after a number. Small and faint, so
 * the number stays the thing being read.
 */
export function emailQuiet(text: string): string {
  return `<span class="${C.faint}" style="color:${PALETTE.textFaint};font-size:12px;font-weight:400;">${text}</span>`;
}

/**
 * Somebody else's words, quoted: the body of a support ticket or a contact
 * form submission.
 *
 * A rule and no fill, deliberately unlike `emailPanel`. Those blocks were
 * panels too, so a support notification was a grey box of metadata directly
 * on top of a grey box of message, and the reader's own sentence looked like
 * one more field of exported data. A blockquote rule is the oldest convention
 * there is for "this text is not ours" and it costs no surface.
 *
 * The rule is a 3px cell of the neutral edge colour rather than a border, the
 * same construction as a note's edge: Word paints a cell background reliably
 * and a one-sided cell border only sometimes.
 */
export function emailQuote(label: string, inner: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 ${SPACE.block} 0;">
      <tr>
        <td width="3" class="${fillClass("neutral")}" bgcolor="${PALETTE.borderStrong}" style="width:3px;background-color:${PALETTE.borderStrong};font-size:0;line-height:0;">&nbsp;</td>
        <td style="padding:2px 0 2px 16px;">
          <p class="${C.faint}" style="margin:0 0 8px 0;font-family:${SANS_STACK};font-size:12px;color:${PALETTE.textFaint};letter-spacing:0.2px;">${label}</p>
          ${inner}
        </td>
      </tr>
    </table>`;
}

/**
 * An inline link, in whichever blue the current scheme calls for.
 *
 * The href is escaped here rather than at the call site. Every template that
 * renders one builds it from APP_URL plus a server-generated token today, but
 * a block that writes an attribute is the right place to be sure a value
 * cannot close the quote, and a `&` in a query string has to be `&amp;` in an
 * attribute anyway.
 */
export function emailLink(href: string, text: string): string {
  return `<a href="${escapeHtml(href)}" class="${C.link}" style="color:${PALETTE.primaryText};text-decoration:underline;text-underline-offset:2px;">${text}</a>`;
}

/**
 * Primary call to action, as a bulletproof button.
 *
 * Left-aligned with the body copy on purpose: it reads like a next step in a
 * sentence, not a centered marketing banner.
 *
 * There is one fill, the brand blue under near-black text. The critical
 * findings mail used to ask for a salmon one with white text (1.9:1); every
 * filled button in the product now shares one text colour, so the mail has no
 * second variant to ask for.
 *
 * Two renderings, and only one of them is ever shown. Word (Outlook 2016-2021)
 * drops `border-radius` on an anchor and will not paint a background on an
 * inline element reliably, which left the button square and, in a few builds,
 * unfilled. So Word gets a VML `<v:roundrect>` with the fill and the corner as
 * shape attributes, and the ordinary anchor is hidden from it. The VML shape
 * needs a literal width, which is estimated from the label: 15px semibold in
 * the fallback stacks averages a shade over 8px per character, plus the
 * horizontal padding. Being a few pixels wide is invisible; being narrow would
 * clip the label, so the estimate rounds up and floors at 168.
 */
export function emailButton(href: string, label: string): string {
  const bg = PALETTE.button;
  const safeHref = escapeHtml(href);
  const vmlWidth = Math.max(168, Math.ceil(label.length * 8.6) + 56);
  // The dark override belongs on the cell and the label, the two things that
  // actually paint. The wrapper table carried the class and the cell did not,
  // which left the cell on the light blue behind an anchor that had switched
  // to the dark one.
  return `
    <div style="margin:6px 0 22px 0;">
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${safeHref}" style="height:46px;v-text-anchor:middle;width:${vmlWidth}px;" arcsize="14%" stroke="f" fillcolor="${bg}">
        <w:anchorlock/>
        <center style="color:${PALETTE.onButton};font-family:${SANS_STACK};font-size:15px;font-weight:600;">${label}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-->
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" class="v-btnw" style="border-collapse:separate;">
        <tr>
          <td bgcolor="${bg}" class="${C.button}" style="border-radius:${R.control};background-color:${bg};">
            <a href="${safeHref}" class="${C.button}" style="display:inline-block;padding:13px 24px;background-color:${bg};color:${PALETTE.onButton};font-family:${SANS_STACK};font-size:15px;font-weight:600;line-height:1.2;text-decoration:none;border-radius:${R.control};">${label}</a>
          </td>
        </tr>
      </table>
      <!--<![endif]-->
    </div>`;
}

/**
 * The "if the button doesn't work" fallback, as plain prose plus the URL.
 *
 * The URL is escaped, which it was not: every template guarded the button's
 * `href` with an http(s) test and then printed the unguarded, unescaped value
 * here two lines later, so a link containing markup would have rendered it.
 * The one caller that could ever have passed such a value builds the URL
 * itself from APP_URL and a server-generated token, so nothing was
 * exploitable, but a block that writes user-influenced text into a document
 * should not depend on that.
 */
export function emailFallbackLink(
  url: string,
  label: string = enEmail.layout.fallbackLink,
): string {
  return `
    <p class="${C.faint}" style="margin:0 0 4px 0;font-family:${SANS_STACK};font-size:12.5px;color:${PALETTE.textFaint};line-height:1.6;">${label}</p>
    <p class="${C.body}" style="margin:0 0 18px 0;font-family:${MONO_STACK};font-size:12px;color:${PALETTE.textMuted};overflow-wrap:anywhere;word-break:break-word;line-height:1.6;">${escapeHtml(url)}</p>`;
}

/**
 * A quiet aside: a neutral panel with a 3px edge in the message's tone, and
 * prose. Use it for the genuinely useful aside (expiry, "you can ignore
 * this"), not a platitude.
 *
 * The tone lives on the edge only. It was a tinted box with a hairline of the
 * same hue, and on a warning or a critical alert that read as a red block
 * shouting from the middle of an otherwise calm message; the in-app UI draws
 * the same thing as a panel with a coloured rail, and so does this.
 *
 * The rail is its own `<td>` with a background rather than a border on the
 * panel cell: Word paints a cell background reliably and a one-sided border
 * only sometimes. The panel cell has no left border, and its left corners are
 * square so it meets the rail.
 */
export function emailNote(text: string, accent: EmailAccent = "brand"): string {
  const edge = noteEdge(accent);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 ${SPACE.block} 0;">
      <tr>
        <td width="3" class="${fillClass(accent)}" bgcolor="${edge}" style="width:3px;background-color:${edge};border-radius:3px 0 0 3px;font-size:0;line-height:0;">&nbsp;</td>
        <td class="${C.panel}" bgcolor="${PALETTE.surfaceRaised}" style="background-color:${PALETTE.surfaceRaised};border:1px solid ${PALETTE.border};border-left:0;border-radius:0 ${R.block} ${R.block} 0;padding:13px 16px;">
          <span class="${C.body}" style="font-family:${SANS_STACK};font-size:14px;color:${PALETTE.textMuted};line-height:1.6;">${text}</span>
        </td>
      </tr>
    </table>`;
}

export interface EmailDetailRow {
  label: string;
  /** Already-escaped HTML. */
  value: string;
  mono?: boolean;
  accent?: EmailAccent | EmailSeverity;
  /**
   * A small, de-emphasised second line under the value. Already-escaped HTML.
   * For the raw form of something the value states in human terms: the exact
   * user-agent string under "Firefox 155 on Windows".
   */
  hint?: string;
}

function rowAccent(
  accent: EmailDetailRow["accent"],
): { cls: string; color: string } | null {
  if (!accent) return null;
  if (accent in ACCENTS) return accentAttrs(accent as EmailAccent);
  const sev = SEVERITIES[accent as EmailSeverity];
  return { cls: accentClass(accent), color: sev.light };
}

/** A hairline above every row but the first. */
function rowRule(index: number): string {
  return index === 0 ? "" : `border-top:1px solid ${PALETTE.border};`;
}

/**
 * Label/value rows in a bordered panel, a hairline between rows.
 *
 * The rules came back after a version without them: with only space between
 * rows, a panel of six short facts ran together into one paragraph of
 * label-shaped words, and the eye had no row to follow from a label to its
 * value. They are hairlines in the panel's own border colour, not the
 * spreadsheet grid the first version drew around every cell.
 *
 * Padding lives on a `<td>` and not on the `<table>`, because Word ignores
 * the latter and every Outlook was rendering these rows flush to the edge.
 *
 * The label column collapses onto its own line under 600px.
 */
export function emailDetailPanel(rows: EmailDetailRow[]): string {
  const body = rows
    .map((r, i) => {
      const font = r.mono ? MONO_STACK : SANS_STACK;
      const a = rowAccent(r.accent);
      const rule = rowRule(i);
      const hint = r.hint
        ? `<div class="${C.faint}" style="margin-top:4px;font-family:${MONO_STACK};font-size:11px;line-height:1.5;color:${PALETTE.textFaint};overflow-wrap:anywhere;word-break:break-word;">${r.hint}</div>`
        : "";
      return `
        <tr>
          <td class="v-dt ${C.body} ${C.rule}" valign="top" width="128" style="width:128px;padding:10px 0 10px 16px;${rule}color:${PALETTE.textMuted};font-family:${SANS_STACK};font-size:13px;line-height:1.5;">${r.label}</td>
          <td class="v-dd ${C.rule} ${a ? a.cls : C.text}" valign="top" style="padding:10px 16px 10px 8px;${rule}color:${a ? a.color : PALETTE.text};font-family:${font};font-size:${r.mono ? "13px" : "14px"};line-height:1.5;word-break:break-word;">${r.value}${hint}</td>
        </tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${C.panel}" bgcolor="${PALETTE.surfaceRaised}" style="margin:0 0 ${SPACE.block} 0;background-color:${PALETTE.surfaceRaised};border:1px solid ${PALETTE.border};border-radius:${R.block};">${body}
    </table>`;
}

/**
 * A titled panel wrapping arbitrary block content: the admin change table and
 * the campaign key lists. One shape for all of them, which previously each
 * built their own panel with slightly different padding.
 */
export function emailPanel(label: string, inner: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${C.panel}" bgcolor="${PALETTE.surfaceRaised}" style="margin:0 0 ${SPACE.block} 0;background-color:${PALETTE.surfaceRaised};border:1px solid ${PALETTE.border};border-radius:${R.block};">
      <tr>
        <td style="padding:16px 18px;">
          <p class="${C.faint}" style="margin:0 0 12px 0;font-family:${SANS_STACK};font-size:12px;color:${PALETTE.textFaint};letter-spacing:0.2px;">${label}</p>
          ${inner}
        </td>
      </tr>
    </table>`;
}

/** One line of an `emailRowList`. Plain text: the block escapes it. */
export interface EmailListRow {
  /** Monospace, left: a hostname or a URL. */
  name: string;
  /** Muted, right-aligned: what happened to it. */
  value: string;
  /** The row did not produce a result, so its name is muted too. */
  dim?: boolean;
}

/**
 * Items with a result beside each, in one bordered panel with hairlines: the
 * URLs of a bulk batch and what each came to. A bullet list gave the host and
 * the count the same weight and the same line, so the counts could not be
 * scanned down a column.
 */
export function emailRowList(rows: EmailListRow[]): string {
  if (rows.length === 0) return "";
  const body = rows
    .map((r, i) => {
      const rule = rowRule(i);
      return `
        <tr>
          <td class="${r.dim ? C.body : C.text} ${C.rule}" style="padding:11px 16px;${rule}font-family:${MONO_STACK};font-size:13px;color:${r.dim ? PALETTE.textMuted : PALETTE.text};overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(r.name)}</td>
          <td align="right" class="${C.body} ${C.rule}" style="padding:11px 16px;${rule}font-family:${SANS_STACK};font-size:13px;color:${PALETTE.textMuted};white-space:nowrap;">${escapeHtml(r.value)}</td>
        </tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${C.panel}" bgcolor="${PALETTE.surfaceRaised}" style="margin:0 0 ${SPACE.block} 0;background-color:${PALETTE.surfaceRaised};border:1px solid ${PALETTE.border};border-radius:${R.block};">${body}
    </table>`;
}

/**
 * A one-time code, rendered big, centered, and letter-spaced so it's easy to
 * read off the screen and copy, with an optional line under it for how long
 * it works. The `padding-left` cancels the trailing gap letter-spacing leaves
 * after the last glyph, keeping the run visually centered.
 */
export function emailCodeBlock(code: string, caption?: string): string {
  const note = caption
    ? `<div class="${C.body}" style="margin-top:10px;font-family:${SANS_STACK};font-size:12.5px;color:${PALETTE.textMuted};">${caption}</div>`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 ${SPACE.block} 0;">
      <tr>
        <td align="center" class="${C.panel}" bgcolor="${PALETTE.surfaceRaised}" style="background-color:${PALETTE.surfaceRaised};border:1px solid ${PALETTE.border};border-radius:${R.block};padding:20px 12px;">
          <div class="${C.text}" style="font-family:${MONO_STACK};font-size:32px;font-weight:600;letter-spacing:8px;padding-left:8px;color:${PALETTE.text};line-height:1.1;mso-line-height-rule:exactly;">${escapeHtml(code)}</div>
          ${note}
        </td>
      </tr>
    </table>`;
}

const SEVERITY_ORDER: EmailSeverity[] = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
];

const SEVERITY_LABEL: Record<EmailSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

/**
 * Severity counts as a proportional bar and a row of dot, number and word.
 * The bar is the shape of the scan, and the row is what it is made of: the
 * colour is never the only carrier, because every dot sits next to its own
 * word and count. This replaced a row of outlined chips, which put a coloured
 * border and a coloured word on every severity and so read as five alarms.
 *
 * It draws the severities present in `counts`, so a message that only knows
 * about critical and high (a regression alert) shows those two columns rather
 * than inventing zeros for the three it was never told about. A severity at
 * zero is drawn hollow and faint, and gets no segment in the bar.
 *
 * `label` is the line above the bar ("12 findings in this scan"), already
 * escaped. Under 600px the word drops under its number (`.sv-l`), because
 * five "N Critical" columns do not fit in 280px.
 *
 * `labels` is the severity words in the recipient's language
 * (getSeverityLabeller); left out, the English ones.
 */
export function severityStrip(
  counts: Partial<Record<EmailSeverity, number>>,
  label: string,
  labels: Record<EmailSeverity, string> = SEVERITY_LABEL,
): string {
  const shown = SEVERITY_ORDER.filter((s) => counts[s] !== undefined);
  const total = shown.reduce((sum, s) => sum + Math.max(0, counts[s] ?? 0), 0);

  const present = shown.filter((s) => (counts[s] ?? 0) > 0);
  // Whole percentages with a floor of 1, the last segment taking what is
  // left, so the bar always sums to the track instead of being a pixel short.
  let used = 0;
  const segments = present.map((s, i) => {
    const pct =
      i === present.length - 1
        ? Math.max(1, 100 - used)
        : Math.max(1, Math.floor(((counts[s] ?? 0) / total) * 100));
    used += pct;
    return `<td width="${pct}%" height="6" class="${fillClass(s)}" bgcolor="${SEVERITIES[s].light}" style="height:6px;background-color:${SEVERITIES[s].light};font-size:0;line-height:0;">&nbsp;</td>`;
  });
  const bar =
    present.length > 0
      ? `<tr><td style="padding:0 0 11px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PALETTE.border}" style="background-color:${PALETTE.border};border-radius:${R.pill};"><tr>${segments.join(`<td width="2" style="width:2px;font-size:0;line-height:0;">&nbsp;</td>`)}</tr></table></td></tr>`
      : "";

  const cellWidth = Math.floor(100 / Math.max(1, shown.length));
  const cells = shown.map((s) => {
    const n = counts[s] ?? 0;
    const empty = n <= 0;
    const dotColor = empty ? PALETTE.textFaint : SEVERITIES[s].light;
    const dotClass = empty ? C.faint : accentClass(s);
    return `<td width="${cellWidth}%" valign="top" style="padding:0;font-family:${SANS_STACK};white-space:nowrap;"><span class="${dotClass}" style="font-size:14px;color:${dotColor};">${empty ? "&#9675;" : "&#9679;"}</span> <span class="${empty ? C.faint : C.text}" style="font-size:16px;font-weight:600;color:${empty ? PALETTE.textFaint : PALETTE.text};">${n}</span><span class="sv-l ${empty ? C.faint : C.body}" style="font-size:12.5px;color:${empty ? PALETTE.textFaint : PALETTE.textMuted};"> ${escapeHtml(labels[s])}</span></td>`;
  });

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 ${SPACE.block} 0;">
      <tr><td class="${C.body}" style="padding:0 0 9px 0;font-family:${SANS_STACK};font-size:13px;color:${PALETTE.textMuted};">${label}</td></tr>
      ${bar}
      <tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${cells.join("")}</tr></table></td></tr>
    </table>`;
}

/** One finding in an `emailFindingRows` list. */
export interface EmailFindingRow {
  severity: string;
  /** Already-escaped HTML. */
  title: string;
  /** Already-escaped HTML: the URL or host it was found on. Shown in mono. */
  context?: string;
}

/**
 * Findings as stacked rows in one bordered panel, under a title with the
 * count. Each row has a 3px rail in its severity colour, the title, and one
 * quiet line: a dot, the severity word and, when there is one, where it was
 * found. The word is there so the rail is never the only thing that says how
 * bad it is.
 *
 * It replaced a bulleted list inside a grey panel, whose severity tag was ten
 * pixels of uppercase text and whose "context" was eleven pixels of faint grey
 * trailing off the end of the title.
 */
export function emailFindingRows(
  label: string,
  count: number | string,
  rows: EmailFindingRow[],
  labels: Record<EmailSeverity, string> = SEVERITY_LABEL,
): string {
  const body = rows
    .map((r, i) => {
      const known = (SEVERITY_ORDER as string[]).includes(r.severity);
      const key = (known ? r.severity : "info") as EmailSeverity;
      const { light } = SEVERITIES[key];
      const word = known ? escapeHtml(labels[key]) : escapeHtml(r.severity);
      const where = r.context
        ? `&nbsp;&nbsp;<span style="font-family:${MONO_STACK};font-size:12px;">${r.context}</span>`
        : "";
      return `
        <tr>
          <td${i === 0 ? "" : ` style="border-top:1px solid ${PALETTE.border};"`} class="${C.rule}">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td width="3" class="${fillClass(key)}" bgcolor="${light}" style="width:3px;background-color:${light};font-size:0;line-height:0;">&nbsp;</td>
                <td style="padding:12px 16px;">
                  <div class="${C.text}" style="font-family:${SANS_STACK};font-size:14.5px;line-height:1.4;font-weight:600;color:${PALETTE.text};word-break:break-word;">${r.title}</div>
                  <div class="${C.body}" style="margin-top:3px;font-family:${SANS_STACK};font-size:12.5px;line-height:1.5;color:${PALETTE.textMuted};word-break:break-word;"><span class="${accentClass(key)}" style="color:${light};font-size:14px;">&#9679;</span> ${word}${where}</div>
                </td>
              </tr>
            </table>
          </td>
        </tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 ${SPACE.block} 0;">
      <tr><td class="${C.text}" style="padding:0 0 8px 0;font-family:${SANS_STACK};font-size:13px;font-weight:600;color:${PALETTE.text};">${label} ${emailQuiet(String(count))}</td></tr>
      <tr>
        <td>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${C.panel}" bgcolor="${PALETTE.surfaceRaised}" style="background-color:${PALETTE.surfaceRaised};border:1px solid ${PALETTE.border};border-radius:${R.block};">${body}
          </table>
        </td>
      </tr>
    </table>`;
}

/**
 * One before/after row for the admin change notice: the old value struck
 * through in a red tint, the new one in a green tint. `&rarr;` rather than a
 * bare arrow glyph, because Outlook renders an unencoded U+2192 from a
 * non-UTF8 part as a question mark.
 */
export function emailChangeRow(
  field: string,
  oldValue: string,
  newValue: string,
): string {
  const pill = (
    value: string,
    tint: string,
    bg: string,
    accent: EmailAccent,
    strike: boolean,
  ) =>
    `<span class="${tint} ${accentClass(accent)}" style="display:inline-block;padding:3px 8px;background-color:${bg};border-radius:4px;font-family:${SANS_STACK};font-size:12px;color:${ACCENTS[accent].light};${strike ? "text-decoration:line-through;" : ""}">${escapeHtml(value || "(empty)")}</span>`;
  return `<tr>
        <td class="${C.faint} ${C.rule}" style="padding:10px 12px 10px 0;border-bottom:1px solid ${PALETTE.border};color:${PALETTE.textFaint};font-family:${SANS_STACK};font-size:13px;width:120px;vertical-align:top;">${escapeHtml(field)}</td>
        <td class="${C.rule}" style="padding:10px 0;border-bottom:1px solid ${PALETTE.border};vertical-align:top;">
          ${pill(oldValue, "v-tint-bad", PALETTE.dangerBg, "bad", true)}
          <span class="${C.faint}" style="color:${PALETTE.textFaint};padding:0 6px;">&rarr;</span>
          ${pill(newValue, "v-tint-ok", PALETTE.successBg, "ok", false)}
        </td>
      </tr>`;
}

// ---------------------------------------------------------------------------
// The shell
// ---------------------------------------------------------------------------

/** The footer's words, already translated and safe to write as HTML. */
export interface EmailFooterCopy {
  /** Mail the recipient can opt out of. */
  reasonAccount: string;
  /** Security and billing notices, which carry no opt-out. */
  reasonService: string;
  managePreferences: string;
  /**
   * "Sent to", before the recipient's address. Optional: it is new copy that
   * has no catalog entry yet, so a caller that cannot translate it leaves it
   * out and the line is not drawn in a language it was not written in.
   */
  sentTo?: string;
}

/** The English footer, for a caller with no translator (the admin preview). */
function englishFooter(appName: string): EmailFooterCopy {
  // A function replacer, so a `$&` in a deployment's app name stays literal.
  const withApp = (message: string) =>
    message.replace("{app}", () => escapeHtml(appName));
  return {
    reasonAccount: withApp(enEmail.layout.reasonAccount),
    reasonService: withApp(enEmail.layout.reasonService),
    managePreferences: enEmail.layout.managePreferences,
    sentTo: "Sent to",
  };
}

export interface EmailLayoutInput {
  /** Already-safe HTML for the card body. Callers escape their own text. */
  content: string;
  appName: string;
  appUrl: string;
  /** Absolute URL. Email clients do not resolve root-relative asset paths. */
  logoSrc: string;
  supportEmail: string;
  /** Human-facing preferences page, null when there is no unsubscribe token. */
  unsubscribeUrl?: string | null;
  /** Already-built hidden preview block, empty string when there is none. */
  preheaderHtml?: string;
  /**
   * Used for the `<title>`, which several clients show above the message and
   * which screen readers announce first. Falls back to the app name.
   */
  title?: string;
  /**
   * The document's language. It was always "en", so a translated message told
   * mail clients to offer a translation of it and screen readers to read it
   * in the wrong voice.
   */
  lang?: string;
  /** Defaults to English. */
  footer?: EmailFooterCopy;
  /**
   * What kind of message this is, shown right-aligned across from the logo
   * ("Scan alert", "Billing"). Already-escaped HTML; none when empty.
   */
  label?: string;
  /**
   * Replaces the footer's generic reason with the one that names this
   * message's own preference ("scan reports are on for your account").
   * Already-escaped HTML; only used on mail that has a preferences link.
   */
  reasonHtml?: string;
  /** The address it was sent to, printed under the links. Plain text. */
  recipient?: string;
}

export function emailLayout({
  content,
  appName,
  appUrl,
  logoSrc,
  supportEmail,
  unsubscribeUrl = null,
  preheaderHtml = "",
  title,
  lang = "en",
  footer = englishFooter(appName),
  label = "",
  reasonHtml,
  recipient,
}: EmailLayoutInput): string {
  const hostname = new URL(appUrl).hostname;

  // One style for every footer link, so the row reads as a row rather than as
  // four differently-weighted things. They are the brand blue, underlined: a
  // grey link in grey text was the one place in the message a reader could not
  // tell what was clickable.
  const footLink = (href: string, text: string) =>
    `<a href="${escapeHtml(href)}" class="${C.link}" style="color:${PALETTE.primaryText};text-decoration:underline;text-underline-offset:2px;white-space:nowrap;">${text}</a>`;
  // A gap and no separator glyph. Non-breaking spaces make it, because Word
  // drops padding on an inline element and a flex gap is not available here.
  // The ordinary spaces on either side are the row's only break opportunities:
  // the links are nowrap, and with nothing between them the whole row was one
  // unbreakable run of about 350px that forced sideways scrolling on a phone.
  const gap = " &nbsp;&nbsp; ";

  // Two different reasons a message can land, and telling the reader the
  // wrong one is worse than saying nothing. A message that carries an
  // unsubscribe token went through the preference gate and really can be
  // turned off from the link; one without a token is a security or billing
  // notice, which is not offered a link at all. The sign-in and password
  // warnings can still be changed under Profile, but a footer link that
  // opens a page about them would be the one-click opt-out they are
  // deliberately kept away from.
  const reasonLine = unsubscribeUrl
    ? (reasonHtml ?? footer.reasonAccount)
    : footer.reasonService;
  const sentToLine =
    recipient && footer.sentTo
      ? `
              <p class="${C.faint}" style="margin:8px 0 0 0;font-family:${SANS_STACK};font-size:12px;color:${PALETTE.textFaint};line-height:1.7;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(footer.sentTo)} ${escapeHtml(recipient)}</p>`
      : "";
  const labelCell = label
    ? `<td align="right" class="${C.faint}" style="font-family:${SANS_STACK};font-size:12.5px;color:${PALETTE.textFaint};">${label}</td>`
    : "";

  // The preferences affordance used to be an outlined pseudo-button above
  // three lines of grey text carrying four links. It is a link in the link
  // row now: it is the least likely thing a reader wants, and giving it a
  // button made the footer louder than the message.
  const links = [
    ...(unsubscribeUrl
      ? [footLink(unsubscribeUrl, footer.managePreferences)]
      : []),
    footLink(`mailto:${supportEmail}`, escapeHtml(supportEmail)),
    footLink(appUrl, hostname),
  ].join(gap);

  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="color-scheme" content="dark" />
  <meta name="supported-color-schemes" content="dark" />
  <title>${escapeHtml(title || appName)}</title>
  <!--[if mso]>
  <noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript>
  <![endif]-->
  <style>${styleBlock()}</style>
</head>
<body class="${C.canvas}" style="margin:0;padding:0;background-color:${PALETTE.canvas};font-family:${SANS_STACK};color:${PALETTE.text};">
  ${preheaderHtml}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${C.canvas}" bgcolor="${PALETTE.canvas}" style="background-color:${PALETTE.canvas};">
    <tr>
      <td align="center" class="${C.canvas} v-shell" bgcolor="${PALETTE.canvas}" style="background-color:${PALETTE.canvas};padding:${SPACE.shellPad};">
        <!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="v-w" style="width:600px;max-width:600px;">
          <tr>
            <td class="${C.card}" bgcolor="${PALETTE.surface}" style="background-color:${PALETTE.surface};border:1px solid ${PALETTE.border};border-radius:${R.card};padding:${SPACE.cardPad};">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 26px 0;">
                <tr>
                  <td>
                    <a href="${appUrl}" class="${C.heading}" style="text-decoration:none;color:${PALETTE.text};">
                      <img src="${logoSrc}" alt="" width="26" height="26" style="display:inline-block;vertical-align:middle;border:0;" />
                      <span class="${C.heading}" style="display:inline-block;vertical-align:middle;margin-left:9px;font-family:${MONO_STACK};font-size:16px;font-weight:600;letter-spacing:-0.3px;color:${PALETTE.text};">${escapeHtml(appName)}</span>
                    </a>
                  </td>
                  ${labelCell}
                </tr>
              </table>
              ${content}
            </td>
          </tr>
          <tr>
            <td style="padding:22px 12px 0 12px;text-align:center;">
              <p class="${C.faint}" style="margin:0 0 8px 0;font-family:${SANS_STACK};font-size:12px;color:${PALETTE.textFaint};line-height:1.7;">
                ${reasonLine}
              </p>
              <p class="${C.faint}" style="margin:0;font-family:${SANS_STACK};font-size:12px;color:${PALETTE.textFaint};line-height:1.9;">
                ${links}
              </p>${sentToLine}
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;
}
