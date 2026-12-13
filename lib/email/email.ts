import nodemailer from "nodemailer";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/config";
import { getTranslator } from "@/lib/i18n/translate";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import {
  APP_NAME,
  APP_URL,
  ROUTES,
  SUPPORT_EMAIL,
  LOGO_URL,
  NOREPLY_EMAIL,
} from "@/lib/config/constants";
import { STAFF_INVITE_EXPIRY_DAYS } from "@/lib/config/constants";
import {
  CONFIG_BILLING_VERIFY_CODE_EXPIRY_MINUTES,
  CONFIG_EMAIL_2FA_CODE_EXPIRY_MINUTES,
  CONFIG_EMAIL_VERIFICATION_HOURS,
  CONFIG_PASSWORD_RESET_HOURS,
  CONFIG_TEAM_INVITE_EXPIRY_DAYS,
} from "@/lib/config/config-values";
import {
  emailLayout,
  escapeHtml,
  emailHeading,
  emailLead,
  emailParagraph,
  emailStrong,
  emailQuiet,
  emailMono,
  emailBulletList,
  emailQuote,
  emailLink,
  emailButton,
  emailFallbackLink,
  emailNote,
  emailDetailPanel,
  emailPanel,
  emailCodeBlock,
  emailFindingRows,
  emailChangeRow,
  severityStrip,
  emailProse,
  type EmailAccent,
  type EmailDetailRow,
} from "@/lib/email/layout";
import { FROZEN } from "@/lib/api/frozen-paths";
import { resolveEmailLogoSrc } from "@/lib/email/logo-src";
import { getSetting } from "@/lib/config/runtime-config";
import { secretLinkAppUrl } from "@/lib/config/server-app-url";
import { logError } from "@/lib/logging/log";
import { safeDisplayName } from "@/lib/email/safe-name";
import { SECURITY_ACK_HOURS } from "@/lib/security/response-times";
import { pluralize } from "@/lib/ui/plural";
import { formatDate } from "@/lib/ui/format-date";
import { escapeRegExp } from "@/lib/utils/escape";
import type { NotificationColumn } from "@/lib/notifications/columns";
import { globalSingleton } from "@/lib/runtime/global-singleton";

// SMTP CREDENTIALS
//
// These used to be declared in lib/config/constants.ts, which client
// components import, so `process.env.SMTP_PASS` and its four siblings were
// compiled into the root-layout client chunk as bare expression statements
// and shipped on all 311 routes (AUDIT-012#fe-15). Nothing leaked -- Next
// only inlines NEXT_PUBLIC_* into browser code, so they all evaluated to
// undefined -- but the read sites were one careless rename away from being
// real. They live here now, next to their only consumer: this module builds
// the nodemailer transport, so it can never end up in a client bundle, and
// there is no config module in between to carry them somewhere it could.
const SMTP_HOST = process.env.SMTP_HOST || "";
const SMTP_PORT = Number(process.env.SMTP_PORT) || 587;
const SMTP_USER = process.env.SMTP_USER || "";
const SMTP_PASS = process.env.SMTP_PASS || "";
// Most providers reject a From that is not the authenticated mailbox, so an
// unset SMTP_FROM falls back to the login.
const SMTP_FROM = process.env.SMTP_FROM || SMTP_USER;

/**
 * The name this server gives in EHLO.
 *
 * nodemailer introduces itself with os.hostname() when it is not told a name,
 * and replaces a hostname that has no dot in it with the literal
 * `[127.0.0.1]`. Inside Docker the hostname is the container id, which has no
 * dot, so every message went out from a server that said it was the loopback
 * address. A relay's spam scoring reads that greeting (SpamAssassin has rules
 * for a HELO that is an IP literal or not a real domain), so it was one more
 * point against every message for no reason.
 *
 * SMTP_EHLO_NAME wins, because the right value is the name the sending IP's
 * reverse DNS resolves to and only the operator knows it. Otherwise it is the
 * host of APP_URL, which is a real domain this deployment already owns.
 */
function ehloName(): string | undefined {
  const configured = process.env.SMTP_EHLO_NAME?.trim();
  if (configured) return configured;
  try {
    return new URL(APP_URL).hostname || undefined;
  } catch {
    return undefined;
  }
}

// infra: pin SMTP to TLS. The transport used `secure: false` without
// `requireTLS: true`, which falls back to plaintext if the server
// strips STARTTLS. We pick the right mode per port:
//   - 465 → implicit TLS (secure: true)
//   - 587 → STARTTLS (requireTLS: true)
//   - 25  → STARTTLS required (plaintext port 25 should be blocked
//     at the network layer)
function buildSmtpTransport() {
  const port = Number(SMTP_PORT);
  const name = ehloName();
  // Use secure: true for port 465 (implicit TLS).
  if (port === 465) {
    return nodemailer.createTransport({
      host: SMTP_HOST,
      port,
      name,
      secure: true,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      tls: { minVersion: "TLSv1.2" },
    });
  }
  // Port 587 / 25: STARTTLS, refuse to fall back to plaintext.
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    name,
    secure: false,
    requireTLS: true,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    tls: { minVersion: "TLSv1.2" },
  });
}

// Only create transporter if SMTP is configured
const transporter =
  SMTP_HOST && SMTP_USER && SMTP_PASS ? buildSmtpTransport() : null;

/**
 * Whether this deployment can send email at all.
 *
 * Callers use this to decide whether an email-dependent REQUIREMENT is
 * enforceable. Email verification is the important one: it exists to prove
 * control of an address by sending to it, so on an instance that cannot send,
 * enforcing it is not a weaker security posture, it is a lockout with no
 * escape. A self-hoster could sign up and then never log in, and the
 * troubleshooting steps for it needed a session they could not obtain.
 */
export function isEmailConfigured(): boolean {
  return transporter !== null;
}

interface SendEmailOptions {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  skipLayout?: boolean;
  /**
   * Puts the "Manage email preferences" link in the footer. Only mail the
   * recipient can opt out of carries one: security and billing notices do
   * not, and the footer says so.
   */
  unsubscribeToken?: string;
  /**
   * The one preference column this message belongs to. With a token, it adds
   * the one-click List-Unsubscribe header (RFC 8058), and that header turns
   * off this column and nothing else. Without it there is no header at all,
   * because a one-click that means "everything" is a button that switches off
   * the sign-in and password warnings along with the newsletter.
   */
  unsubscribeColumn?: NotificationColumn;
  /**
   * Inbox preview line, shown after the subject by every mail client. Leave
   * it unset and it is derived from the first sentence of `text`, which is
   * better than the alternative: without one, the preview is whatever visible
   * text the body starts with, which for this layout is the wordmark.
   */
  preheader?: string;
  /**
   * Which template produced this message, stored with the Email Logs row. A
   * subject is free text for a broadcast and for an admin notice, so a row
   * could not otherwise be traced back to what generated it. Every builder in
   * this file sets one; a hand-built message names itself.
   */
  template?: string;
  /**
   * The language the message is written in, which the shell and its footer
   * follow. A translated builder returns it so a spread into sendEmail carries
   * it. Leaving it out means the recipient's own saved language, looked up by
   * the `to` address (lib/i18n/recipient-locale.ts), never the sender's.
   */
  locale?: Locale;
}

interface SecurityAlertDetails {
  ipAddress: string;
  userAgent: string;
}

interface LayoutOptions {
  /** The footer's "Manage email preferences" link, on mail that has one. */
  unsubscribeUrl?: string;
  preheader?: string;
  /** The subject, which becomes the document title. */
  title?: string;
  /** The builder's `template` name, which picks the header label. */
  template?: string;
  /** The preference switch this message belongs to, which names the footer's reason. */
  column?: NotificationColumn;
  /** The address it goes to, printed in the footer. */
  recipient?: string;
}

/**
 * The word across from the logo, by builder. It tells the reader what kind of
 * message this is before they read a heading: a scan report, a security
 * notice, a bill. A builder with no entry gets no label rather than a wrong
 * one. English only: the label is new copy with no catalog entry yet (wave
 * 8f3 moves the email copy into the catalogs), and the one translated builder
 * is not drawn with a label it cannot say in its own language.
 */
const HEADER_LABELS: Record<string, string> = {
  criticalFindings: "Scan alert",
  scanComplete: "Scan report",
  scheduledScanComplete: "Scheduled scan",
  scheduledScanFailed: "Scheduled scan",
  scheduleCreated: "Scheduled scan",
  scheduleDeleted: "Scheduled scan",
  scheduleDisabled: "Scheduled scan",
  bulkScanComplete: "Bulk scan",
  postureDigest: "Weekly digest",
  watchReminder: "Reminder",
  dormantNote: "Reminder",
  certExpiry: "Alert",
  webhookDeliveryFailed: "Alert",
  rateLimited: "Alert",
  emailVerification: "Account",
  emailVerified: "Account",
  signupAttemptOnExistingAccount: "Account",
  addressInUseNotice: "Account",
  passwordReset: "Account",
  accountDeleted: "Account",
  googleRemovedNotice: "Account",
  dataRequestCreated: "Privacy",
  email2FACode: "Sign-in",
  billingVerificationCode: "Billing",
  twoFactorRecoveryCode: "Sign-in",
  newLogin: "Security",
  failedLoginAttempts: "Security",
  passwordChanged: "Security",
  profilePasswordChanged: "Security",
  profileNameChanged: "Security",
  profileEmailChanged: "Security",
  twoFactorEnabled: "Security",
  twoFactorDisabled: "Security",
  email2FAEnabled: "Security",
  email2FADisabled: "Security",
  backupCodesRegenerated: "Security",
  sessionRevoked: "Security",
  loginMethodChanged: "Security",
  adminAccountChange: "Security",
  apiKeyCreated: "Security",
  apiKeyDeleted: "Security",
  apiKeyRotation: "Security",
  apiKeyBindingReset: "Security",
  apiKeyExpiring: "Security",
  webhookCreated: "Security",
  webhookDeleted: "Security",
  webhookModified: "Security",
  webhookSecretRotated: "Security",
  teamInvite: "Team invite",
  staffInvite: "Team invite",
  teamInviteResolved: "Team",
  teamMemberRemoved: "Team",
  teamRoleChanged: "Team",
  teamDeleted: "Team",
  teamOwnershipTransferred: "Team",
  paymentReceipt: "Billing",
  creditPurchaseReceipt: "Billing",
  paymentFailed: "Billing",
  planCancelled: "Billing",
  subscriptionChanged: "Billing",
  creditRefund: "Billing",
  supportTicketReceived: "Support",
  supportTicketReply: "Support",
  supportTicketStatusChanged: "Support",
  supportTicketStaffAlert: "Support",
  contact: "Support",
  contactConfirmation: "Support",
  adminNotification: "Admin",
  broadcast: "Product update",
  broadcastTest: "Product update",
};

function headerLabel(template: string | undefined): string {
  if (!template) return "";
  if (template.startsWith("v3-sunset-notice")) return "Product update";
  return HEADER_LABELS[template] ?? "";
}

/**
 * The footer's reason on mail the recipient can turn off, naming the switch
 * that governs it ("scan reports are on for your account") instead of saying
 * only that they have an account. The boolean is whether the phrase is plural.
 * A column with no entry, or a message with no column, keeps the generic line.
 */
const PREFERENCE_REASONS: Partial<
  Record<NotificationColumn, [string, boolean]>
> = {
  email_scan_complete: ["scan reports", true],
  email_critical_findings: ["critical findings alerts", true],
  email_regression_alert: ["severity alerts", true],
  email_schedules: ["schedule alerts", true],
  email_posture_digest: ["the posture digest", false],
  email_cert_expiry: ["certificate expiry alerts", true],
  email_api_keys: ["API key alerts", true],
  email_api_limit_warning: ["API usage alerts", true],
  email_webhooks: ["webhook alerts", true],
  email_webhook_failure: ["webhook failure alerts", true],
  email_data_requests: ["privacy request updates", true],
  email_account_deletion: ["account change notices", true],
  email_team_invite: ["team invites", true],
  email_team_changes: ["team change notices", true],
  email_product_updates: ["product updates", true],
  email_tips_guides: ["tips and guides", true],
  email_reminders: ["reminders", true],
};

function preferenceReason(
  column: NotificationColumn | undefined,
): string | undefined {
  const entry = column ? PREFERENCE_REASONS[column] : undefined;
  if (!entry) return undefined;
  const [phrase, plural] = entry;
  return `You're getting this because ${phrase} ${plural ? "are" : "is"} on for your account. You can turn ${plural ? "them" : "it"} off in your notification settings.`;
}

// escapeHtml used to be a private copy here, byte-identical to the one in
// lib/email/layout.ts and to a third in the admin preview. The layout module
// is the one both the mail sender and the admin preview already import, so it
// owns the escaper too: three copies of "escape these five characters" is
// three places to miss when a sixth one matters.

/**
 * Build the one-click unsubscribe URL for a token.
 *
 * Two different URLs are involved and they are not interchangeable. This one
 * is the API route, which accepts a bodyless POST naming one preference
 * column in `type` and is therefore a valid RFC 8058 endpoint; it is what goes
 * in the List-Unsubscribe header. The in-body button below points at
 * /unsubscribe instead, which is the page a human should land on, and where
 * "unsubscribe from everything" is an explicit button rather than a side
 * effect of a mail client's own Unsubscribe link.
 *
 * The path is FROZEN.UNSUBSCRIBE, not a versioned API path: this URL is written
 * into mail that sits in inboxes for years, and a mail client POSTs to whatever
 * the header held on the day it was sent. It is exported so the permalink test
 * can assert the exact string every message carries.
 *
 * `origin` is secretLinkAppUrl(), passed in by sendEmail. The token works for
 * whoever holds it, so the link follows the URL the operator gave the process,
 * never the row the super admin can save in the settings page, which feeds
 * only the OAuth and staff sign-in redirects.
 */
export function unsubscribeApiUrl(
  origin: string,
  token: string,
  column: NotificationColumn,
): string {
  return `${origin}${FROZEN.UNSUBSCRIBE}?token=${encodeURIComponent(token)}&type=${column}`;
}

/** The /unsubscribe page the footer's "Manage email preferences" opens. */
function preferencesUrl(origin: string, token: string): string {
  return `${origin}/unsubscribe?token=${encodeURIComponent(token)}`;
}

/**
 * Hidden inbox preview line.
 *
 * Gmail, Apple Mail and Outlook render the subject followed by the first
 * visible text of the body. This layout starts with the wordmark, so every
 * message previewed as "VulnRadar" plus the first words of the heading, which
 * repeats the sender name and the subject and tells the reader nothing. The
 * trailing run of figure-space + zero-width-no-break-space stops the client
 * pulling body copy in behind a short preheader.
 */
function preheaderBlock(preheader: string): string {
  const text = preheader.trim();
  if (!text) return "";
  const filler = "&#8199;&#65279;".repeat(30);
  return `<div style="display: none; max-height: 0; overflow: hidden; mso-hide: all; font-size: 1px; line-height: 1px; color: transparent; opacity: 0;">${escapeHtml(text)}${filler}</div>`;
}

const PREHEADER_MAX_CHARS = 140;

/**
 * Fall back to the first sentence of the plain-text body when a caller has
 * not written a preheader. Sentences carrying a numeric code or an opaque
 * token are skipped rather than redacted: a 2FA mail's first sentence is
 * "Your sign-in code is 123456", and an inbox preview is exactly the surface
 * a shoulder-surfer or a lock-screen notification exposes. Links are kept,
 * since the scanned URL is useful in the preview.
 */
function derivePreheader(text: string): string {
  // A terminator only ends a sentence when whitespace or the end of the body
  // follows it, so the dots inside "example.com" and "3.1s" do not split.
  const SENTENCE = /^(.*?[.!?])(?=\s|$)/;
  let rest = text.trim().replace(/\s+/g, " ");

  while (rest) {
    const match = SENTENCE.exec(rest);
    const sentence = (match ? match[1] : rest).trim();
    if (!sentence) break;
    const carriesSecret =
      /\b\d{4,}\b/.test(sentence) || /\b[A-Za-z0-9_-]{20,}\b/.test(sentence);
    if (!carriesSecret) {
      return sentence.length > PREHEADER_MAX_CHARS
        ? sentence.slice(0, PREHEADER_MAX_CHARS - 3).trimEnd() + "..."
        : sentence;
    }
    if (!match) break;
    rest = rest.slice(match[1].length).trim();
  }
  return "";
}

/**
 * The shell markup now lives in lib/email/layout.ts, which the admin preview
 * (components/admin/shared/email-preview-html.ts) also calls. It used to be
 * duplicated by hand there and had drifted on the logo source, the mobile
 * media query, the preferences button and the support line, so what an admin
 * previewed before a broadcast was not what recipients received. This wrapper
 * keeps the server-only half: resolving the deployment's constants.
 */
async function layout(
  content: string,
  locale: Locale,
  {
    unsubscribeUrl,
    preheader,
    title,
    template,
    column,
    recipient,
  }: LayoutOptions = {},
): Promise<string> {
  const t = await getTranslator(locale);
  const app = escapeHtml(APP_NAME);
  // The label, the per-switch reason and the "Sent to" line are English-only
  // new copy (see HEADER_LABELS), so a translated message keeps the shell it
  // had rather than getting English words in a German footer.
  const english = locale === DEFAULT_LOCALE;
  return emailLayout({
    label: english ? escapeHtml(headerLabel(template)) : "",
    reasonHtml: english ? preferenceReason(column) : undefined,
    recipient: english ? recipient : undefined,
    content,
    appName: APP_NAME,
    appUrl: APP_URL,
    logoSrc: resolveEmailLogoSrc(LOGO_URL, APP_URL),
    supportEmail: SUPPORT_EMAIL,
    unsubscribeUrl: unsubscribeUrl ?? null,
    preheaderHtml: preheaderBlock(preheader ?? ""),
    title,
    lang: locale,
    footer: {
      reasonAccount: t("email.layout.reasonAccount", { app }),
      reasonService: t("email.layout.reasonService", { app }),
      managePreferences: t("email.layout.managePreferences"),
      sentTo: english ? "Sent to" : undefined,
    },
  });
}

// The blocks a template is composed from -- heading, lead, button, note,
// detail panel, code block, severity chips -- live in lib/email/layout.ts
// alongside the shell, because the shell is what decides how they look in
// light mode, in dark mode, and in Word. They were private to this file, so
// the admin broadcast preview hand-rolled its own <h1> at a different weight
// than every real message used.
//
// Two things stay here, because they read deployment config and the layout
// module deliberately reads none: the session-details panel and the "if this
// wasn't you" aside, both of which name SUPPORT_EMAIL.

/**
 * Browsers, most specific token first. Chrome's UA carries "Safari", Edge's
 * carries both "Chrome" and "Safari", and Opera's carries all three, so the
 * order here IS the logic: the first match wins and everything below it is a
 * substring of some UA that already matched.
 */
const UA_BROWSERS: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\/(\d+)/, "Edge"],
  [/\bOPR\/(\d+)/, "Opera"],
  [/\bOpera\/(\d+)/, "Opera"],
  [/\bSamsungBrowser\/(\d+)/, "Samsung Internet"],
  [/\bVivaldi\/(\d+)/, "Vivaldi"],
  [/\bBrave\/(\d+)/, "Brave"],
  [/\bFirefox\/(\d+)/, "Firefox"],
  [/\bFxiOS\/(\d+)/, "Firefox"],
  [/\bCriOS\/(\d+)/, "Chrome"],
  [/\bChrome\/(\d+)/, "Chrome"],
  [/\bVersion\/(\d+)[.\d]*\s+(?:Mobile\/\S+\s+)?Safari\//, "Safari"],
  [/\bcurl\/(\d+)/, "curl"],
  [/\bPostmanRuntime\/(\d+)/, "Postman"],
  [/\bpython-requests\/(\d+)/, "python-requests"],
  [/\bGo-http-client\/(\d+)/, "Go"],
  [/\bokhttp\/(\d+)/, "OkHttp"],
];

/** Platforms, likewise most specific first: an iPad reports "Macintosh" too. */
const UA_PLATFORMS: [RegExp, string][] = [
  [/\biPad\b/, "iPad"],
  [/\b(?:iPhone|iPod)\b/, "iPhone"],
  [/\bAndroid\b/, "Android"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bWindows NT\b/, "Windows"],
  [/\bWindows\b/, "Windows"],
  [/\b(?:Mac OS X|Macintosh)\b/, "macOS"],
  [/\bLinux\b|\bX11\b/, "Linux"],
];

/**
 * "Firefox 155 on Windows" from a raw user-agent string.
 *
 * The security notices used to print the header verbatim, so the reader of a
 * "was this you?" email got
 * `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:155.0) Gecko/20100101
 * Firefox/155.0` wrapped over two lines. That is the one line in the message
 * they have to make a judgement about, and it was the least readable thing in
 * it. The raw string still ships, as the `hint` under the value, because it is
 * the form someone comparing against a server log needs.
 *
 * Deliberately not a UA-parsing dependency: this needs to name a browser and
 * an OS well enough for a human to recognise their own session, not to
 * identify a device.
 */
function describeUserAgent(userAgent: string): string {
  const ua = userAgent.trim();
  if (!ua) return "Unknown device";

  let browser = "";
  for (const [pattern, name] of UA_BROWSERS) {
    const match = pattern.exec(ua);
    if (match) {
      browser = match[1] ? `${name} ${match[1]}` : name;
      break;
    }
  }
  let platform = "";
  for (const [pattern, name] of UA_PLATFORMS) {
    if (pattern.test(ua)) {
      platform = name;
      break;
    }
  }

  if (browser && platform) return `${browser} on ${platform}`;
  if (browser) return browser;
  if (platform) return `Unrecognized browser on ${platform}`;
  // Nothing matched, so the string itself is all there is to show. Kept short:
  // the full value is still on the row beneath.
  return ua.length > 48 ? `${ua.slice(0, 45)}...` : ua;
}

/** The raw header, capped. Long enough for any real UA, short enough that a
 * hostile one cannot turn the row into a wall of text. */
const RAW_USER_AGENT_MAX_CHARS = 160;

/**
 * The "Device" row: what the session looks like to a human, with the exact
 * header underneath in small type for whoever is diffing against a log.
 */
function deviceRow(userAgent: string): EmailDetailRow {
  const described = describeUserAgent(userAgent);
  const raw = userAgent.trim();
  const showRaw = raw && raw !== described;
  return {
    label: "Device",
    value: escapeHtml(described),
    hint: showRaw
      ? escapeHtml(
          raw.length > RAW_USER_AGENT_MAX_CHARS
            ? `${raw.slice(0, RAW_USER_AGENT_MAX_CHARS - 3)}...`
            : raw,
        )
      : undefined,
  };
}

/**
 * Session details for a security notice, as rows rather than a finished block.
 *
 * Most of these templates already open with a panel of their own (which key,
 * which webhook, which schedule), and appending a second panel gave every one
 * of them two grey boxes in a row saying "here is some more data". Callers
 * spread these into their existing panel instead; `securityDetailsBlock`
 * below is for the ones that have no panel to spread into.
 */
function securityDetailRows(details: SecurityAlertDetails): EmailDetailRow[] {
  return [
    { label: "IP address", value: escapeHtml(details.ipAddress), mono: true },
    deviceRow(details.userAgent),
  ];
}

function securityDetailsBlock(details: SecurityAlertDetails): string {
  return emailDetailPanel(securityDetailRows(details));
}

/** The humanised device string for the plain-text part, which has to say the
 * same thing the HTML says. */
function textDevice(userAgent: string): string {
  return describeUserAgent(userAgent);
}

// The "if this wasn't you" aside shared by the account-change notices. Prose in
// a warning-accent note, no rhetorical question label.
function securityWarningBlock(): string {
  return emailNote(
    `If this wasn't you, change your password and review your active sessions right away, then email ${supportLink()}.`,
    "warn",
  );
}

// A support-address link inside note or paragraph copy.
function supportLink(): string {
  return emailLink(`mailto:${SUPPORT_EMAIL}`, SUPPORT_EMAIL);
}

/**
 * AUDIT-010: replaces every link, numeric code, and long token in an email
 * body with a [REDACTED ...] marker before it's ever written to
 * email_logs.redacted_preview -- so admin staff can see an email was sent
 * and roughly what it contained, but never a working password-reset link,
 * invite link, or 2FA code. Deliberately over-redacts (a plain 4+ digit
 * run, any URL, any long opaque string) rather than trying to enumerate
 * every current and future secret shape by name.
 */
export function redactEmailPreview(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, "[REDACTED LINK]")
    .replace(/\b\d{4,}\b/g, "[REDACTED CODE]")
    .replace(/\b[A-Za-z0-9_-]{20,}\b/g, "[REDACTED TOKEN]");
}

/**
 * redactEmailPreview applied to one run of text taken from markup.
 *
 * Character references are held out of the redaction because they are not
 * content: the hidden preheader filler is thirty repetitions of
 * `&#8199;&#65279;`, and the numeric-code rule turns every one of those into
 * `&#[REDACTED CODE];`, which is a visible mangling of a part of the message
 * that carries no secret at all.
 */
function redactHtmlText(text: string): string {
  return text
    .split(/(&#?[0-9A-Za-z]+;)/)
    .map((part, i) => (i % 2 === 1 ? part : redactEmailPreview(part)))
    .join("");
}

/**
 * The HTML counterpart of redactEmailPreview, applied to the exact document
 * nodemailer is handed before it is written to email_logs.redacted_html.
 *
 * Same policy, two passes, because one blanket regex over markup destroys it:
 * a URL match that begins inside an attribute value runs straight past the
 * closing quote and eats the rest of the tag, and the numeric rule fires on
 * `width="600"` and on every `border-radius: 999px`.
 *
 * Pass 1 replaces every http(s) href with an inert placeholder, so a working
 * reset, invite or verification link is never stored. Nothing visible changes:
 * an href is not rendered, and the sandboxed frame that displays this cannot
 * navigate anywhere anyway. `mailto:` is left alone, being an address the body
 * already prints in the clear.
 *
 * Pass 2 redacts text nodes and nothing else, which is exactly where a
 * one-time code (emailCodeBlock) and a copy-paste fallback URL
 * (emailFallbackLink) are actually readable. Tags are skipped whole, so the
 * inline colours, widths and styles that every mail client depends on survive
 * and the stored copy still renders like the message that was sent.
 *
 * `src` is deliberately not touched. It carries the deployment's own logo, not
 * a secret, and whether remote images are allowed to load is a decision for
 * the viewer, which blocks them by default.
 */
export function redactEmailHtml(html: string): string {
  const hrefsRedacted = html
    .replace(/(\shref\s*=\s*)("|')https?:\/\/[^"']*\2/gi, `$1$2#redacted$2`)
    .replace(/(\shref\s*=\s*)https?:\/\/[^\s>]*/gi, `$1"#redacted"`);
  // split() on a capturing group interleaves the separators, so odd indices
  // are tags and even indices are the text between them.
  return hrefsRedacted
    .split(/(<[^>]*>)/)
    .map((part, i) => (i % 2 === 1 ? part : redactHtmlText(part)))
    .join("");
}

const EMAIL_LOG_PREVIEW_MAX_CHARS = 500;

/**
 * Above this, the rendered copy is dropped rather than truncated. Half a
 * document is not a smaller document: it renders as broken markup, and a
 * viewer showing that would be back to presenting something that is not what
 * was sent. An honest "no rendered copy was kept" is the better outcome, and
 * no template in this file comes close to the ceiling.
 */
const EMAIL_LOG_HTML_MAX_CHARS = 100_000;

/**
 * What the relay (or nodemailer, before it reached one) said about a send.
 *
 * Every field is NULL on a row from before they existed, and most are NULL on
 * a success. They are what lets a rejection be traced: "550 5.7.0 Blocked by
 * SpamAssassin" is a verdict on one message's content, delivered at DATA, and
 * knowing which template it was and which stage refused it is the difference
 * between fixing the template and chasing the sender's DNS.
 */
interface EmailLogDelivery {
  /** The Message-ID the relay accepted the message under. Its own logs are
   *  searched by this. */
  messageId?: string | null;
  /** The numeric SMTP reply: 250 on a success, 550 on this rejection. */
  smtpCode?: number | null;
  /** The command that was refused: "DATA", "RCPT TO", "MAIL FROM", "AUTH". */
  smtpCommand?: string | null;
  /** The relay's reply text, whole. */
  smtpResponse?: string | null;
  /** nodemailer's own code: EAUTH, EENVELOPE, EMESSAGE, ETIMEDOUT, ... */
  errorCode?: string | null;
}

const SMTP_RESPONSE_MAX_CHARS = 2000;

/** The delivery fields nodemailer puts on an error it raised for a reply. */
function deliveryFromError(err: unknown): EmailLogDelivery {
  if (!err || typeof err !== "object") return {};
  const e = err as Record<string, unknown>;
  return {
    errorCode: typeof e.code === "string" ? e.code.slice(0, 64) : null,
    smtpCode:
      typeof e.responseCode === "number" && Number.isInteger(e.responseCode)
        ? e.responseCode
        : null,
    smtpCommand: typeof e.command === "string" ? e.command.slice(0, 32) : null,
    smtpResponse:
      typeof e.response === "string"
        ? e.response.slice(0, SMTP_RESPONSE_MAX_CHARS)
        : null,
  };
}

/** What a successful sendMail resolved with, which a test double may leave
 *  undefined. */
function deliveryFromInfo(info: unknown): EmailLogDelivery {
  if (!info || typeof info !== "object") return {};
  const i = info as Record<string, unknown>;
  const response =
    typeof i.response === "string"
      ? i.response.slice(0, SMTP_RESPONSE_MAX_CHARS)
      : null;
  const code = response ? /^\d{3}/.exec(response)?.[0] : undefined;
  return {
    messageId: typeof i.messageId === "string" ? i.messageId : null,
    smtpResponse: response,
    smtpCode: code ? Number.parseInt(code, 10) : null,
  };
}

/**
 * Best-effort write to email_logs (Admin > System > Email Logs). Never
 * throws -- a logging failure must never mask the real send outcome or
 * break a caller that only expects sendEmail() itself to fail. Lazily
 * imports the DB pool (instead of a top-level import) so this module,
 * which every email-sending code path already depends on, doesn't gain a
 * hard load-time dependency on DATABASE_URL being set -- see this
 * session's earlier fix for the identical problem in
 * lib/admin/staff-invites.ts's STAFF_INVITE_EXPIRY_DAYS.
 *
 * "Never throws" is not "never says anything". The catch used to be empty, so
 * a send that failed while the database was also down left no trace at all: no
 * log row and no line in the server log. It reports to the error log now.
 */
async function logEmailAttempt(params: {
  to: string;
  subject: string;
  text: string;
  /** The rendered document, exactly as handed to nodemailer. */
  html: string;
  status: "sent" | "failed" | "skipped_not_configured";
  error?: string;
  template?: string;
  fromAddress?: string;
  smtpHost?: string;
  delivery?: EmailLogDelivery;
}): Promise<void> {
  try {
    const { default: pool } = await import("@/lib/database/db");
    const redactedHtml = redactEmailHtml(params.html);
    const delivery = params.delivery ?? {};
    await pool.query(
      `INSERT INTO email_logs
         (recipient, subject, status, error_message, redacted_preview, redacted_html,
          template, from_address, smtp_host, smtp_code, smtp_command, smtp_response,
          error_code, message_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        params.to,
        params.subject,
        params.status,
        params.error ?? null,
        redactEmailPreview(params.text).slice(0, EMAIL_LOG_PREVIEW_MAX_CHARS),
        redactedHtml.length > EMAIL_LOG_HTML_MAX_CHARS ? null : redactedHtml,
        params.template?.slice(0, 64) ?? null,
        params.fromAddress?.slice(0, 255) ?? null,
        params.smtpHost?.slice(0, 255) || null,
        delivery.smtpCode ?? null,
        delivery.smtpCommand ?? null,
        delivery.smtpResponse ?? null,
        delivery.errorCode ?? null,
        delivery.messageId ?? null,
      ],
    );
  } catch (err) {
    logError("email", "could not write the email log row", err, {
      template: params.template,
      status: params.status,
    });
  }
}

/**
 * An error safe to print to the server log: the same message and stack with
 * the recipient's address taken out.
 *
 * nodemailer's messages quote the address they were refused ("all recipients
 * were rejected", "<user@x.test>: Recipient address rejected"), and the server
 * log is not the place for it. The same address is on the Email Logs row, in
 * the one place staff are meant to look. Only the addresses of this one
 * message are replaced, by name, so the scan stays linear.
 */
function withoutAddresses(
  err: unknown,
  addresses: (string | undefined)[],
): Error {
  const known = addresses.filter((a): a is string => !!a);
  const scrub = (text: string) =>
    known.reduce(
      (out, address) =>
        out.replace(new RegExp(escapeRegExp(address), "gi"), "[address]"),
      text,
    );
  const source = err instanceof Error ? err : new Error(String(err));
  const safe = new Error(scrub(source.message));
  safe.name = source.name;
  if (source.stack) safe.stack = scrub(source.stack);
  return safe;
}

/**
 * Plain-text equivalent of the footer's "Manage email preferences" link. The
 * HTML part has one for mail the recipient can opt out of, and a text part
 * that lacks it is a different message.
 */
async function textFooter(
  unsubscribeUrl: string | undefined,
  locale: Locale,
): Promise<string> {
  if (!unsubscribeUrl) return "";
  const t = await getTranslator(locale);
  return `\n\n--\n${t("email.layout.textFooter", { url: unsubscribeUrl })}`;
}

/**
 * The waits before a second and a third attempt.
 *
 * Every message used to get one try, so a relay restarting or greylisting at
 * the wrong second permanently lost a password reset or a sign-in warning,
 * and most callers had already told the user it was on its way.
 */
const SMTP_RETRY_DELAYS_MS = [500, 2000];

/**
 * No further attempt starts this long after the first one.
 *
 * nodemailer's own timeouts run to minutes, and some callers wait for this
 * promise, so three attempts against a host that hangs would otherwise triple
 * the longest a send could already take.
 */
const SMTP_RETRY_BUDGET_MS = 30_000;

/** nodemailer's codes for a connection that broke or never formed. */
const TRANSIENT_SMTP_ERROR_CODES = new Set([
  "ECONNECTION",
  "ETIMEDOUT",
  "ESOCKET",
]);

/**
 * Whether the same message could succeed if sent again in a moment.
 *
 * The relay's own reply decides when there is one, whatever code nodemailer
 * filed it under: 4xx is SMTP for "not now" and 5xx for "no". A 550 sent again
 * is another 550, and repeating rejected mail is what gets a sender blocked.
 */
function isTransientSmtpError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const { code, responseCode } = err as Record<string, unknown>;
  if (typeof responseCode === "number") {
    return responseCode >= 400 && responseCode < 500;
  }
  return typeof code === "string" && TRANSIENT_SMTP_ERROR_CODES.has(code);
}

/**
 * Runs one send with its retries and returns or throws the last outcome, so
 * sendEmail logs a single row per message and not one per attempt. A timeout
 * can mean the relay took the message and the reply was lost, so this can
 * deliver twice; a duplicate reset link costs far less than no reset link.
 */
async function withSmtpRetry<T>(send: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  for (let retries = 0; ; retries++) {
    try {
      return await send();
    } catch (err) {
      const delay = SMTP_RETRY_DELAYS_MS[retries];
      if (
        delay === undefined ||
        !isTransientSmtpError(err) ||
        Date.now() - startedAt >= SMTP_RETRY_BUDGET_MS
      ) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/**
 * Failed sends since the relay last delivered, per process; 0 while it is
 * healthy. The audit log records the turn, not every send: one row when the
 * first send fails after a good run, one when the first send succeeds after
 * failures. A failing relay would otherwise write a row per message, and a
 * healthy one never writes anything.
 */
const relay = globalSingleton("vulnradar.email.relay", () => ({
  failedSends: 0,
}));

/**
 * Whether a failed send says the relay is unwell. A recipient the relay
 * refused (EENVELOPE) or a message it refused (EMESSAGE) is that one message,
 * and treating it as an outage would flag a healthy relay every time somebody
 * mistyped an address.
 */
function indicatesRelayFailure(delivery: EmailLogDelivery): boolean {
  return (
    delivery.errorCode !== "EENVELOPE" && delivery.errorCode !== "EMESSAGE"
  );
}

// Both turns import the audit writer when they happen, not at load: it needs
// the database, which this module must not depend on eagerly (see
// logEmailAttempt). Best effort and off the send's path.
function noteRelaySuccess(): void {
  if (relay.failedSends === 0) return;
  const failedSends = relay.failedSends;
  relay.failedSends = 0;
  void import("@/lib/audit/record")
    .then((audit) =>
      audit.emitAuditEvent({
        event: "email.relay_recovered",
        metadata: { failedSends },
      }),
    )
    .catch(() => {});
}

function noteRelayFailure(
  delivery: EmailLogDelivery,
  template: string | undefined,
): void {
  if (!indicatesRelayFailure(delivery)) return;
  relay.failedSends += 1;
  if (relay.failedSends > 1) return;
  void import("@/lib/audit/record")
    .then((audit) =>
      audit.emitAuditEvent({
        event: "email.relay_failing",
        metadata: {
          template: template ?? "unnamed",
          smtpCode: delivery.smtpCode ?? undefined,
          errorCode: delivery.errorCode ?? undefined,
        },
      }),
    )
    .catch(() => {});
}

export async function sendEmail({
  to,
  subject,
  text,
  html,
  replyTo,
  skipLayout,
  unsubscribeToken,
  unsubscribeColumn,
  preheader,
  template,
  locale: builtIn,
}: SendEmailOptions) {
  const linkOrigin = secretLinkAppUrl();
  const locale =
    builtIn ??
    (skipLayout ? DEFAULT_LOCALE : await resolveRecipientLocale({ email: to }));
  const unsubscribeUrl = unsubscribeToken
    ? preferencesUrl(linkOrigin, unsubscribeToken)
    : undefined;

  // Built before the transporter check, not after, so the not-configured
  // branch logs the same rendered document it would have sent. On a
  // self-hosted instance with no SMTP, Admin > System > Email Logs is the only
  // place to see what a message actually looks like.
  const finalHtml = skipLayout
    ? html
    : await layout(html, locale, {
        unsubscribeUrl,
        preheader: preheader ?? derivePreheader(text),
        title: subject,
        template,
        column: unsubscribeColumn,
        recipient: to,
      });

  // Check if SMTP is configured
  if (!transporter) {
    // One line, and neither the address nor the subject in it. The old block
    // printed both, under a comment promising metadata only: a subject can
    // carry a name or an address, and the attempt is already on its Email Logs
    // row for anyone who needs to see it. The body never appears here either;
    // it can hold a reset link or a sign-in code.
    console.warn(
      `[email] SMTP is not configured, so a "${template ?? "unnamed"}" message was not sent. It is recorded in Admin > Email Logs.`,
    );

    // In development, just log and return successfully
    if (process.env.NODE_ENV !== "production") {
      await logEmailAttempt({
        to,
        subject,
        text,
        html: finalHtml,
        status: "skipped_not_configured",
        template,
      });
      return;
    }

    await logEmailAttempt({
      to,
      subject,
      text,
      html: finalHtml,
      status: "skipped_not_configured",
      error: "SMTP not configured",
      template,
    });
    throw new Error("Email service not configured");
  }

  // NOREPLY_EMAIL is registered as "From address on automated mail" and the
  // self-hosting docs tell operators to set it, but the From was built from
  // SMTP_FROM || SMTP_USER only, so the setting changed nothing and an
  // operator debugging an SPF rejection was looking at a field that was not in
  // the code path. It is honoured now, with two guards: an explicit SMTP_FROM
  // still wins, because relays like SES require an exact verified envelope
  // sender, and the setting is only used when it differs from the shipped
  // default (NOREPLY_EMAIL is that default). Without the second guard, a
  // self-hoster who never touched either field would start sending as
  // noreply@vulnradar.dev and fail their own SPF.
  const configuredNoReply = await getSetting("NOREPLY_EMAIL");
  const fromAddress =
    process.env.SMTP_FROM ||
    (configuredNoReply && configuredNoReply !== NOREPLY_EMAIL
      ? configuredNoReply
      : SMTP_FROM);
  const from = `"${APP_NAME}" <${fromAddress}>`;

  // Gmail and Yahoo's bulk sender rules want a one-click unsubscribe
  // (RFC 8058) on bulk and notification mail, and treat its absence as a spam
  // signal. A message gets one only when it names the preference column it
  // belongs to, and the link turns off that column and nothing else. Security
  // notices (new sign-in, password changed, 2FA) never get one: they carry no
  // token to begin with, see lib/notifications/notifications.ts. This comment
  // used to say exactly that while the code attached the header to every
  // message that had a token, and the link it pointed at unsubscribed the
  // reader from every category, security warnings included.
  //
  // There is deliberately no mailto: target. Nothing reads that mailbox, so
  // the "unsubscribe" it promised would have waited for a human who is not
  // looking for it, past the two days the bulk-sender rules allow.
  const headers =
    unsubscribeToken && unsubscribeColumn
      ? {
          "List-Unsubscribe": `<${unsubscribeApiUrl(linkOrigin, unsubscribeToken, unsubscribeColumn)}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }
      : undefined;

  const attempt = {
    to,
    subject,
    text,
    html: finalHtml,
    template,
    fromAddress,
    smtpHost: SMTP_HOST,
  };

  const finalText = skipLayout
    ? text
    : `${text}${await textFooter(unsubscribeUrl, locale)}`;

  try {
    const info: unknown = await withSmtpRetry(() =>
      transporter.sendMail({
        from,
        to,
        subject,
        text: finalText,
        html: finalHtml,
        replyTo,
        headers,
      }),
    );
    await logEmailAttempt({
      ...attempt,
      status: "sent",
      delivery: deliveryFromInfo(info),
    });
    noteRelaySuccess();
  } catch (err) {
    const delivery = deliveryFromError(err);
    noteRelayFailure(delivery, template);
    await logEmailAttempt({
      ...attempt,
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
      delivery,
    });
    // One line in the server log per failed send, on top of the Email Logs
    // row. Without it a relay outage was visible only to someone who thought
    // to open that panel, and a send whose row could not be written was
    // visible nowhere.
    logError("email", "send failed", withoutAddresses(err, [to, replyTo]), {
      template,
      smtpHost: SMTP_HOST || undefined,
      smtpCode: delivery.smtpCode,
      smtpCommand: delivery.smtpCommand,
      errorCode: delivery.errorCode,
    });
    throw err;
  }
}

/**
 * The preview line for a broadcast.
 *
 * A message that opens with a heading (every campaign template does) repeats
 * the subject there, so the first sentence of its text repeats what the inbox
 * already shows next to it. This starts after that heading when there is
 * anything after it. A message typed straight into the composer may open with
 * a paragraph instead, and that paragraph is the preview, so pass the HTML as
 * well and only a real leading heading is skipped. Taken from the plain text,
 * which has its entities decoded, so it is escaped exactly once on its way
 * into the hidden preheader.
 */
export function broadcastPreheader(text: string, html?: string): string {
  const opensWithHeading = html === undefined || /^\s*<h[1-6][\s>]/i.test(html);
  const paragraphs = text.split(/\n{2,}/);
  const body =
    opensWithHeading && paragraphs.length > 1
      ? paragraphs.slice(1).join("\n\n")
      : text;
  return derivePreheader(body);
}

/**
 * Where a staff email sends the reader in the admin panel.
 *
 * `support-tickets` is the id components/admin/nav.ts routes on. The contact
 * alert used to say `tab=support`, which the admin page does not know, so
 * every one of those links opened Overview and the `view` parameter was never
 * read. The admin page now also accepts the old id for mail already sent, but
 * new mail names the real one.
 */
function supportInboxUrl(view?: "contact"): string {
  const base = `${APP_URL}${ROUTES.ADMIN}?tab=support-tickets`;
  return view ? `${base}&view=${view}` : base;
}

/**
 * The staff notification for a contact-form submission, and nothing of the
 * submission itself.
 *
 * This used to be the submission forwarded: the sender's subject became ours,
 * their message was quoted whole, and their address was set as Reply-To, all
 * on mail sent from our own sender to our own mailbox. The contact form needs
 * no account, so what was being forwarded was whatever a stranger or a bot
 * typed. Spam filters scored it as our mail. A Reply-To at a free mail
 * provider on a message from a different domain is a rule of its own
 * (SpamAssassin's FREEMAIL_FORGED_REPLYTO), and it matched every legitimate
 * submission before the content was even read.
 *
 * Every submission is already stored before any mail is attempted, so this
 * only points at the row: an id, one of our own category labels, and a link to
 * the admin contact inbox where the message is read and answered.
 */
export function contactEmail(input: {
  submissionId: number;
  category: string;
}) {
  const category = escapeHtml(input.category);
  const inboxUrl = supportInboxUrl("contact");

  return {
    template: "contact",
    preheader: "Open the contact inbox to read it.",
    subject: `New contact submission #${input.submissionId} (${input.category})`,
    text: `New contact submission #${input.submissionId} (${input.category}).\n\nOpen the contact inbox to read it: ${inboxUrl}`,
    html: `
      ${emailHeading("New contact submission")}
      ${emailLead(`Submission #${input.submissionId} came in through the contact form, filed under ${category}.`)}
      ${emailButton(inboxUrl, "Open the contact inbox")}
      ${emailNote("The sender's name, address and message are in the inbox, not in this email.")}
    `,
  };
}

/**
 * The receipt sent to whoever filled in the contact form.
 *
 * It goes to an address nobody has verified, so it says nothing the sender
 * typed except a category from our own fixed list. There is no greeting
 * either: a name field that reads "Claim your payout at example.tld/x" was
 * being delivered from our domain to a stranger's inbox as "Hi Claim your
 * payout at example.tld/x".
 */
export function contactConfirmationEmail(input: { category: string }) {
  const category = escapeHtml(input.category);
  const responseTime = /^security\b/i.test(input.category)
    ? `We acknowledge security reports within ${pluralize(SECURITY_ACK_HOURS, "hour")}.`
    : "We usually reply within 24 to 48 hours.";
  // There is no inbound mail handling, so a reply was never going to land on
  // any thread: it went to the no-reply sender. Reply-To sends it to a mailbox
  // someone reads, and the copy promises only that.
  const followUp =
    "To add anything, reply to this email and it reaches our support inbox.";

  return {
    template: "contactConfirmation",
    replyTo: SUPPORT_EMAIL,
    preheader: responseTime,
    subject: "We got your message",
    text: `Thanks for contacting ${APP_NAME}. Your ${input.category.toLowerCase()} request is in our queue.\n\n${responseTime} ${followUp}\n\n- ${APP_NAME} Support`,
    html: `
      ${emailHeading("We got your message")}
      ${emailLead(`Thanks for reaching out. Your ${category.toLowerCase()} request is in our queue.`)}
      ${emailDetailPanel([
        { label: "Request type", value: category },
        {
          label: "Status",
          value: "In review",
          accent: "ok",
        },
      ])}
      ${emailParagraph(`${responseTime} ${followUp}`)}
    `,
  };
}

/**
 * The first template written in the reader's language (lib/i18n/README.md).
 *
 * The pattern for the rest: take the recipient's locale, build a translator
 * for it, and keep the link, the product name and anything else the reader
 * has to match exactly out of the translation. Async because the messages are
 * loaded, not compiled in.
 */
export async function emailVerificationEmail(
  name: string,
  verifyLink: string,
  // Required: a default here is how a caller forgets to look the recipient up.
  locale: Locale,
  // EMAIL_VERIFICATION_HOURS is admin-editable, and the copy has to say what
  // the link's real lifetime is. The default matches an untouched install.
  hours: number = CONFIG_EMAIL_VERIFICATION_HOURS,
) {
  const t = await getTranslator(locale);
  // This goes to an address nobody has verified yet, so it prints the name
  // only when it is plainly a name. One that carries a link, an address or a
  // phone-number-sized run of digits is left out, and the mail simply has no
  // greeting: the heading, the button and the expiry say everything it needs
  // to. See lib/email/safe-name.ts for what is refused and why.
  const who = safeDisplayName(name);
  const lead = who ? t("email.verify.lead", { name: who, app: APP_NAME }) : "";
  const expiry = t("email.verify.expiry", { hours });
  return {
    template: "emailVerification",
    locale,
    preheader: t("email.verify.preheader", { hours }),
    subject: t("email.verify.subject", { app: APP_NAME }),
    text: `${lead ? `${lead}\n\n` : ""}${t("email.verify.textIntro", { app: APP_NAME })}\n${verifyLink}\n\n${expiry}\n\n${t("email.verify.ignore")}`,
    html: `
      ${emailHeading(t("email.verify.heading"))}
      ${lead ? emailLead(escapeHtml(lead)) : ""}
      ${emailButton(verifyLink, t("email.verify.button"))}
      ${emailNote(expiry)}
      ${emailParagraph(t("email.verify.ignore"))}
      ${emailFallbackLink(verifyLink, t("email.layout.fallbackLink"))}
    `,
  };
}

/**
 * Sent when someone posts an already-registered address to signup.
 *
 * Signup used to answer 409 for a registered address and 200 for an
 * unregistered one, which is a free account-enumeration oracle: one request
 * per address tells an attacker which of a scraped list has accounts here, and
 * for a security-tools vendor the membership list itself is the interesting
 * output. Every other auth route already refuses to leak this (login returns
 * one generic 401 for both wrong-user and wrong-password, forgot-password
 * always says "if an account exists"), so signup now returns the same 200 and
 * the real disambiguation happens here, in an inbox only the address owner can
 * read (AUDIT-012#auth-09).
 *
 * This mail must always be sent on that path. A 200 with no mail would leave a
 * real person who forgot they had an account waiting for a verification link
 * that never arrives.
 */
export function signupAttemptOnExistingAccountEmail(
  name: string,
  loginLink: string,
  resetLink: string,
) {
  const safeName = escapeHtml(name);
  const greeting = name ? `Hi ${name}, ` : "";
  const safeGreeting = safeName ? `Hi ${safeName}, ` : "";
  // Same scheme guard teamInviteEmail uses. The signup route builds both links
  // from secretLinkAppUrl(), which reads only the process environment, but a
  // template that renders an href must never assume its caller.
  const safeLoginLink = /^https?:\/\//i.test(loginLink)
    ? loginLink
    : "#invalid";
  const safeResetLink = /^https?:\/\//i.test(resetLink)
    ? resetLink
    : "#invalid";
  return {
    template: "signupAttemptOnExistingAccount",
    preheader:
      "Nothing was created and nothing changed. Sign in, or reset the password.",
    subject: `Someone tried to sign up with your ${APP_NAME} email`,
    text: `${greeting}someone just tried to create a ${APP_NAME} account with this email address. You already have one, so nothing was created and nothing changed.\n\nIf that was you, sign in instead:\n${loginLink}\n\nIf you don't remember your password, reset it:\n${resetLink}\n\nIf it wasn't you, you can ignore this email. Your account is untouched and whoever submitted the form was not told whether this address is registered.`,
    html: `
      ${emailHeading("You already have an account")}
      ${emailLead(`${safeGreeting}someone just tried to create a ${APP_NAME} account with this email address. You already have one, so nothing was created and nothing changed.`)}
      ${emailButton(safeLoginLink, "Sign in instead")}
      ${emailParagraph(
        `Forgot your password? ${emailLink(safeResetLink, "Reset it here")}.`,
      )}
      ${emailNote(
        "If it wasn't you, you can ignore this email. Your account is untouched, and whoever submitted the form was not told whether this address is registered.",
      )}
      ${emailFallbackLink(safeLoginLink)}
    `,
  };
}

/**
 * Mailed to an address another signed-in account asked to move to. The
 * profile route answers that request exactly as it answers one for a free
 * address, so this mail, which only the address's owner can read, is the
 * only place the difference shows. It names nobody: the requester's name,
 * address and IP stay out, or the notice would hand over the account it
 * protects.
 */
export function addressInUseNoticeEmail() {
  const body = `Someone tried to use this address for another ${APP_NAME} account. Nothing changed. If it was you, sign in to the account that already uses it.`;
  return {
    template: "addressInUseNotice",
    preheader: "Your account is untouched and no link was sent.",
    subject: `Someone tried to use this address on ${APP_NAME}`,
    text: body,
    html: `
      ${emailHeading("This address is already in use")}
      ${emailLead(escapeHtml(body))}
    `,
  };
}

export function passwordResetEmail(
  resetLink: string,
  // PASSWORD_RESET_HOURS is admin-editable. Same reasoning as the code and
  // invite templates: mail that states a window the link does not have is
  // worse than mail that states none.
  hours: number = CONFIG_PASSWORD_RESET_HOURS,
) {
  const window = pluralize(hours, "hour");
  return {
    template: "passwordReset",
    preheader: `The link works for ${window}. Ignore this and your current password stays.`,
    subject: `Reset your ${APP_NAME} password`,
    text: `Someone asked to reset the password for your ${APP_NAME} account.\n\nChoose a new password here:\n${resetLink}\n\nThe link works for ${window}, then it stops working. If you didn't request this, you can ignore this email and your current password stays the same.`,
    html: `
      ${emailHeading("Reset your password")}
      ${emailLead(`Someone asked to reset the password for your ${APP_NAME} account. If that was you, set a new one below.`)}
      ${emailButton(resetLink, "Choose a new password")}
      ${emailNote(
        `The link works for ${window}, then it stops working. If you didn't request this, you can ignore this email and your current password stays the same.`,
        "warn",
      )}
      ${emailFallbackLink(resetLink)}
    `,
  };
}

export function passwordChangedEmail(
  hasTwoFactor: boolean,
  details: SecurityAlertDetails,
) {
  const securityInfo = hasTwoFactor
    ? "Two-factor authentication is on, so you'll enter your authenticator code the next time you sign in."
    : "Every active session was signed out. Sign in again with your new password.";

  return {
    template: "passwordChanged",
    preheader: securityInfo,
    subject: `Your ${APP_NAME} password was changed`,
    text: `The password for your ${APP_NAME} account was just changed.\n\n${securityInfo}\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away, then email ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading("Your password was changed")}
      ${emailLead(`The password for your ${APP_NAME} account was just changed.`)}
      ${emailNote(securityInfo)}
      ${securityDetailsBlock(details)}
      ${securityWarningBlock()}
    `,
  };
}

export function teamInviteEmail(
  teamName: string,
  inviteLink: string,
  invitedBy: string,
  // TEAM_INVITE_EXPIRY_DAYS is admin-editable and the caller has already
  // resolved it for the INSERT, so the copy has to be told what the window
  // actually is: hardcoding "7 days" meant an operator who lengthened it to
  // 30 shipped mail telling recipients to discard a still-live invite. The
  // shipped default is the fallback so a caller that has not been updated
  // still matches a default install.
  expiryDays: number = CONFIG_TEAM_INVITE_EXPIRY_DAYS,
) {
  // Both names are typed by the sender and the invitee's address has been
  // verified by nobody, so a team called "Claim your payout at example.tld/x"
  // would otherwise open the subject line of a message from our domain. A name
  // that carries a link, an address or a long run of digits is not printed;
  // the copy falls back to wording that needs no name.
  const team = safeDisplayName(teamName);
  const inviter = safeDisplayName(invitedBy);
  const who = inviter || "Someone";
  const safeInviteLink = /^https?:\/\//i.test(inviteLink)
    ? inviteLink
    : "#invalid";
  const window = `${expiryDays} ${expiryDays === 1 ? "day" : "days"}`;
  const expiryCopy = `The invite expires in ${expiryDays} ${expiryDays === 1 ? "day" : "days"}. If you weren't expecting it, you can ignore this email.`;
  return {
    template: "teamInvite",
    preheader: `${inviter ? `Invited by ${inviter}. ` : ""}The link expires in ${window}.`,
    subject: team
      ? `Join ${team} on ${APP_NAME}`
      : `You were invited to a team on ${APP_NAME}`,
    text: `${who} invited you to join ${team ? `the team "${team}"` : "a team"} on ${APP_NAME}. Accepting shares scans, history, and reports across everyone on the team.\n\nAccept the invitation:\n${inviteLink}\n\n${expiryCopy}`,
    html: `
      ${emailHeading(team ? `Join ${escapeHtml(team)} on ${APP_NAME}` : `Join a team on ${APP_NAME}`)}
      ${emailLead(`${emailStrong(escapeHtml(who))} invited you to their team. Accepting shares scans, history, and reports across everyone on it.`)}
      ${emailButton(safeInviteLink, "Accept invitation")}
      ${emailNote(expiryCopy)}
      ${emailFallbackLink(inviteLink)}
    `,
  };
}

export function staffInviteEmail(
  roleLabel: string,
  inviteLink: string,
  invitedBy: string,
) {
  const safeRoleLabel = escapeHtml(roleLabel);
  const safeInvitedBy = escapeHtml(invitedBy);
  const safeInviteLink = /^https?:\/\//i.test(inviteLink)
    ? inviteLink
    : "#invalid";
  return {
    template: "staffInvite",
    preheader: `Invited by ${invitedBy} as ${roleLabel}. Expires in ${STAFF_INVITE_EXPIRY_DAYS} days.`,
    subject: `Join the ${APP_NAME} team as ${roleLabel}`,
    text: `${invitedBy} invited you to join the ${APP_NAME} staff as ${roleLabel}.\n\nAccept the invitation:\n${inviteLink}\n\nThe invite expires in ${STAFF_INVITE_EXPIRY_DAYS} days. If you weren't expecting it, you can ignore this email.`,
    html: `
      ${emailHeading(`Join the ${APP_NAME} team`)}
      ${emailLead(`${emailStrong(safeInvitedBy)} invited you to join the ${APP_NAME} staff as ${safeRoleLabel}.`)}
      ${emailButton(safeInviteLink, "Accept invitation")}
      ${emailNote(
        `The invite expires in ${STAFF_INVITE_EXPIRY_DAYS} days. If you weren't expecting it, you can ignore this email.`,
        "warn",
      )}
      ${emailFallbackLink(inviteLink)}
    `,
  };
}

export function profileNameChangedEmail(
  oldName: string,
  newName: string,
  details: SecurityAlertDetails,
) {
  return {
    template: "profileNameChanged",
    preheader: sentence(`${oldName} is now ${newName}`),
    subject: `Your ${APP_NAME} account name was changed`,
    text: `The name on your ${APP_NAME} account was just updated.\n\nPrevious name: ${oldName}\nNew name: ${newName}\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away.`,
    html: `
      ${emailHeading("Your account name was changed")}
      ${emailLead(`The name on your ${APP_NAME} account was just updated.`)}
      ${emailDetailPanel([
        { label: "Previous name", value: escapeHtml(oldName) },
        {
          label: "New name",
          value: escapeHtml(newName),
          accent: "ok",
        },
        ...securityDetailRows(details),
      ])}
      ${securityWarningBlock()}
    `,
  };
}

export function profileEmailChangedEmail(
  oldEmail: string,
  newEmail: string,
  details: SecurityAlertDetails,
) {
  return {
    template: "profileEmailChanged",
    preheader: sentence(`${oldEmail} is now ${newEmail}`),
    subject: `Your ${APP_NAME} account email was changed`,
    text: `The email address on your ${APP_NAME} account was just updated.\n\nPrevious email: ${oldEmail}\nNew email: ${newEmail}\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away.`,
    html: `
      ${emailHeading("Your account email was changed")}
      ${emailLead(`The email address on your ${APP_NAME} account was just updated.`)}
      ${emailDetailPanel([
        { label: "Previous email", value: escapeHtml(oldEmail) },
        {
          label: "New email",
          value: escapeHtml(newEmail),
          accent: "ok",
        },
        ...securityDetailRows(details),
      ])}
      ${securityWarningBlock()}
    `,
  };
}

export function profilePasswordChangedEmail(details: SecurityAlertDetails) {
  return {
    template: "profilePasswordChanged",
    preheader: `Changed from ${details.ipAddress}. Review your sessions if that wasn't you.`,
    subject: `Your ${APP_NAME} password was changed`,
    text: `The password for your ${APP_NAME} account was just updated.\n\nSigned in on a shared device recently? Review your active sessions in profile settings and sign out anything you don't recognize.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away.`,
    html: `
      ${emailHeading("Your password was changed")}
      ${emailLead(`The password for your ${APP_NAME} account was just updated.`)}
      ${emailNote(
        "Signed in on a shared device recently? Review your active sessions in profile settings and sign out anything you don't recognize.",
      )}
      ${securityDetailsBlock(details)}
      ${securityWarningBlock()}
    `,
  };
}

export function twoFactorEnabledEmail(details: SecurityAlertDetails) {
  return {
    template: "twoFactorEnabled",
    preheader:
      "Sign-in now asks for an authenticator code. Keep your backup codes safe.",
    subject: `Two-factor authentication is on for your ${APP_NAME} account`,
    text: `Two-factor authentication was just turned on for your ${APP_NAME} account. From now on you'll enter a code from your authenticator app each time you sign in.\n\nKeep your backup codes somewhere safe. They're the way back in if you lose access to your authenticator app.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away.`,
    html: `
      ${emailHeading("Two-factor authentication is on")}
      ${emailLead(`Two-factor authentication was just turned on for your ${APP_NAME} account. From now on you'll enter a code from your authenticator app each time you sign in.`)}
      ${emailNote(
        "Keep your backup codes somewhere safe. They're the way back in if you lose access to your authenticator app.",
      )}
      ${securityDetailsBlock(details)}
      ${securityWarningBlock()}
    `,
  };
}

export function twoFactorDisabledEmail(details: SecurityAlertDetails) {
  return {
    template: "twoFactorDisabled",
    preheader:
      "Sign-in no longer asks for a code. You can turn it back on at any time.",
    subject: `Two-factor authentication is off for your ${APP_NAME} account`,
    text: `Two-factor authentication was just turned off for your ${APP_NAME} account. Signing in no longer asks for an authenticator code.\n\nTwo-factor authentication is one of the best defenses against a stolen password. You can turn it back on anytime in your security settings.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away.`,
    html: `
      ${emailHeading("Two-factor authentication is off")}
      ${emailLead(`Two-factor authentication was just turned off for your ${APP_NAME} account. Signing in no longer asks for an authenticator code.`)}
      ${emailParagraph(
        "Two-factor authentication is one of the best defenses against a stolen password. You can turn it back on anytime in your security settings.",
      )}
      ${securityDetailsBlock(details)}
      ${securityWarningBlock()}
    `,
  };
}

export function backupCodesRegeneratedEmail(details: SecurityAlertDetails) {
  return {
    template: "backupCodesRegenerated",
    preheader:
      "The old codes stopped working the moment the new set was generated.",
    subject: `Your ${APP_NAME} backup codes were regenerated`,
    text: `A new set of two-factor backup codes was just generated for your ${APP_NAME} account.\n\nYour old backup codes no longer work. Save the new ones somewhere safe, like a password manager.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away.`,
    html: `
      ${emailHeading("Your backup codes were regenerated")}
      ${emailLead(`A new set of two-factor backup codes was just generated for your ${APP_NAME} account.`)}
      ${emailParagraph(
        "Your old backup codes no longer work. Save the new ones somewhere safe, like a password manager.",
      )}
      ${securityDetailsBlock(details)}
      ${securityWarningBlock()}
    `,
  };
}

/**
 * The one code a support agent can issue to an account that has lost its
 * authenticator. It goes to the account's own verified address and nowhere
 * else, so the staff member who issued it never sees it: the proof of
 * ownership is the mailbox, exactly as it is for a password reset, with the
 * staff decision on top.
 */
export function twoFactorRecoveryCodeEmail(code: string, issuedBy: string) {
  const safeIssuedBy = escapeHtml(issuedBy);
  return {
    template: "twoFactorRecoveryCode",
    preheader:
      "Use it once at the two-factor prompt, then generate a fresh set of backup codes.",
    subject: `Your ${APP_NAME} two-factor recovery code`,
    text: `${issuedBy} issued a one-time two-factor recovery code for your ${APP_NAME} account, because you asked for help getting back in.\n\nYour recovery code is ${code}\n\nSign in with your password as usual. At the two-factor prompt, choose "Use a backup code" and enter this one. It works once, and any backup codes you had before it no longer work.\n\nAs soon as you are back in, go to Profile > Security and generate a new set of backup codes, and re-enrol your authenticator app.\n\nIf you did not ask for this, your account may be targeted: change your password and contact ${SUPPORT_EMAIL} right away.`,
    html: `
      ${emailHeading("Your two-factor recovery code")}
      ${emailLead(`${emailStrong(safeIssuedBy)} issued a one-time recovery code for your ${APP_NAME} account, because you asked for help getting back in.`)}
      ${emailCodeBlock(code, "Works once")}
      ${emailParagraph(
        'Sign in with your password as usual. At the two-factor prompt, choose "Use a backup code" and enter this one. It works once, and any backup codes you had before it no longer work.',
      )}
      ${emailParagraph(
        "As soon as you are back in, go to Profile &gt; Security, generate a new set of backup codes, and re-enrol your authenticator app.",
      )}
      ${emailNote(
        `If you did not ask for this, your account may be targeted: change your password and contact ${SUPPORT_EMAIL} right away.`,
        "warn",
      )}
    `,
  };
}

// API Key emails
export function apiKeyCreatedEmail(
  keyName: string,
  keyPrefix: string,
  details: SecurityAlertDetails,
) {
  const safeName = escapeHtml(keyName);
  return {
    template: "apiKeyCreated",
    // No key name or prefix here: the preheader is what a lock screen shows,
    // and a name like "prod-payments-writer" says more than it should there.
    preheader: "A new API key can now call the API on your behalf.",
    subject: `A new API key was created on your ${APP_NAME} account`,
    text: `A new API key "${keyName}" was just added to your ${APP_NAME} account.\n\nKey prefix: ${keyPrefix}...\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf you didn't create this key, revoke it from your API settings and email ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading("A new API key was created")}
      ${emailLead(`A new API key was just added to your ${APP_NAME} account.`)}
      ${emailDetailPanel([
        { label: "Key name", value: safeName },
        {
          label: "Key prefix",
          value: `${escapeHtml(keyPrefix)}...`,
          mono: true,
          accent: "brand",
        },
        ...securityDetailRows(details),
      ])}
      ${emailNote(
        `If you didn't create this key, revoke it from your API settings and email ${supportLink()}.`,
        "warn",
      )}
    `,
  };
}

export function apiKeyDeletedEmail(
  keyName: string,
  details: SecurityAlertDetails,
) {
  const safeName = escapeHtml(keyName);
  return {
    template: "apiKeyDeleted",
    preheader: `${keyName} can no longer authenticate. Requests using it now fail.`,
    subject: `An API key was revoked on your ${APP_NAME} account`,
    text: `The API key "${keyName}" was just revoked on your ${APP_NAME} account. It can no longer be used to authenticate API requests.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf you didn't revoke this key, someone may have access to your account. Change your password and email ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading("An API key was revoked")}
      ${emailLead(`The API key "${safeName}" was just revoked on your ${APP_NAME} account. It can no longer be used to authenticate API requests.`)}
      ${emailDetailPanel([
        { label: "Key name", value: safeName },
        { label: "Status", value: "Revoked", accent: "bad" },
        ...securityDetailRows(details),
      ])}
      ${emailNote(
        `If you didn't revoke this key, someone may have access to your account. Change your password and email ${supportLink()}.`,
        "bad",
      )}
    `,
  };
}

// Webhook emails

/**
 * A webhook endpoint as its owner can recognise it without being able to use
 * it: host and at most the first two path segments, the rest elided, no
 * query string.
 *
 * For Discord, Slack and most incoming webhooks the URL IS the credential, so
 * printing it whole put a working secret into an inbox, where mail is
 * forwarded, archived and indexed. webhookSecretRotatedEmail already never
 * prints the signing secret for the same reason.
 */
export function maskedWebhookEndpoint(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "(unreadable URL)";
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  const shown = segments.slice(
    0,
    Math.min(2, Math.max(0, segments.length - 1)),
  );
  const hidden = segments.length > shown.length || parsed.search !== "";
  const path = shown.length > 0 ? `/${shown.join("/")}` : "";
  return `${parsed.host}${path}${hidden ? "/\u2026" : ""}`;
}

export function webhookCreatedEmail(
  webhookName: string,
  webhookUrl: string,
  webhookType: string,
  details: SecurityAlertDetails,
) {
  const safeName = escapeHtml(webhookName);
  const safeType = escapeHtml(webhookType);
  return {
    template: "webhookCreated",
    preheader: `${webhookName} (${webhookType}) will receive scan events from now on.`,
    subject: `A webhook was created on your ${APP_NAME} account`,
    text: `A new ${webhookType} webhook "${webhookName}" was just added to your ${APP_NAME} account.\n\nEndpoint: ${maskedWebhookEndpoint(webhookUrl)}\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf you didn't create this webhook, delete it from your webhook settings.`,
    html: `
      ${emailHeading("A webhook was created")}
      ${emailLead(`A new webhook was just added to your ${APP_NAME} account.`)}
      ${emailDetailPanel([
        { label: "Webhook name", value: safeName },
        { label: "Type", value: safeType, accent: "brand" },
        {
          label: "Endpoint",
          value: escapeHtml(maskedWebhookEndpoint(webhookUrl)),
          mono: true,
        },
        ...securityDetailRows(details),
      ])}
      ${emailNote(
        "If you didn't create this webhook, delete it from your webhook settings.",
        "warn",
      )}
    `,
  };
}

export function webhookDeletedEmail(
  webhookName: string,
  details: SecurityAlertDetails,
) {
  const safeName = escapeHtml(webhookName);
  return {
    template: "webhookDeleted",
    preheader: `${webhookName} will not receive scan events any more.`,
    subject: `A webhook was deleted from your ${APP_NAME} account`,
    text: `The webhook "${webhookName}" was just removed from your ${APP_NAME} account. It will no longer receive scan events.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf you didn't delete this webhook, review your account activity and change your password.`,
    html: `
      ${emailHeading("A webhook was deleted")}
      ${emailLead(`The webhook "${safeName}" was just removed from your ${APP_NAME} account. It will no longer receive scan events.`)}
      ${emailDetailPanel([
        { label: "Webhook name", value: safeName },
        { label: "Status", value: "Deleted", accent: "bad" },
        ...securityDetailRows(details),
      ])}
      ${emailNote(
        "If you didn't delete this webhook, review your account activity and change your password.",
        "warn",
      )}
    `,
  };
}

/**
 * A webhook that was edited, as its owner needs to hear it. The quietest way
 * to take scan results out of an account is to repoint a webhook, so an edit
 * to where it goes, what it receives or whether it is live is mailed to the
 * creator even when a teammate made it. A rename is not.
 */
export function webhookModifiedEmail(
  webhookName: string,
  changes: string[],
  webhookUrl: string,
  details: SecurityAlertDetails & { byTeammate?: boolean },
) {
  const safeName = escapeHtml(webhookName);
  const endpoint = maskedWebhookEndpoint(webhookUrl);
  const changed = changes.join(", ");
  const who = details.byTeammate
    ? "A teammate with access to this webhook"
    : "Someone signed in to your account";
  return {
    template: "webhookModified",
    preheader: `${webhookName}: ${changed} changed.`,
    subject: `A webhook was changed on your ${APP_NAME} account`,
    text: `${who} just changed the webhook "${webhookName}" on your ${APP_NAME} account.\n\nChanged: ${changed}\nEndpoint: ${endpoint}\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you or someone you trust, delete the webhook from your webhook settings and rotate its signing secret.`,
    html: `
      ${emailHeading("A webhook was changed")}
      ${emailLead(`${who} just changed the webhook "${safeName}" on your ${APP_NAME} account.`)}
      ${emailDetailPanel([
        { label: "Webhook name", value: safeName },
        { label: "Changed", value: escapeHtml(changed), accent: "warn" },
        { label: "Endpoint", value: escapeHtml(endpoint), mono: true },
        ...securityDetailRows(details),
      ])}
      ${emailNote(
        "If this wasn't you or someone you trust, delete the webhook from your webhook settings and rotate its signing secret.",
        "warn",
      )}
    `,
  };
}

interface WebhookFailureDetails {
  firstStatus: number | null;
  retryStatus: number | null;
  manageUrl: string;
  /** The scan was a teammate's, reaching a team webhook this person created. */
  teammateScan?: boolean;
  /** False when the first answer was one a second try cannot change, so there
   *  was no retry to report. Absent means there was one. */
  retried?: boolean;
  /** Failed deliveries in a row after which the webhook pauses itself. */
  pauseAfter?: number;
  /** The webhook was paused by this failure (the endpoint said 410 Gone). */
  paused?: boolean;
}

function statusLabel(status: number | null): string {
  return status === null ? "no response / network error" : `HTTP ${status}`;
}

export function webhookDeliveryFailedEmail(
  webhookUrl: string,
  details: WebhookFailureDetails,
) {
  const endpoint = maskedWebhookEndpoint(webhookUrl);
  const safeUrl = escapeHtml(endpoint);
  const firstLabel = statusLabel(details.firstStatus);
  const retryLabel = statusLabel(details.retryStatus);
  const retried = details.retried !== false;
  const attempts = retried
    ? "Both the initial attempt and the retry failed."
    : `The endpoint answered ${firstLabel}, which a retry would not change, so none was made.`;
  const lead = details.teammateScan
    ? `A teammate's scan finished, but ${APP_NAME} couldn't deliver the result to the team webhook you created. ${attempts}`
    : `A scan finished, but ${APP_NAME} couldn't deliver the result to your webhook. ${attempts}`;
  const aftermath = details.paused
    ? `${APP_NAME} paused this webhook because the endpoint says it is gone (HTTP 410). Resume it from your webhook settings once the endpoint is back.`
    : details.pauseAfter
      ? `This is the only email you will get until a delivery succeeds. After ${details.pauseAfter} failed deliveries in a row ${APP_NAME} pauses the webhook, and your webhook settings show it as paused. Check that your endpoint is reachable and returns a 2xx status.`
      : "The webhook is still active, so future scans will keep trying to deliver to it. Check that your endpoint is reachable and returns a 2xx status, or pause it until it's fixed.";
  return {
    template: "webhookDeliveryFailed",
    preheader: retried
      ? `${firstLabel} on the first attempt, ${retryLabel} on the retry.`
      : `${firstLabel}, so ${APP_NAME} did not retry.`,
    subject: `${APP_NAME} couldn't deliver a scan to your webhook`,
    text: `${lead}\n\nWebhook: ${endpoint}\nFirst attempt: ${firstLabel}${retried ? `\nRetry: ${retryLabel}` : ""}\n\n${aftermath} Manage it at ${details.manageUrl}`,
    html: `
      ${emailHeading("Webhook delivery failed")}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: "Webhook", value: safeUrl, mono: true },
        {
          label: "First attempt",
          value: firstLabel,
          accent: "warn",
        },
        ...(retried
          ? [
              {
                label: "Retry",
                value: retryLabel,
                accent: "warn" as const,
              },
            ]
          : []),
      ])}
      ${emailNote(aftermath, "warn")}
      ${emailButton(details.manageUrl, "Manage webhooks")}
    `,
  };
}

// Scheduled scan emails
export function scheduleCreatedEmail(
  url: string,
  frequency: string,
  details: SecurityAlertDetails,
) {
  const safeUrl = escapeHtml(url);
  const safeFrequency = escapeHtml(frequency);
  const frequencyLabel =
    safeFrequency.charAt(0).toUpperCase() + safeFrequency.slice(1);
  return {
    template: "scheduleCreated",
    preheader: `${frequencyLabel} scans of ${url}, starting from the next run.`,
    subject: `Scheduled scan created for ${hostOf(url)}`,
    text: `A new recurring scan of ${url} was just added to your ${APP_NAME} account, running ${frequency}.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf you didn't set this up, delete it from your profile.`,
    html: `
      ${emailHeading("Scheduled scan created")}
      ${emailLead(`A new recurring scan was just added to your ${APP_NAME} account.`)}
      ${emailDetailPanel([
        {
          label: "Target",
          value: safeUrl,
          mono: true,
          accent: "brand",
        },
        { label: "Frequency", value: frequencyLabel },
        ...securityDetailRows(details),
      ])}
      ${emailNote(
        "If you didn't set this up, delete it from your profile.",
        "warn",
      )}
    `,
  };
}

export function scheduleDeletedEmail(
  url: string,
  details: SecurityAlertDetails,
) {
  const safeUrl = escapeHtml(url);
  return {
    template: "scheduleDeleted",
    preheader: `No more automatic scans of ${url}.`,
    subject: `Scheduled scan deleted for ${hostOf(url)}`,
    text: `The recurring scan of ${url} was just removed from your ${APP_NAME} account.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf you didn't remove it, review your account activity and change your password.`,
    html: `
      ${emailHeading("Scheduled scan deleted")}
      ${emailLead(`A recurring scan was just removed from your ${APP_NAME} account.`)}
      ${emailDetailPanel([
        {
          label: "Target",
          value: safeUrl,
          mono: true,
          accent: "brand",
        },
        { label: "Status", value: "Deleted", accent: "bad" },
        ...securityDetailRows(details),
      ])}
      ${emailNote(
        "If you didn't remove it, review your account activity and change your password.",
        "warn",
      )}
    `,
  };
}

/**
 * Sent by the scheduled-scans worker (lib/scanner/scheduled-scans-worker.ts)
 * when it disables a schedule because its target now fails the SSRF /
 * safe-target check (validateScanTarget) -- e.g. DNS now resolves to a
 * private IP, or the host is otherwise blocked. Unlike a transient scan
 * failure (network blip, timeout), this condition won't clear on its own
 * next run, so the schedule stops firing silently otherwise. No
 * `SecurityAlertDetails` (IP/device) here: there is no request to attribute
 * this to, it was raised by the background worker.
 */
export function scheduleDisabledEmail(url: string, reason: string) {
  const safeUrl = escapeHtml(url);
  const safeReason = escapeHtml(reason);
  return {
    template: "scheduleDisabled",
    preheader: `${sentence(sentenceCase(reason))} No further runs until the target passes the check again.`,
    subject: `Scheduled scan disabled for ${hostOf(url)}`,
    text: `Your recurring scan of ${url} was turned off because the target no longer passes our safety check: ${reason}\n\nNo more automatic scans will run for this schedule. Remove it from your profile, or re-add it once the target passes the safety check again.`,
    html: `
      ${emailHeading("Scheduled scan disabled")}
      ${emailLead("A recurring scan was turned off because its target stopped passing our safety check.")}
      ${emailDetailPanel([
        {
          label: "Target",
          value: safeUrl,
          mono: true,
          accent: "brand",
        },
        { label: "Reason", value: safeReason, accent: "bad" },
      ])}
      ${emailParagraph(
        "No more automatic scans will run for this schedule. Remove it from your profile, or re-add it once the target passes the safety check again.",
      )}
    `,
  };
}

/**
 * A scheduled scan failed, sent once per run of failures.
 *
 * The worker used to email only on success, so a schedule whose target went
 * down went quiet rather than loud: exactly backwards for a thing whose whole
 * job is telling you when something changed while you were not looking. The
 * reason is the sanitised one (lib/api/scan-error-message.ts), never the raw
 * error text.
 */
export function scheduledScanFailedEmail(
  frequencyLabel: string,
  url: string,
  reason: string,
) {
  const safeUrl = escapeHtml(url);
  const safeReason = escapeHtml(reason);
  return {
    template: "scheduledScanFailed",
    preheader: `${sentenceCase(reason)} We will try again on the usual schedule.`,
    subject: `Scheduled scan could not run for ${hostOf(url)}`,
    text: `Your ${frequencyLabel.toLowerCase()} scan of ${url} could not complete: ${reason}\n\nThe schedule is still on and will try again as usual. You will not get another email about it until a run succeeds and then fails again, so this is not going to fill your inbox.\n\nIf the site is meant to be reachable, it is worth a look: a scan that cannot run is not the same as a scan that found nothing.`,
    html: `
      ${emailHeading("A scheduled scan could not run")}
      ${emailLead("The schedule is still on. This is the one email you get until a run succeeds and then fails again.")}
      ${emailDetailPanel([
        { label: "Target", value: safeUrl, mono: true, accent: "brand" },
        { label: "Schedule", value: escapeHtml(frequencyLabel) },
        { label: "What happened", value: safeReason, accent: "bad" },
      ])}
      ${emailParagraph(
        "A scan that cannot run is not the same as a scan that found nothing, so if the site is meant to be reachable it is worth a look.",
      )}
    `,
  };
}

// Data request emails
export function dataRequestCreatedEmail(
  requestType: string,
  details: SecurityAlertDetails,
) {
  const typeLabel =
    requestType === "export" ? "Data Export" : "Account Deletion";
  return {
    template: "dataRequestCreated",
    preheader:
      "We have 30 days to complete it, and we'll email you the moment it's done.",
    subject: `We received your ${typeLabel.toLowerCase()} request`,
    text: `Your ${typeLabel.toLowerCase()} request for your ${APP_NAME} account has been received and is queued for review.\n\nWe'll process this within 30 days, as required by GDPR and similar privacy rules. You'll get another email when it's done.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf you didn't make this request, contact support right away.`,
    html: `
      ${emailHeading(`${typeLabel} request received`)}
      ${emailLead(`Your ${typeLabel.toLowerCase()} request has been received and is queued for review.`)}
      ${emailParagraph(
        "We'll process this within 30 days, as required by GDPR and similar privacy rules. You'll get another email when it's done.",
      )}
      ${emailDetailPanel([
        { label: "Request type", value: typeLabel },
        { label: "Status", value: "Pending review", accent: "warn" },
        ...securityDetailRows(details),
      ])}
      ${securityWarningBlock()}
    `,
  };
}

// Security notification emails
export function newLoginEmail(
  location: string,
  ipAddress: string,
  details: SecurityAlertDetails,
) {
  const sessionsUrl = `${APP_URL}/profile?tab=security`;
  return {
    template: "newLogin",
    preheader: `${location}, ${ipAddress}. Nothing to do if that was you.`,
    subject: `New sign-in to your ${APP_NAME} account`,
    text: `Your ${APP_NAME} account was just accessed.\n\nLocation: ${location}\nIP address: ${ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf that was you, there's nothing to do. If it wasn't, change your password and review your active sessions right away: ${sessionsUrl}`,
    html: `
      ${emailHeading("New sign-in to your account")}
      ${emailLead(`Your ${APP_NAME} account was just accessed. If that was you, there's nothing to do.`)}
      ${emailDetailPanel([
        { label: "Location", value: escapeHtml(location) },
        { label: "IP address", value: escapeHtml(ipAddress), mono: true },
        deviceRow(details.userAgent),
      ])}
      ${securityWarningBlock()}
      ${emailButton(sessionsUrl, "Review active sessions")}
    `,
  };
}

export function failedLoginAttemptsEmail(
  attempts: number,
  ipAddress: string,
  details: SecurityAlertDetails,
) {
  return {
    template: "failedLoginAttempts",
    preheader: `${attempts} failed sign-in attempts, so new ones are refused for now. Your account is fine.`,
    subject: `Failed sign-in attempts on your ${APP_NAME} account`,
    text: `There were ${attempts} failed sign-in attempts on your ${APP_NAME} account in a short window, so new attempts are refused for now. They can come from more than one address: the one below is the latest.\n\nFailed attempts: ${attempts}\nLatest IP address: ${ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf that was you, no action is needed. If not, change your password and turn on two-factor authentication now.`,
    html: `
      ${emailHeading("Repeated failed sign-in attempts")}
      ${emailLead(`There were ${attempts} failed sign-in attempts on your ${APP_NAME} account in a short window, so new attempts are refused for now. They can come from more than one address: the one below is the latest.`)}
      ${emailDetailPanel([
        { label: "Failed attempts", value: String(attempts) },
        {
          label: "Latest IP address",
          value: escapeHtml(ipAddress),
          mono: true,
        },
        deviceRow(details.userAgent),
      ])}
      ${emailNote(
        "If that was you, no action is needed. If not, change your password and turn on two-factor authentication now.",
        "bad",
      )}
    `,
  };
}

// keyName: an account with several keys (CI, a staging deploy, a laptop) had
// no way to tell from this email which one was stuck in a retry loop.
export function rateLimitedEmail(
  ipAddress: string,
  _details: SecurityAlertDetails,
  keyName: string,
) {
  return {
    template: "rateLimited",
    preheader: `${keyName} was throttled from ${ipAddress}. Requests resume when the window resets.`,
    subject: `Your ${APP_NAME} API key was rate limited`,
    text: `Your ${APP_NAME} API key hit its request limit and is temporarily throttled. Requests will start going through again once the window resets.\n\nKey name: ${keyName}\nIP address: ${ipAddress}\nStatus: Rate limited\n\nThe limit is tied to your plan and resets within 24 hours. If you're hitting it often, spread requests out or upgrade for more headroom.`,
    html: `
      ${emailHeading("Your API key was rate limited")}
      ${emailLead(`Your ${APP_NAME} API key hit its request limit and is temporarily throttled. Requests will start going through again once the window resets.`)}
      ${emailDetailPanel([
        { label: "Key name", value: escapeHtml(keyName) },
        { label: "IP address", value: escapeHtml(ipAddress), mono: true },
        {
          label: "Status",
          value: "Rate limited",
          accent: "warn",
        },
      ])}
      ${emailNote(
        "The limit is tied to your plan and resets within 24 hours. If you're hitting it often, spread requests out or upgrade for more headroom.",
      )}
    `,
  };
}

export function apiKeyRotationEmail(
  keyName: string,
  newKeyCreatedAt: string,
  details: SecurityAlertDetails,
) {
  return {
    template: "apiKeyRotation",
    preheader: `${keyName} has a new secret. The old one stopped working immediately.`,
    subject: `An API key was rotated on your ${APP_NAME} account`,
    text: `An API key on your ${APP_NAME} account was just rotated. The old key stops working and a new one takes its place.\n\nKey name: ${keyName}\nNew key created: ${newKeyCreatedAt}\nIP address: ${details.ipAddress}\n\nIf you didn't rotate this key, revoke it from your API settings and email ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading("An API key was rotated")}
      ${emailLead(`An API key on your ${APP_NAME} account was just rotated. The old key stops working and a new one takes its place.`)}
      ${emailDetailPanel([
        { label: "Key name", value: escapeHtml(keyName) },
        { label: "New key created", value: escapeHtml(newKeyCreatedAt) },
        {
          label: "IP address",
          value: escapeHtml(details.ipAddress),
          mono: true,
        },
      ])}
      ${emailNote(
        `If you didn't rotate this key, revoke it from your API settings and email ${supportLink()}.`,
        "warn",
      )}
    `,
  };
}

/** Upper-cases the first letter, for a value that has to open a sentence. */
function sentenceCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Ends a sentence, without doubling a full stop the value already carries. */
function sentence(value: string): string {
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

/**
 * The host a scan targeted, for a subject line. A subject that says "Scan
 * complete: 3 findings" is useless to anyone monitoring more than one
 * site, and the full URL is too long to survive an inbox's truncation, so
 * subjects carry the host and the body carries the URL. Falls back to the
 * whole string when it will not parse, which is what a caller that has
 * already normalised its input would expect.
 */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** "10 minutes" / "1 minute", for copy that has to follow a live setting. */
function minutesCopy(minutes: number): string {
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

export function email2FACodeEmail(
  code: string,
  // EMAIL_2FA_CODE_EXPIRY_MINUTES is admin-editable, and the call sites
  // already resolve it one line above their INSERT. Hardcoding "10 minutes"
  // meant an operator who tightened the window for a compliance requirement
  // shipped mail telling every user it lasted twice as long, which users
  // then report as codes "expiring early".
  expiryMinutes: number = CONFIG_EMAIL_2FA_CODE_EXPIRY_MINUTES,
) {
  const window = minutesCopy(expiryMinutes);
  return {
    template: "email2FACode",
    preheader: `The code expires in ${window}. We will never ask you to share it.`,
    // Never the code itself: a subject is on the lock screen, in the inbox
    // list and in search, which is why derivePreheader already keeps codes
    // out of the preheader.
    subject: `Your ${APP_NAME} sign-in code`,
    text: `Your ${APP_NAME} sign-in code is ${code}. It expires in ${window}.\n\nDon't share this code with anyone. ${APP_NAME} will never ask you for it. If you didn't try to sign in, change your password.`,
    html: `
      ${emailHeading("Your sign-in code")}
      ${emailLead("Enter this code to finish signing in.")}
      ${emailCodeBlock(code, `Works for ${window}, once`)}
      ${emailNote(
        `${emailStrong("Never share it.")} ${APP_NAME} will not ask you for this code. If you didn't try to sign in, change your password.`,
        "warn",
      )}
    `,
  };
}

export function billingVerificationCodeEmail(
  code: string,
  expiryMinutes: number = CONFIG_BILLING_VERIFY_CODE_EXPIRY_MINUTES,
) {
  const window = minutesCopy(expiryMinutes);
  return {
    template: "billingVerificationCode",
    preheader: `The code expires in ${window} and unlocks billing once.`,
    subject: `Your ${APP_NAME} billing access code`,
    text: `Your ${APP_NAME} billing access code is ${code}. It expires in ${window}.\n\nYou'll need a fresh code each time you open billing. Don't share it with anyone. We ask for this so payment details stay locked even if someone reaches your account, since only your email can unlock them.\n\nIf you didn't request this, secure your account.`,
    html: `
      ${emailHeading("Billing access code")}
      ${emailLead("Enter this code to view your billing details.")}
      ${emailCodeBlock(code, `Works for ${window}`)}
      ${emailNote(
        `You'll need a fresh code each time you open billing. Don't share it with anyone.`,
        "warn",
      )}
      ${emailParagraph(
        "We ask for this so payment details stay locked even if someone reaches your account, since only your email can unlock them.",
      )}
    `,
  };
}

export function email2FAEnabledEmail(details: SecurityAlertDetails) {
  return {
    template: "email2FAEnabled",
    preheader: "Each sign-in now sends a verification code to this address.",
    subject: `Email two-factor authentication is on for your ${APP_NAME} account`,
    text: `Email-based two-factor authentication was just turned on for your ${APP_NAME} account. You'll get a verification code by email each time you sign in.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away.`,
    html: `
      ${emailHeading("Email two-factor authentication is on")}
      ${emailLead(`Email-based two-factor authentication was just turned on for your ${APP_NAME} account. You'll get a verification code by email each time you sign in.`)}
      ${securityDetailsBlock(details)}
      ${securityWarningBlock()}
    `,
  };
}

export function email2FADisabledEmail(details: SecurityAlertDetails) {
  return {
    template: "email2FADisabled",
    preheader: "Sign-in no longer sends a verification code to this address.",
    subject: `Email two-factor authentication is off for your ${APP_NAME} account`,
    text: `Email-based two-factor authentication was just turned off for your ${APP_NAME} account. Signing in no longer sends a verification code by email.\n\nTwo-factor authentication makes a stolen password much harder to use. You can turn it back on anytime in your security settings.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away.`,
    html: `
      ${emailHeading("Email two-factor authentication is off")}
      ${emailLead(`Email-based two-factor authentication was just turned off for your ${APP_NAME} account. Signing in no longer sends a verification code by email.`)}
      ${emailParagraph(
        "Two-factor authentication makes a stolen password much harder to use. You can turn it back on anytime in your security settings.",
      )}
      ${securityDetailsBlock(details)}
      ${securityWarningBlock()}
    `,
  };
}

// Admin notification to user (manual message)
export interface AdminNotificationInput {
  userName: string;
  adminName: string;
  title: string;
  message: string;
  type?: "info" | "warning" | "success" | "alert";
  timestamp: Date;
}

export function adminNotificationEmail(input: AdminNotificationInput) {
  const userName = escapeHtml(input.userName);
  const adminName = escapeHtml(input.adminName);
  const title = escapeHtml(input.title);
  const message = escapeHtml(input.message).replace(/\n/g, "<br>");
  const timestamp = input.timestamp.toLocaleString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  // The message type only sets an accent colour now (the old map carried an
  // emoji icon and a filled banner; both are gone). The accent rides on the
  // message note, so info/warning/success/alert read differently without a
  // decorative icon.
  const typeAccent: Record<
    NonNullable<AdminNotificationInput["type"]>,
    EmailAccent
  > = {
    info: "brand",
    warning: "warn",
    success: "ok",
    alert: "bad",
  };
  const accent = typeAccent[input.type ?? "info"];

  return {
    template: "adminNotification",
    preheader: `From ${input.adminName} on the ${APP_NAME} team.`,
    subject: input.title,
    text: `Hi ${input.userName},\n\n${input.title}\n\n${input.message}\n\nFrom: ${input.adminName} (${APP_NAME} team)\nSent: ${timestamp}\n\nIf anything here needs clarifying, reach the team at ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading(title)}
      ${emailLead(`Hi ${userName}, a message from the ${APP_NAME} team.`)}
      ${emailNote(message, accent)}
      ${emailDetailPanel([
        { label: "From", value: `${adminName} (${APP_NAME} team)` },
        { label: "Sent", value: escapeHtml(timestamp) },
      ])}
      ${emailParagraph(
        `If anything here needs clarifying, reach the team at ${supportLink()}.`,
      )}
    `,
  };
}

// Admin account change notification
export interface ScanCompleteSummary {
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
  total: number;
}

export function scanCompleteEmail(
  url: string,
  summary: ScanCompleteSummary,
  duration: number,
  scanHistoryId?: number,
) {
  const safeUrl = escapeHtml(url);
  const durationSecs = (duration / 1000).toFixed(1);
  const viewLink = scanHistoryId
    ? `${APP_URL}/history/${scanHistoryId}`
    : `${APP_URL}/history`;
  const findingCount = pluralize(summary.total, "finding");

  // One strip for the scan report, the scheduled-scan report and the bulk
  // report, so the same five severities are never drawn from two ramps.
  const strip = severityStrip(summary, `${findingCount} in this scan`);
  const host = emailMono(escapeHtml(hostOf(url)));

  const lead =
    summary.total === 0
      ? `We finished scanning ${host} in ${durationSecs}s and found nothing to flag.`
      : `We finished scanning ${host} in ${durationSecs}s and reported ${findingCount}.${summary.critical === 0 ? " Nothing is critical." : ""}`;

  const priority = summary.critical + summary.high;
  const priorityNote =
    priority > 0
      ? emailNote(
          `${summary.critical} critical and ${summary.high} high severity ${priority === 1 ? "finding is" : "findings are"} in this report. Start with those.`,
          "bad",
        )
      : "";

  // The first sentence of the plain-text body is what sendEmail turns into
  // the inbox preheader, so it leads with the counts rather than the
  // duration. A recipient scanning an inbox can now tell a clean scan from
  // one with two criticals without opening the mail, which is the judgement
  // this email exists to let them make.
  const countBreakdown = [
    summary.critical > 0 ? `${summary.critical} critical` : "",
    summary.high > 0 ? `${summary.high} high` : "",
    summary.medium > 0 ? `${summary.medium} medium` : "",
    summary.low > 0 ? `${summary.low} low` : "",
    summary.info > 0 ? `${summary.info} info` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const textLead =
    summary.total === 0
      ? `Nothing to flag on ${url}, scanned in ${durationSecs}s.`
      : `${countBreakdown} on ${url}, scanned in ${durationSecs}s.`;

  return {
    template: "scanComplete",
    preheader: textLead,
    subject: `${hostOf(url)}: scan complete, ${findingCount}`,
    text: `${textLead}\n\nFindings:\n- Critical: ${summary.critical}\n- High: ${summary.high}\n- Medium: ${summary.medium}\n- Low: ${summary.low}\n- Info: ${summary.info}\nTotal: ${summary.total}\n\nView the full report: ${viewLink}`,
    html: `
      ${emailHeading(`Scan finished: ${findingCount} on ${host}`)}
      ${emailLead(lead)}
      ${strip}
      ${emailButton(viewLink, "Open the report")}
      ${emailDetailPanel([
        {
          label: "Target",
          value: safeUrl,
          mono: true,
        },
        { label: "Findings", value: findingCount },
        { label: "Scan time", value: `${durationSecs}s` },
      ])}
      ${priorityNote}
    `,
  };
}

/** Minimal shape the critical-findings alert needs from a finding -- kept
 *  decoupled from lib/scanner/types.ts's full Vulnerability so this module
 *  doesn't have to import the scanner domain. */
export interface CriticalFindingSummary {
  title: string;
  severity: string;
}

function findingRows(label: string, items: CriticalFindingSummary[]): string {
  return emailFindingRows(
    label,
    items.length,
    items.map((f) => ({ severity: f.severity, title: escapeHtml(f.title) })),
  );
}

/** Critical and high counts of a list, for a strip that only knows those two. */
function severityCounts(items: CriticalFindingSummary[]) {
  return {
    critical: items.filter((f) => f.severity === "critical").length,
    high: items.filter((f) => f.severity === "high").length,
  };
}

// Said once, under the lists. The alert used to say "These pose real risk"
// in a red note and again in the plain-text part, and "worth looking at now"
// in the lead.
function fixHint(critical: number): string {
  const steps = "Every finding in the report lists the steps to fix it.";
  if (critical === 0) return steps;
  return `Start with the critical ${critical === 1 ? "one" : "ones"}. ${steps}`;
}

function findingListText(items: CriticalFindingSummary[]): string {
  return items.map((f) => `  - [${f.severity}] ${f.title}`).join("\n");
}

/**
 * The critical/high regression alert -- sent by execute-scan.ts /
 * execute-crawl-scan.ts only when lib/scanner/regression-alert.ts's
 * checkForNewCriticalOrHighFindings finds at least one genuinely new,
 * non-suppressed critical/high finding since the previous scan of the same
 * URL. `newFindings` are what triggered this email; `outstandingFindings`
 * are critical/high findings still present from before (also excluding
 * anything marked false_positive) -- shown for context so the email
 * distinguishes "this just appeared" from "this was already known about."
 */
export function criticalFindingsEmail(
  url: string,
  newFindings: CriticalFindingSummary[],
  outstandingFindings: CriticalFindingSummary[],
  scanHistoryId?: number,
) {
  const safeUrl = escapeHtml(url);
  const viewLink = scanHistoryId
    ? `${APP_URL}/history/${scanHistoryId}`
    : `${APP_URL}/history`;

  const newCritical = newFindings.filter(
    (f) => f.severity === "critical",
  ).length;
  const newHigh = newFindings.filter((f) => f.severity === "high").length;
  const newWord = newFindings.length === 1 ? "finding" : "findings";

  // Nothing new is the Critical findings switch on a rescan that still has a
  // known critical (lib/webhooks/scan-notifications.ts). The wording below
  // would call that "0 new critical/high findings" above an empty panel.
  if (newFindings.length === 0) {
    const stillOpen = pluralize(outstandingFindings.length, "critical finding");
    return {
      template: "criticalFindings",
      preheader: `${url}: ${stillOpen} still open from before.`,
      subject: `${hostOf(url)}: ${stillOpen} still open`,
      text: `Critical findings are still open on your latest scan.\n\nURL: ${url}\n\nStill outstanding from before (${outstandingFindings.length}):\n${findingListText(outstandingFindings)}\n\nThese pose real risk. Review and fix them as soon as you can. View the report: ${viewLink}`,
      html: `
      ${emailHeading(`Critical findings still open on ${emailMono(escapeHtml(hostOf(url)))}`)}
      ${emailLead(`Your latest scan of ${emailStrong(safeUrl)} found nothing new, and ${stillOpen} from before ${outstandingFindings.length === 1 ? "is" : "are"} still open.`)}
      ${severityStrip(severityCounts(outstandingFindings), `${stillOpen} still open`)}
      ${emailButton(viewLink, "Open the report")}
      ${findingRows("Still open from before", outstandingFindings)}
      ${emailParagraph(fixHint(severityCounts(outstandingFindings).critical))}
    `,
    };
  }

  return {
    template: "criticalFindings",
    preheader: `${url}: ${newFindings.length} new, ${outstandingFindings.length} still open from before.`,
    subject: `${hostOf(url)}: ${newFindings.length} new critical/high finding${newFindings.length !== 1 ? "s" : ""}`,
    text: `New critical/high findings on your latest scan.\n\nURL: ${url}\n\nNew since your last scan (${newFindings.length}):\n${findingListText(newFindings)}\n${
      outstandingFindings.length > 0
        ? `\nStill outstanding from before (${outstandingFindings.length}):\n${findingListText(outstandingFindings)}\n`
        : ""
    }\nThese pose real risk. Review and fix them as soon as you can. View the report: ${viewLink}`,
    html: `
      ${emailHeading(`${newFindings.length} new critical or high ${newWord} on ${emailMono(escapeHtml(hostOf(url)))}`)}
      ${emailLead(`Your latest scan of ${emailStrong(safeUrl)} found ${newFindings.length} ${newWord} that ${newFindings.length === 1 ? "was" : "were"} not in the scan before it.${outstandingFindings.length > 0 ? ` ${outstandingFindings.length} more from earlier ${outstandingFindings.length === 1 ? "is" : "are"} still open.` : ""}`)}
      ${severityStrip({ critical: newCritical, high: newHigh }, `${newFindings.length} new critical or high ${newWord}`)}
      ${emailButton(viewLink, "Open the report")}
      ${findingRows("New since your last scan", newFindings)}
      ${outstandingFindings.length > 0 ? findingRows("Still open from before", outstandingFindings) : ""}
      ${emailParagraph(fixHint(newCritical + severityCounts(outstandingFindings).critical))}
    `,
  };
}

export function scheduledScanCompleteEmail(
  scheduleName: string,
  url: string,
  summary: ScanCompleteSummary,
  duration: number,
  scanHistoryId?: number,
) {
  const safeName = escapeHtml(scheduleName);
  const safeUrl = escapeHtml(url);
  const safeHost = escapeHtml(hostOf(url));
  const durationSecs = (duration / 1000).toFixed(1);
  const viewLink = scanHistoryId
    ? `${APP_URL}/history/${scanHistoryId}`
    : `${APP_URL}/history`;
  const findingCount = pluralize(summary.total, "finding");

  const lead =
    summary.total === 0
      ? `Your schedule ${emailStrong(safeName)} ran on ${emailMono(safeHost)} in ${durationSecs}s and found nothing to flag.`
      : `Your schedule ${emailStrong(safeName)} ran on ${emailMono(safeHost)} in ${durationSecs}s and reported ${findingCount}.`;

  const priority = summary.critical + summary.high;
  const priorityNote =
    priority > 0
      ? emailNote(
          `${summary.critical} critical and ${summary.high} high severity ${priority === 1 ? "finding is" : "findings are"} in this report. Start with those.`,
          "bad",
        )
      : "";

  return {
    template: "scheduledScanComplete",
    preheader: `${findingCount} on ${url}, scanned in ${durationSecs}s.`,
    subject: `${hostOf(url)}: scheduled scan "${scheduleName}" complete`,
    text: `Your scheduled scan "${scheduleName}" finished in ${durationSecs}s.\n\nURL: ${url}\nFindings:\n- Critical: ${summary.critical}\n- High: ${summary.high}\n- Medium: ${summary.medium}\n- Low: ${summary.low}\n- Info: ${summary.info}\nTotal: ${summary.total}\n\nView the full report: ${viewLink}`,
    html: `
      ${emailHeading(`Scheduled scan finished: ${findingCount}`)}
      ${emailLead(lead)}
      ${severityStrip(summary, `${findingCount} in this scan`)}
      ${emailButton(viewLink, "Open the report")}
      ${emailDetailPanel([
        { label: "Schedule", value: safeName },
        {
          label: "Target",
          value: safeUrl,
          mono: true,
        },
        { label: "Findings", value: findingCount },
        { label: "Scan time", value: `${durationSecs}s` },
      ])}
      ${priorityNote}
    `,
  };
}

export interface PostureDigestFinding {
  title: string;
  severity: string;
  url: string;
}

export interface PostureDigestData {
  /** Distinct sites (URLs) this user has ever completed a scan of. */
  siteCount: number;
  /** New critical/high findings since the previous digest, across every
   *  site -- possibly truncated to CONFIG_POSTURE_DIGEST_MAX_FINDINGS_LISTED;
   *  see newFindingsTotal for the untruncated count. */
  newFindings: PostureDigestFinding[];
  /** Untruncated count behind `newFindings`. */
  newFindingsTotal: number;
  newCriticalCount: number;
  newHighCount: number;
  /** Total open critical+high findings right now, across every site. */
  currentOpenCount: number;
  /** Same total as of the previous digest (0 for a site with no prior
   *  baseline scan). */
  previousOpenCount: number;
  trend: "up" | "down" | "flat";
  /** Digest cadence in days -- only used to pick "week" vs "month" copy. */
  windowDays: number;
}

function postureFindingListText(items: PostureDigestFinding[]): string {
  return items
    .map((f) => `  - [${f.severity}] ${f.title} (${f.url})`)
    .join("\n");
}

/**
 * Weekly/monthly posture digest -- the periodic cross-site summary email
 * (AUDIT-010: "no periodic posture digest email, only per-scan/per-event
 * notifications exist"). Distinct from scanCompleteEmail (one scan) and
 * criticalFindingsEmail (one scan's regression alert): this aggregates
 * across every site the user has ever scanned, comparing each site's
 * latest completed scan against what it looked like as of the previous
 * digest. See lib/notifications/posture-digest.ts for how `data` is built.
 */
export function postureDigestEmail(data: PostureDigestData) {
  const {
    siteCount,
    newFindings,
    newFindingsTotal,
    newCriticalCount,
    newHighCount,
    currentOpenCount,
    previousOpenCount,
    trend,
    windowDays,
  } = data;

  const periodLabel = windowDays >= 28 ? "month" : "week";
  const siteLabel = `${siteCount} site${siteCount !== 1 ? "s" : ""}`;

  const subject =
    newFindingsTotal > 0
      ? `Posture digest: ${newFindingsTotal} new critical/high finding${newFindingsTotal !== 1 ? "s" : ""} across ${siteLabel}`
      : `Posture digest: ${siteLabel} monitored, nothing new this ${periodLabel}`;

  const trendCopy: Record<
    PostureDigestData["trend"],
    { accent: EmailAccent; label: string }
  > = {
    up: {
      accent: "bad",
      label: "Open critical/high findings increased",
    },
    down: {
      accent: "ok",
      label: "Open critical/high findings decreased",
    },
    flat: {
      accent: "neutral",
      label: "Open critical/high findings unchanged",
    },
  };
  const trend_ = trendCopy[trend];

  const findingsLabel = "New since your last digest";

  const text = `Your ${periodLabel}ly posture digest across ${siteLabel}.\n\nNew critical/high findings since your last digest: ${newFindingsTotal}\n${
    newFindings.length > 0 ? `\n${postureFindingListText(newFindings)}\n` : ""
  }\n${trend_.label}: ${previousOpenCount} -> ${currentOpenCount} open critical/high findings.\n\nView your scan history: ${APP_URL}/history`;

  const findingsBlock =
    newFindings.length > 0
      ? emailFindingRows(
          findingsLabel,
          newFindingsTotal > newFindings.length
            ? `showing ${newFindings.length} of ${newFindingsTotal}`
            : newFindingsTotal,
          newFindings.map((f) => ({
            severity: f.severity,
            title: escapeHtml(f.title),
            context: escapeHtml(f.url),
          })),
        )
      : emailNote(
          "No new critical or high severity findings since your last digest.",
          "ok",
        );

  const heading =
    newFindingsTotal > 0
      ? `This ${periodLabel}: ${newFindingsTotal} new critical or high finding${newFindingsTotal !== 1 ? "s" : ""} across ${siteLabel}`
      : `This ${periodLabel}: nothing new across ${siteLabel}`;
  const lead =
    trend === "flat"
      ? `Open critical and high findings are unchanged at ${currentOpenCount} since your last digest.`
      : `Open critical and high findings went from ${previousOpenCount} to ${currentOpenCount} since your last digest.`;

  const html = `
      ${emailHeading(heading)}
      ${emailLead(lead)}
      ${severityStrip({ critical: newCriticalCount, high: newHighCount }, `${newFindingsTotal} new critical or high finding${newFindingsTotal !== 1 ? "s" : ""} since your last digest`)}
      ${emailButton(`${APP_URL}/history`, "Open scan history")}
      ${findingsBlock}
      ${emailDetailPanel([
        { label: "Sites monitored", value: `${siteCount}` },
        {
          label: "New critical/high",
          value: `${newFindingsTotal}`,
          ...(newFindingsTotal > 0 ? { accent: "bad" as const } : {}),
        },
        {
          // The trend used to be a callout under this panel repeating the two
          // numbers the panel already carried, which on a quiet week meant
          // two green boxes in a row saying the same thing. The previous
          // count belongs next to the current one.
          label: "Open now",
          value: `${currentOpenCount} ${emailQuiet(`(was ${previousOpenCount})`)}`,
          accent: trend_.accent,
        },
      ])}
    `;

  const preheader = `${previousOpenCount} to ${currentOpenCount} open critical/high across ${siteLabel}.`;

  return { template: "postureDigest", subject, preheader, text, html };
}

export interface AdminChangeNotification {
  userName: string;
  adminName: string;
  changes: { field: string; oldValue: string; newValue: string }[];
  timestamp: Date;
}

export function adminAccountChangeEmail(input: AdminChangeNotification) {
  const userName = escapeHtml(input.userName);
  const adminName = escapeHtml(input.adminName);
  const timestamp = input.timestamp.toLocaleString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const changesHtml = input.changes
    .map((c) => emailChangeRow(c.field, c.oldValue, c.newValue))
    .join("");

  const changesText = input.changes
    .map(
      (c) =>
        `  - ${c.field}: "${c.oldValue || "(empty)"}" -> "${c.newValue || "(empty)"}"`,
    )
    .join("\n");

  return {
    template: "adminAccountChange",
    preheader: `${input.changes.length} field${input.changes.length === 1 ? "" : "s"} changed by ${input.adminName}.`,
    subject: `An administrator updated your ${APP_NAME} account`,
    text: `Hi ${input.userName},\n\nAn administrator (${input.adminName}) changed some details on your ${APP_NAME} account on ${timestamp}.\n\nChanges:\n${changesText}\n\nIf any of this looks wrong, reach the team at ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading("Your account was updated")}
      ${emailLead(`Hi ${userName}, ${emailStrong(adminName)} changed some details on your ${APP_NAME} account on ${escapeHtml(timestamp)}.`)}
      ${emailPanel(
        "Changes",
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${changesHtml}</table>`,
      )}
      ${emailParagraph(
        `If any of this looks wrong, reach the team at ${supportLink()}.`,
      )}
    `,
  };
}

// Billing / receipt emails. These are transactional: they're the record of a
// real charge, refund, or plan change on the account, so they send through
// sendEmail directly (see app/api/v3/webhooks/stripe/route.ts) rather than the
// preference-gated sendNotificationEmail path -- a paying customer can't opt
// out of a receipt.

// Renders a Stripe minor-unit amount (cents) in its currency. Stripe hands us
// the currency lowercase ("usd"); Intl.NumberFormat wants it uppercase.
function formatMoney(amountCents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(amountCents / 100);
  } catch {
    // An unknown/non-ISO currency code would make NumberFormat throw; fall
    // back to a plain amount + code rather than lose the receipt entirely.
    return `${(amountCents / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

export function paymentReceiptEmail(input: {
  planName: string;
  amountCents: number;
  currency: string;
  date: string;
  invoiceUrl?: string | null;
}) {
  const safePlan = escapeHtml(input.planName);
  const amount = formatMoney(input.amountCents, input.currency);
  const manageUrl = `${APP_URL}/profile?tab=billing`;
  const hasInvoice =
    !!input.invoiceUrl && /^https?:\/\//i.test(input.invoiceUrl);

  return {
    template: "paymentReceipt",
    preheader: `${amount} for ${input.planName} on ${input.date}.`,
    subject: `Your ${APP_NAME} payment receipt`,
    text: `Thanks, your payment went through.\n\nPlan: ${input.planName}\nAmount: ${amount}\nDate: ${input.date}\n${
      hasInvoice ? `\nDownload your invoice: ${input.invoiceUrl}\n` : ""
    }\nManage your subscription or update your card: ${manageUrl}`,
    html: `
      ${emailHeading("Payment received")}
      ${emailLead(`Thanks, your ${amount} payment for ${safePlan} went through. Here's your receipt.`)}
      ${emailDetailPanel([
        { label: "Plan", value: safePlan },
        { label: "Amount", value: amount, accent: "ok" },
        { label: "Date", value: escapeHtml(input.date) },
      ])}
      ${
        hasInvoice
          ? emailButton(input.invoiceUrl!, "Download invoice")
          : emailButton(manageUrl, "Manage subscription")
      }
      ${emailParagraph(
        `Manage your subscription or update your card anytime from your ${emailLink(manageUrl, "billing settings")}.`,
      )}
    `,
  };
}

export function paymentFailedEmail(input: {
  planName: string;
  amountCents: number;
  currency: string;
  nextAttempt?: string | null;
  /** Whether the webhook's two-strike rule cancels the plan on the next
   *  failure. It never does for a staff account, an active gift or an invoice
   *  that is not a renewal, so the sentence is only true when the caller
   *  knows it applies. */
  secondFailureCancels?: boolean;
}) {
  const safePlan = escapeHtml(input.planName);
  const amount = formatMoney(input.amountCents, input.currency);
  const updateUrl = `${APP_URL}/profile?tab=billing`;
  const consequence = input.secondFailureCancels
    ? "If the retry fails too, the subscription is canceled and the account moves to the free plan."
    : null;
  const retry = input.nextAttempt
    ? `We'll retry the card on ${escapeHtml(input.nextAttempt)}.`
    : "We'll retry the card automatically in the next few days.";
  const retryLine = consequence ? `${retry} ${consequence}` : retry;

  const rows: EmailDetailRow[] = [
    { label: "Plan", value: safePlan },
    { label: "Amount due", value: amount, accent: "bad" },
  ];
  if (input.nextAttempt) {
    rows.push({ label: "Next retry", value: escapeHtml(input.nextAttempt) });
  }

  return {
    template: "paymentFailed",
    preheader: `${amount} for ${input.planName} was declined. We'll retry it, so update the card before then.`,
    subject: `${APP_NAME} couldn't process your payment`,
    text: `We couldn't charge your card ${amount} for your ${input.planName} subscription. Your plan stays active while we retry.\n${
      input.nextAttempt ? `\nNext retry: ${input.nextAttempt}\n` : ""
    }\nUpdate your payment method: ${updateUrl}${consequence ? `\n\n${consequence}` : ""}`,
    html: `
      ${emailHeading("Your payment didn't go through")}
      ${emailLead(`We couldn't charge your card ${amount} for your ${safePlan} subscription.`)}
      ${emailDetailPanel(rows)}
      ${emailNote(retryLine, "warn")}
      ${emailButton(updateUrl, "Update payment method")}
    `,
  };
}

// The second strike: the renewal failed on its retry too, so the webhook
// canceled the subscription. Transactional, like the failure notice before it.
export function planCancelledEmail(input: {
  planName: string;
  amountCents: number;
  currency: string;
}) {
  const safePlan = escapeHtml(input.planName);
  const amount = formatMoney(input.amountCents, input.currency);
  const pricingUrl = `${APP_URL}${ROUTES.PRICING}`;

  return {
    template: "planCancelled",
    preheader: `The ${amount} renewal failed twice. The account is on the free plan now.`,
    subject: `Your ${input.planName} subscription was canceled`,
    text: `We couldn't charge your card ${amount} for your ${input.planName} subscription. The payment failed twice, so the subscription is canceled. The account is on the free plan now, and the card won't be charged again.\n\nTo get the plan back, subscribe again: ${pricingUrl}`,
    html: `
      ${emailHeading("Your subscription was canceled")}
      ${emailLead(`We couldn't charge your card ${amount} for your ${safePlan} subscription. The payment failed twice, so the subscription is canceled.`)}
      ${emailDetailPanel([
        { label: "Plan", value: safePlan },
        { label: "Amount due", value: amount, accent: "bad" },
        { label: "Status", value: "Canceled", accent: "bad" },
      ])}
      ${emailNote("The account is on the free plan now, and the card won't be charged again.", "warn")}
      ${emailButton(pricingUrl, "Subscribe again")}
    `,
  };
}

export type SubscriptionChangeKind =
  "upgraded" | "downgraded" | "canceled" | "renewed";

// One builder for every subscription lifecycle change, parameterized by kind.
// The Stripe webhook (customer.subscription.created/updated/deleted) resolves
// the kind from the old and new plan prices and calls this once.
export function subscriptionChangedEmail(input: {
  kind: SubscriptionChangeKind;
  planName: string;
  previousPlanName?: string | null;
  effectiveDate?: string | null;
}) {
  const safePlan = escapeHtml(input.planName);
  const safePrev = input.previousPlanName
    ? escapeHtml(input.previousPlanName)
    : null;
  const manageUrl = `${APP_URL}/profile?tab=billing`;
  const isPlanMove = input.kind === "upgraded" || input.kind === "downgraded";

  const copy: Record<
    SubscriptionChangeKind,
    {
      subject: string;
      heading: string;
      lead: string;
      statusLabel: string;
      statusAccent: EmailAccent;
      cta: string;
    }
  > = {
    upgraded: {
      subject: `You're now on ${input.planName}`,
      heading: "Your plan was upgraded",
      lead: `You're now on ${safePlan}. The higher limits are live on your account right away.`,
      statusLabel: "Upgraded",
      statusAccent: "ok",
      cta: "Manage subscription",
    },
    downgraded: {
      subject: `Your plan changed to ${input.planName}`,
      heading: "Your plan was changed",
      lead: `Your subscription is now ${safePlan}. The new limits apply from your next billing cycle.`,
      statusLabel: "Downgraded",
      statusAccent: "warn",
      cta: "Manage subscription",
    },
    canceled: {
      subject: `Your ${APP_NAME} subscription was canceled`,
      heading: "Your subscription was canceled",
      lead: `Your ${safePlan} subscription is canceled. You keep its features until the end of the period you already paid for, then the account drops to the free plan.`,
      statusLabel: "Canceled",
      statusAccent: "bad",
      cta: "Reactivate subscription",
    },
    renewed: {
      subject: `Your ${APP_NAME} subscription renewed`,
      heading: "Your subscription renewed",
      lead: `Your ${safePlan} subscription is active for another cycle. Nothing to do.`,
      statusLabel: "Active",
      statusAccent: "ok",
      cta: "Manage subscription",
    },
  };
  const c = copy[input.kind];

  const rows: EmailDetailRow[] = [];
  if (safePrev && isPlanMove) {
    rows.push({ label: "Previous plan", value: safePrev });
  }
  rows.push({ label: "Plan", value: safePlan });
  rows.push({ label: "Status", value: c.statusLabel, accent: c.statusAccent });
  if (input.effectiveDate) {
    rows.push({
      label: input.kind === "canceled" ? "Access until" : "Effective",
      value: escapeHtml(input.effectiveDate),
    });
  }

  const textLines = [c.heading, ""];
  if (input.previousPlanName && isPlanMove) {
    textLines.push(`Previous plan: ${input.previousPlanName}`);
  }
  textLines.push(`Plan: ${input.planName}`);
  textLines.push(`Status: ${c.statusLabel}`);
  if (input.effectiveDate) {
    textLines.push(
      `${input.kind === "canceled" ? "Access until" : "Effective"}: ${input.effectiveDate}`,
    );
  }
  textLines.push("", `Manage your subscription: ${manageUrl}`);

  return {
    template: "subscriptionChanged",
    preheader: `Plan is now ${input.planName}. Status: ${c.statusLabel}.`,
    subject: c.subject,
    text: textLines.join("\n"),
    html: `
      ${emailHeading(c.heading)}
      ${emailLead(c.lead)}
      ${emailDetailPanel(rows)}
      ${emailButton(manageUrl, c.cta)}
    `,
  };
}

// Sent as the final step of a full account + data purge (self-service
// deletion). The caller captures the recipient's email BEFORE the purge runs,
// since the users row is gone by the time this sends. Transactional: it's the
// confirmation of an irreversible action, not a notification.
export function accountDeletedEmail(name?: string | null) {
  const safeName = name ? escapeHtml(name) : null;
  const greetingHtml = safeName ? `Hi ${safeName}, your` : "Your";
  const greetingText = name ? `Hi ${name}, your` : "Your";

  return {
    template: "accountDeleted",
    preheader: "Scans, schedules and API keys are gone. Last email from us.",
    subject: `Your ${APP_NAME} account was deleted`,
    // Deletion is immediate and final: backups are whole-database copies and
    // are never restored for one account. So the mail does not send anyone to
    // support to "stop" it. The one useful thing left to say is what an
    // unrequested deletion means: someone had the password.
    text: `${greetingText} ${APP_NAME} account and all of its data have been permanently deleted. Scans, schedules and API keys are gone and can't be recovered. Payment records are kept only in anonymised form, for accounting.\n\nThis is the last email we'll send to this address.\n\nDidn't do this? Someone had your password. Change it anywhere else you used it.\n\nThanks for trying ${APP_NAME}.`,
    html: `
      ${emailHeading("Your account was deleted")}
      ${emailLead(`${greetingHtml} ${APP_NAME} account and all of its data have been permanently deleted.`)}
      ${emailBulletList([
        "Scans, schedules and API keys are gone and can't be recovered. Payment records are kept only in anonymised form, for accounting.",
        "This is the last email we'll send to this address.",
      ])}
      ${emailParagraph(`${emailStrong("Didn't do this?")} Someone had your password. Change it anywhere else you used it.`)}
      ${emailParagraph(`Thanks for trying ${APP_NAME}.`)}
    `,
  };
}

// Sent when a user revokes every session ("sign out everywhere"). Security
// notice, gated on the session_alerts preference.
export function sessionRevokedEmail(details: SecurityAlertDetails) {
  return {
    template: "sessionRevoked",
    preheader: `Signed out from ${details.ipAddress}. Sign in again on each device.`,
    subject: `You were signed out of every ${APP_NAME} session`,
    text: `Every active session on your ${APP_NAME} account was just signed out. You'll need to sign in again on each device.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf you didn't do this, change your password and turn on two-factor authentication right away, then email ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading("You were signed out everywhere")}
      ${emailLead(`Every active session on your ${APP_NAME} account was just signed out. You'll need to sign in again on each device.`)}
      ${securityDetailsBlock(details)}
      ${securityWarningBlock()}
    `,
  };
}

// Sent to a member removed from a team by someone with manage_members. Gated
// on the team_changes preference.
export function teamMemberRemovedEmail(teamName: string) {
  const safeTeam = escapeHtml(teamName);
  return {
    template: "teamMemberRemoved",
    preheader: "Your own account, scans and history are untouched.",
    subject: `You were removed from ${teamName} on ${APP_NAME}`,
    text: `You were removed from the team "${teamName}" on ${APP_NAME}. You no longer have access to that team's shared scans, history, or reports. Your own account and scans are untouched.\n\nIf you think this was a mistake, reach out to the team's owner.`,
    html: `
      ${emailHeading("You were removed from a team")}
      ${emailLead(`You were removed from the team "${safeTeam}" on ${APP_NAME}.`)}
      ${emailParagraph(
        "You no longer have access to that team's shared scans, history, or reports. Your own account and scans are untouched.",
      )}
      ${emailNote("If you think this was a mistake, reach out to the team's owner.")}
    `,
  };
}

// Sent to a member whose role in a team was changed. Gated on the team_changes
// preference.
export function teamRoleChangedEmail(
  teamName: string,
  oldRole: string,
  newRole: string,
) {
  const safeTeam = escapeHtml(teamName);
  return {
    template: "teamRoleChanged",
    preheader: `${oldRole} to ${newRole} in ${teamName}.`,
    subject: `Your role in ${teamName} changed`,
    text: `Your role in the team "${teamName}" on ${APP_NAME} was changed from ${oldRole} to ${newRole}. What you can do in the team may have changed with it.\n\nView the team: ${APP_URL}/teams`,
    html: `
      ${emailHeading("Your team role changed")}
      ${emailLead(`Your role in the team "${safeTeam}" was just changed.`)}
      ${emailDetailPanel([
        { label: "Previous role", value: escapeHtml(oldRole) },
        {
          label: "New role",
          value: escapeHtml(newRole),
          accent: "brand",
        },
      ])}
      ${emailParagraph("What you can do in the team may have changed with it.")}
      ${emailButton(`${APP_URL}/teams`, "View the team")}
      ${emailNote("If you think this is a mistake, ask the team's owner.")}
    `,
  };
}

// Sent to the person who sent the invite once the recipient answers it. The
// invitee already gets the invite mail and the in-app bell; the inviter had no
// signal at all, so a team owner who invited five people had to keep opening
// the members page to find out who had joined.
export function teamInviteResolvedEmail(
  teamName: string,
  inviteeEmail: string,
  accepted: boolean,
) {
  const safeTeam = escapeHtml(teamName);
  const safeEmail = escapeHtml(inviteeEmail);
  const verb = accepted ? "accepted" : "declined";
  return {
    template: "teamInviteResolved",
    subject: `${inviteeEmail} ${verb} your invite to ${teamName}`,
    preheader: accepted
      ? `They can now see the team's scans, history and reports.`
      : `Nothing changed on the team. You can invite them again at any time.`,
    text: `${inviteeEmail} ${verb} your invitation to the team "${teamName}" on ${APP_NAME}.\n\n${
      accepted
        ? "They can now see the team's shared scans, history, and reports."
        : "Nothing changed on the team. You can send another invite whenever you want."
    }\n\nManage the team: ${APP_URL}/teams`,
    html: `
      ${emailHeading(accepted ? "Your invite was accepted" : "Your invite was declined")}
      ${emailLead(`${emailStrong(safeEmail)} ${verb} your invitation to the team "${safeTeam}".`)}
      ${emailDetailPanel([
        { label: "Team", value: safeTeam },
        { label: "Invitee", value: safeEmail },
        {
          label: "Answer",
          value: accepted ? "Accepted" : "Declined",
          accent: accepted ? "ok" : "neutral",
        },
      ])}
      ${emailParagraph(
        accepted
          ? "They can now see the team's shared scans, history, and reports."
          : "Nothing changed on the team. You can send another invite whenever you want.",
      )}
      ${emailButton(`${APP_URL}/teams`, "Manage the team")}
    `,
  };
}

// Sent to every member when a team is deleted outright. teamMemberRemovedEmail
// covers one member being removed; deleting the team removed all of them and
// told none of them, so a member's shared scans simply stopped being there.
export function teamDeletedEmail(teamName: string) {
  const safeTeam = escapeHtml(teamName);
  return {
    template: "teamDeleted",
    subject: `The team ${teamName} was deleted`,
    preheader: "Your own account, scans and history are untouched.",
    text: `The team "${teamName}" on ${APP_NAME} was deleted by its owner.\n\nIts shared scans, history, and reports are no longer available to anyone who was on it. Your own account and your own scans are untouched.\n\nIf you think this was a mistake, talk to whoever owned the team.`,
    html: `
      ${emailHeading("A team you were on was deleted")}
      ${emailLead(`The team "${safeTeam}" was deleted by its owner.`)}
      ${emailParagraph(
        "Its shared scans, history, and reports are no longer available to anyone who was on it. Your own account and your own scans are untouched.",
      )}
      ${emailNote("If you think this was a mistake, talk to whoever owned the team.")}
    `,
  };
}

// Sent to both people when a team's owner hands it to another member, from
// PATCH /api/v3/teams. Not behind a preference: it moves who can delete the
// team and whose plan pays for its seats, and an owner whose session was used
// to give their team away must hear about it.
export function teamOwnershipTransferredEmail({
  teamName,
  previousOwner,
  newOwner,
  recipient,
}: {
  teamName: string;
  /** How the previous owner is named: their name, or their address. */
  previousOwner: string;
  /** How the new owner is named. */
  newOwner: string;
  recipient: "previous" | "new";
}) {
  const safeTeam = escapeHtml(teamName);
  const safePrevious = escapeHtml(previousOwner);
  const safeNew = escapeHtml(newOwner);
  if (recipient === "new") {
    return {
      template: "teamOwnershipTransferred",
      subject: `You now own ${teamName} on ${APP_NAME}`,
      preheader: `${previousOwner} handed the team to you and is an admin now.`,
      text: `${previousOwner} transferred ownership of the team "${teamName}" on ${APP_NAME} to you.\n\nYou can now delete the team or transfer it to another member, and its member limit comes from your plan. ${previousOwner} stays on the team as an admin.\n\nView the team: ${APP_URL}/teams`,
      html: `
      ${emailHeading("You own a team now")}
      ${emailLead(`${emailStrong(safePrevious)} transferred ownership of the team "${safeTeam}" to you.`)}
      ${emailDetailPanel([
        { label: "Team", value: safeTeam },
        { label: "Owner", value: safeNew, accent: "brand" },
        { label: "Previous owner", value: `${safePrevious}, now an admin` },
      ])}
      ${emailParagraph("You can now delete the team or transfer it to another member, and its member limit comes from your plan.")}
      ${emailButton(`${APP_URL}/teams`, "View the team")}
    `,
    };
  }
  return {
    template: "teamOwnershipTransferred",
    subject: `You transferred ${teamName} to ${newOwner}`,
    preheader: `You are an admin of the team now. Only ${newOwner} can delete it.`,
    text: `You transferred ownership of the team "${teamName}" on ${APP_NAME} to ${newOwner}.\n\nYou are an admin of the team now. You keep its scans and its members, but only ${newOwner} can delete the team or transfer it back.\n\nIf you did not do this, change your password and email ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading("You transferred a team")}
      ${emailLead(`You transferred ownership of the team "${safeTeam}" to ${emailStrong(safeNew)}.`)}
      ${emailDetailPanel([
        { label: "Team", value: safeTeam },
        { label: "Owner", value: safeNew, accent: "brand" },
        { label: "Your role", value: "Admin" },
      ])}
      ${emailParagraph(`You keep the team's scans and its members, but only ${safeNew} can delete the team or transfer it back.`)}
      ${emailNote(`If you did not do this, change your password and email ${escapeHtml(SUPPORT_EMAIL)}.`)}
    `,
  };
}

// Sent the first time an address is confirmed. The verification mail covers
// the request; nothing covered the result, so a new account's first successful
// action produced silence.
export function emailVerifiedEmail(name?: string | null) {
  const greetingHtml = name ? `Hi ${escapeHtml(name)}, your` : "Your";
  const greetingText = name ? `Hi ${name}, your` : "Your";
  return {
    template: "emailVerified",
    subject: `Your ${APP_NAME} email is verified`,
    preheader: "Paste a URL and the first scan takes about three seconds.",
    text: `${greetingText} email address is confirmed and your ${APP_NAME} account is fully active.\n\nPaste a URL on the dashboard and the first scan takes about three seconds. Nothing to install.\n\nStart scanning: ${APP_URL}/dashboard\nRead the docs: ${APP_URL}/docs`,
    html: `
      ${emailHeading("Your email is verified")}
      ${emailLead(`${greetingHtml} address is confirmed and your ${APP_NAME} account is fully active.`)}
      ${emailParagraph(
        "Paste a URL on the dashboard and the first scan takes about three seconds. There is no agent to install.",
      )}
      ${emailButton(`${APP_URL}/dashboard`, "Run your first scan")}
      ${emailNote(
        `The ${emailLink(`${APP_URL}/docs`, "docs")} cover the API, scheduled scans, and the CI integrations if you want them.`,
      )}
    `,
  };
}

/**
 * A sign-in method was connected to or disconnected from the account.
 *
 * This is the same class of event as twoFactorEnabled/Disabled: it changes how
 * many ways there are into the account. Connecting one adds a credential the
 * owner may not have added; disconnecting one can lock a password-less account
 * out of itself. Neither said anything before.
 */
export function loginMethodChangedEmail(
  providerLabel: string,
  connected: boolean,
  details: SecurityAlertDetails,
) {
  const safeProvider = escapeHtml(providerLabel);
  const verb = connected ? "connected to" : "disconnected from";
  const consequence = connected
    ? `Signing in with ${providerLabel} now works on this account.`
    : `Signing in with ${providerLabel} no longer works. Make sure you still have a password or another provider you can use.`;
  return {
    template: "loginMethodChanged",
    subject: `${providerLabel} was ${verb} your ${APP_NAME} account`,
    preheader: consequence,
    text: `${providerLabel} was just ${verb} your ${APP_NAME} account.\n\n${consequence}\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf this wasn't you, change your password and review your active sessions right away, then email ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading(connected ? "A sign-in method was added" : "A sign-in method was removed")}
      ${emailLead(`${emailStrong(safeProvider)} was just ${verb} your ${APP_NAME} account. ${escapeHtml(consequence)}`)}
      ${securityDetailsBlock(details)}
      ${securityWarningBlock()}
    `,
  };
}

// Sent when an API key's IP binding is cleared. The binding being VIOLATED
// already emailed; deliberately removing it did not, which is the wrong way
// round: one is a failed request, the other is a security control being
// switched off.
export function apiKeyBindingResetEmail(
  keyName: string,
  details: SecurityAlertDetails,
) {
  const safeName = escapeHtml(keyName);
  return {
    template: "apiKeyBindingReset",
    subject: `The IP lock on an API key was removed`,
    preheader: `${keyName} will now accept requests from any address.`,
    text: `The IP binding on your API key "${keyName}" was just cleared. The key will now accept requests from any address, and re-binds to the first one it sees.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nIf you didn't do this, revoke the key from your API settings and email ${SUPPORT_EMAIL}.`,
    html: `
      ${emailHeading("An API key's IP lock was removed")}
      ${emailLead(`The IP binding on your API key "${safeName}" was just cleared. It now accepts requests from any address, and re-binds to the first one it sees.`)}
      ${emailDetailPanel([
        { label: "Key name", value: safeName },
        { label: "Binding", value: "Cleared", accent: "warn" },
        ...securityDetailRows(details),
      ])}
      ${emailNote(
        `If you didn't do this, revoke the key from your API settings and email ${supportLink()}.`,
        "bad",
      )}
    `,
  };
}

/**
 * The heads-up before an API key with an expiry stops working.
 * manageUrl is built by the sender from serverAppUrl(), which is async and
 * reads the saved URL setting, so a template that stays synchronous takes it.
 */
export function apiKeyExpiringEmail(
  keyName: string,
  expiresAt: Date | string,
  manageUrl: string,
) {
  const safeName = escapeHtml(keyName);
  const date = formatDate(expiresAt);
  return {
    template: "apiKeyExpiring",
    preheader: `Calls with ${keyName} fail after ${date}.`,
    subject: `Your API key ${keyName} expires on ${date}`,
    text: `Your API key "${keyName}" expires on ${date}. Calls made with it fail after that date.\n\nIf something still uses it, create a replacement under Profile > Developer > API Keys and switch over before then: ${manageUrl}`,
    html: `
      ${emailHeading("An API key is about to expire")}
      ${emailLead(`Your API key "${safeName}" expires on ${escapeHtml(date)}. Calls made with it fail after that date.`)}
      ${emailDetailPanel([
        { label: "Key name", value: safeName },
        { label: "Expires", value: escapeHtml(date), accent: "warn" },
      ])}
      ${emailParagraph(
        "If something still uses it, create a replacement under Profile &gt; Developer &gt; API Keys and switch over before then.",
      )}
      ${emailButton(manageUrl, "Open API keys")}
    `,
  };
}

/** The site a lifecycle message is about, as its last completed scan saw it. */
export interface LifecycleSite {
  host: string;
  url: string;
  /** result_meta.siteGrade of that scan; null on a scan from before it was stored. */
  grade: string | null;
}

function gradeRow(grade: string | null): EmailDetailRow[] {
  return grade ? [{ label: "Last grade", value: escapeHtml(grade) }] : [];
}

/**
 * The one reminder a week after a first scan, sent only to an account with no
 * schedule (lib/notifications/lifecycle-mail.ts). watchUrl opens the schedule
 * form already filled in with this site.
 */
export function watchReminderEmail(
  site: LifecycleSite & {
    scanCount: number;
    criticalCount: number;
    highCount: number;
  },
  watchUrl: string,
) {
  const safeHost = escapeHtml(site.host);
  const open = site.criticalCount + site.highCount;
  const openLine = `${site.criticalCount} critical and ${site.highCount} high`;
  const watching =
    "Watching it runs this scan once a week and emails you only when a critical or high finding shows up that the scan before did not have.";
  return {
    template: "watchReminder",
    subject: `Watch ${site.host} weekly`,
    preheader: `${site.grade ? `Last grade ${site.grade}, ` : ""}${openLine} open on its last scan.`,
    text: `${site.host} is the site you have scanned most, ${pluralize(site.scanCount, "time")} so far.\n\nSite: ${site.url}\n${site.grade ? `Last grade: ${site.grade}\n` : ""}Open critical and high findings: ${open}\n\n${watching}\n\nWatch ${site.host} weekly: ${watchUrl}\n\nThis is the only reminder of its kind you will get.`,
    html: `
      ${emailHeading(`Watch ${safeHost} weekly`)}
      ${emailLead(`${safeHost} is the site you have scanned most, ${pluralize(site.scanCount, "time")} so far.`)}
      ${emailDetailPanel([
        {
          label: "Site",
          value: escapeHtml(site.url),
          mono: true,
          accent: "brand",
        },
        ...gradeRow(site.grade),
        {
          label: "Open critical and high",
          value: `${open}`,
          ...(open > 0 ? { accent: "bad" as const } : {}),
        },
      ])}
      ${emailParagraph(watching)}
      ${emailButton(watchUrl, `Watch ${safeHost} weekly`)}
      ${emailParagraph(emailQuiet("This is the only reminder of its kind you will get."))}
    `,
  };
}

/**
 * The one note to an account nobody has used for two months
 * (lib/notifications/lifecycle-mail.ts): the site it scanned last, the grade it
 * had then, and a rescan link. Nothing about features it did not ask about.
 */
export function dormantNoteEmail(
  site: LifecycleSite & { scannedAt: Date | string },
  rescanUrl: string,
) {
  const safeHost = escapeHtml(site.host);
  const when = formatDate(site.scannedAt);
  const gradeText = site.grade ? ` It graded ${site.grade} then.` : "";
  return {
    template: "dormantNote",
    subject: `${site.host} has not been scanned since ${when}`,
    preheader: `Sites change without telling anyone.${gradeText} One click rescans it.`,
    text: `Your last scan with ${APP_NAME} was ${site.url}, on ${when}.${gradeText}\n\nSites change without telling anyone: a deploy, a new plugin, a certificate renewal. A rescan shows where it stands today.\n\nRescan ${site.host}: ${rescanUrl}\n\nWe will not send this again unless you come back and then go quiet for another two months.`,
    html: `
      ${emailHeading(`${safeHost} has not been scanned since ${escapeHtml(when)}`)}
      ${emailLead(`Your last scan with ${APP_NAME} was this site.${escapeHtml(gradeText)}`)}
      ${emailDetailPanel([
        {
          label: "Site",
          value: escapeHtml(site.url),
          mono: true,
          accent: "brand",
        },
        ...gradeRow(site.grade),
        { label: "Scanned", value: escapeHtml(when) },
      ])}
      ${emailParagraph("Sites change without telling anyone: a deploy, a new plugin, a certificate renewal. A rescan shows where it stands today.")}
      ${emailButton(rescanUrl, `Rescan ${safeHost}`)}
      ${emailParagraph(emailQuiet("We will not send this again unless you come back and then go quiet for another two months."))}
    `,
  };
}

/**
 * A TLS certificate on a site the recipient watches is close to its end date
 * (lib/notifications/cert-expiry.ts), at 14, 7 and 1 days. A renewed
 * certificate has a new end date, so it stops the warnings on its own.
 */
export function certExpiryEmail(
  host: string,
  notAfter: Date | string,
  daysLeft: number,
) {
  const safeHost = escapeHtml(host);
  const date = formatDate(notAfter);
  const left = daysLeft < 1 ? "less than a day" : pluralize(daysLeft, "day");
  return {
    template: "certExpiry",
    subject: `The certificate for ${host} expires on ${date}`,
    preheader: `${sentenceCase(left)} left. Browsers block the site once it lapses.`,
    text: `The TLS certificate for ${host} expires on ${date}, ${left} from now. Once it lapses, browsers show a full-page warning instead of the site.\n\nRenew it with whoever issued it. If renewal is automatic, check that it ran: the next scan of ${host} reads the new end date, and these warnings stop.`,
    html: `
      ${emailHeading(`The certificate for ${safeHost} expires soon`)}
      ${emailLead(`Once it lapses, browsers show a full-page warning instead of the site.`)}
      ${emailDetailPanel([
        { label: "Site", value: safeHost, mono: true, accent: "brand" },
        { label: "Expires", value: escapeHtml(date), accent: "warn" },
        { label: "Time left", value: escapeHtml(left), accent: "warn" },
      ])}
      ${emailParagraph(`Renew it with whoever issued it. If renewal is automatic, check that it ran: the next scan of ${safeHost} reads the new end date, and these warnings stop.`)}
    `,
  };
}

/**
 * The one notice to an account whose only way in was Google sign-in, which
 * 4.0 removed (lib/notifications/google-removed-notice.ts). Transactional: it
 * says how to get back into an account the person already has, so it carries
 * no unsubscribe footer and ignores the reminder preferences, and the job
 * sends it once.
 */
export function googleRemovedNoticeEmail(setPasswordUrl: string) {
  const intro = `${APP_NAME} no longer offers Google sign-in, and your account used it to sign in. Your account, its scans and its settings are unchanged.`;
  const linkLater =
    "Once you are signed in, you can link GitHub or Discord under Profile, Social if you would rather sign in with a button.";
  return {
    template: "googleRemovedNotice",
    subject: `Set a password to keep signing in to ${APP_NAME}`,
    preheader:
      "Google sign-in was removed. Your account and scans are unchanged.",
    text: [
      intro,
      `Set a password and sign in with your email from now on:\n${setPasswordUrl}`,
      linkLater,
    ].join("\n\n"),
    html: `
      ${emailHeading("Google sign-in was removed")}
      ${emailLead(intro)}
      ${emailParagraph("Set a password and sign in with your email from now on.")}
      ${emailButton(setPasswordUrl, "Set a password")}
      ${emailParagraph(linkLater)}
      ${emailFallbackLink(setPasswordUrl)}
    `,
  };
}

// Sent when a webhook's signing secret is rotated. Every receiver verifying
// signatures starts rejecting deliveries the moment this happens, which makes
// it the webhook change most worth an email, and it was the one with none.
export function webhookSecretRotatedEmail(
  webhookName: string,
  details: SecurityAlertDetails,
) {
  const safeName = escapeHtml(webhookName);
  const manageUrl = `${APP_URL}${ROUTES.ALERTS}`;
  return {
    template: "webhookSecretRotated",
    subject: `The signing secret for a webhook was rotated`,
    preheader: `${webhookName} deliveries fail signature checks until you update the receiver.`,
    text: `The signing secret for your webhook "${webhookName}" was just rotated.\n\nAny receiver still verifying with the old secret will reject deliveries. Copy the new secret from your webhook settings and update it there.\n\nIP address: ${details.ipAddress}\nDevice: ${textDevice(details.userAgent)}\n\nManage webhooks: ${manageUrl}`,
    html: `
      ${emailHeading("A webhook signing secret was rotated")}
      ${emailLead(`The signing secret for your webhook "${safeName}" was just rotated.`)}
      ${emailNote(
        "Any receiver still verifying with the old secret will reject deliveries. Copy the new secret from your webhook settings and update it there.",
        "warn",
      )}
      ${securityDetailsBlock(details)}
      ${emailButton(manageUrl, "Open webhook settings")}
    `,
  };
}

// ---------------------------------------------------------------------------
// Credit purchases
//
// paymentReceiptEmail covers a subscription invoice. A one-off credit purchase
// is a separate Stripe flow (payment_intent.succeeded) and had no email at all:
// money left the card, the balance moved, and the only record was a server log
// line. These two are transactional and are not preference-gated.
// ---------------------------------------------------------------------------

export interface CreditLedgerEntry {
  /** Human label for the credit type, e.g. "AI analysis credits". */
  creditLabel: string;
  quantity: number;
  amountCents: number;
  currency: string;
}

export function creditPurchaseReceiptEmail(
  input: CreditLedgerEntry & { date: string; invoiceUrl?: string | null },
) {
  const amount = formatMoney(input.amountCents, input.currency);
  const safeLabel = escapeHtml(input.creditLabel);
  const balanceUrl = `${APP_URL}/profile?tab=billing`;
  const hasInvoice =
    !!input.invoiceUrl && /^https?:\/\//i.test(input.invoiceUrl);
  return {
    template: "creditPurchaseReceipt",
    subject: `Your ${APP_NAME} credit receipt`,
    preheader: `${input.quantity} ${input.creditLabel} for ${amount}, already on your balance.`,
    text: `Thanks, your payment went through and the credits are already on your balance.\n\nCredits: ${input.quantity} ${input.creditLabel}\nAmount: ${amount}\nDate: ${input.date}\n${
      hasInvoice ? `\nDownload your invoice: ${input.invoiceUrl}\n` : ""
    }\nCheck your balance: ${balanceUrl}`,
    html: `
      ${emailHeading("Credits added")}
      ${emailLead(`Your ${amount} payment went through and the credits are already on your balance.`)}
      ${emailDetailPanel([
        {
          label: "Credits",
          value: `${input.quantity} ${safeLabel}`,
          accent: "ok",
        },
        { label: "Amount", value: amount },
        { label: "Date", value: escapeHtml(input.date) },
      ])}
      ${
        hasInvoice
          ? emailButton(input.invoiceUrl!, "Download invoice")
          : emailButton(balanceUrl, "Check your balance")
      }
      ${emailParagraph(
        "Credits do not expire and are spent oldest first. Nothing recurring was set up by this purchase.",
      )}
    `,
  };
}

export function creditRefundEmail(
  input: CreditLedgerEntry & { disputed?: boolean },
) {
  const amount = formatMoney(input.amountCents, input.currency);
  const safeLabel = escapeHtml(input.creditLabel);
  const reason = input.disputed
    ? "Your bank opened a dispute on the charge, so we reversed it."
    : "The charge was refunded, so we reversed it.";
  return {
    template: "creditRefund",
    subject: `${amount} was refunded and the credits were removed`,
    preheader: `${input.quantity} ${input.creditLabel} came off your balance.`,
    text: `${reason}\n\nRefunded: ${amount}\nCredits removed: ${input.quantity} ${input.creditLabel}\n\nYour balance no longer includes them. If this doesn't look right, email ${SUPPORT_EMAIL} and we'll sort it out.`,
    html: `
      ${emailHeading("A credit purchase was refunded")}
      ${emailLead(escapeHtml(reason))}
      ${emailDetailPanel([
        { label: "Refunded", value: amount, accent: "ok" },
        {
          label: "Credits removed",
          value: `${input.quantity} ${safeLabel}`,
          accent: "bad",
        },
      ])}
      ${emailNote(
        `Your balance no longer includes them. If this doesn't look right, email ${supportLink()} and we'll sort it out.`,
      )}
    `,
  };
}

// ---------------------------------------------------------------------------
// Support tickets
//
// These three replaced hand-built `<p>` strings in lib/support/ticket-notify.ts
// that never reached the layout at all: no wordmark, no heading, no button, no
// footer, and a fourth private copy of escapeHtml. They were the only messages
// in the product that did not look like the product.
// ---------------------------------------------------------------------------

// The ticket text itself, as a quote rather than a panel. It used to be a
// second grey box stacked under the metadata one, which made the sender's own
// sentences look like one more exported field.
function ticketBodyBlock(body: string): string {
  return emailQuote(
    "Message",
    // Bright, not muted: it is the sentence the mail exists to deliver.
    emailProse(escapeHtml(body).replace(/\n/g, "<br />"), "bright"),
  );
}

/** To the user, confirming their in-app ticket landed. */
export function supportTicketReceivedEmail(input: {
  ticketId: number;
  subject: string;
  category: string;
  body: string;
}) {
  const url = `${APP_URL}${ROUTES.SUPPORT}?ticket=${input.ticketId}`;
  return {
    template: "supportTicketReceived",
    subject: `[Ticket #${input.ticketId}] ${input.subject}`,
    preheader: "We reply to most tickets within 24 to 48 hours.",
    text: `Your support ticket #${input.ticketId} is open and in our queue.\n\nSubject: ${input.subject}\nCategory: ${input.category}\n\nWhat you sent:\n${input.body}\n\nWe reply to most tickets within 24 to 48 hours. Track it here: ${url}`,
    html: `
      ${emailHeading("Your ticket is open")}
      ${emailLead(`Ticket #${input.ticketId} is in our queue. We reply to most tickets within 24 to 48 hours.`)}
      ${emailDetailPanel([
        { label: "Ticket", value: `#${input.ticketId}`, mono: true },
        { label: "Subject", value: escapeHtml(input.subject) },
        { label: "Category", value: escapeHtml(input.category) },
        { label: "Status", value: "Open", accent: "ok" },
      ])}
      ${ticketBodyBlock(input.body)}
      ${emailButton(url, "Track this ticket")}
    `,
  };
}

/** To the staff inbox, on a new ticket or a user reply. */
export function supportTicketStaffAlertEmail(input: {
  ticketId: number;
  subject: string;
  category: string;
  fromEmail: string;
  body: string;
  isNew: boolean;
  /** A link that opens this ticket's thread; the plain queue when omitted. */
  inboxUrl?: string;
}) {
  const verb = input.isNew ? "New" : "Reply on";
  const inboxUrl = input.inboxUrl ?? supportInboxUrl();
  return {
    template: "supportTicketStaffAlert",
    subject: `[Ticket #${input.ticketId}] ${input.subject}`,
    preheader: `${input.category} from ${input.fromEmail}`,
    text: `${verb} ${input.category} support ticket #${input.ticketId} from ${input.fromEmail}\n\nSubject: ${input.subject}\n\n${input.body}\n\nOpen the admin support inbox: ${inboxUrl}`,
    html: `
      ${emailHeading(input.isNew ? "New support ticket" : "New reply on a ticket")}
      ${emailLead(`${emailStrong(escapeHtml(input.fromEmail))} ${input.isNew ? "opened" : "replied on"} ticket #${input.ticketId}.`)}
      ${emailDetailPanel([
        { label: "Ticket", value: `#${input.ticketId}`, mono: true },
        { label: "Subject", value: escapeHtml(input.subject) },
        {
          label: "Category",
          value: escapeHtml(input.category),
          accent: "brand",
        },
        { label: "From", value: escapeHtml(input.fromEmail) },
      ])}
      ${ticketBodyBlock(input.body)}
      ${emailButton(inboxUrl, "Open the support inbox")}
    `,
  };
}

/** To the user, when staff reply. */
export function supportTicketReplyEmail(input: {
  ticketId: number;
  subject: string;
  body: string;
}) {
  const url = `${APP_URL}${ROUTES.SUPPORT}?ticket=${input.ticketId}`;
  return {
    template: "supportTicketReply",
    subject: `Re: [Ticket #${input.ticketId}] ${input.subject}`,
    preheader: "Reply on the ticket and it stays on the same thread.",
    text: `Our team replied to your support ticket #${input.ticketId}.\n\n${input.body}\n\nView and reply: ${url}`,
    html: `
      ${emailHeading("Support replied to your ticket")}
      ${emailLead(`There's a new reply on ticket #${input.ticketId}, "${escapeHtml(input.subject)}".`)}
      ${ticketBodyBlock(input.body)}
      ${emailButton(url, "View and reply")}
    `,
  };
}

/** To the user, when staff resolve, close, or reopen the ticket. */
export function supportTicketStatusChangedEmail(input: {
  ticketId: number;
  subject: string;
  status: string;
}) {
  const url = `${APP_URL}${ROUTES.SUPPORT}?ticket=${input.ticketId}`;
  const status = input.status.toLowerCase();
  const closed = status === "resolved" || status === "closed";
  return {
    template: "supportTicketStatusChanged",
    subject: `Ticket #${input.ticketId} is ${status}`,
    preheader: closed
      ? "Reply on it and it reopens, no need to start a new one."
      : "Someone is looking at it again.",
    text: `Your support ticket #${input.ticketId} ("${input.subject}") is now ${status}.\n\n${
      closed
        ? "If it isn't actually sorted, reply on the ticket and it reopens. You don't need to start a new one."
        : "Someone is looking at it again. We'll email you when there's a reply."
    }\n\nView the ticket: ${url}`,
    html: `
      ${emailHeading(`Ticket #${input.ticketId} is ${escapeHtml(status)}`)}
      ${emailLead(`"${escapeHtml(input.subject)}" was marked ${escapeHtml(status)}.`)}
      ${emailDetailPanel([
        { label: "Ticket", value: `#${input.ticketId}`, mono: true },
        {
          label: "Status",
          value: escapeHtml(status),
          accent: closed ? "ok" : "brand",
        },
      ])}
      ${emailParagraph(
        closed
          ? "If it isn't actually sorted, reply on the ticket and it reopens. You don't need to start a new one."
          : "Someone is looking at it again. We'll email you when there's a reply.",
      )}
      ${emailButton(url, "View the ticket")}
    `,
  };
}
