import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/config";
import {
  getSeverityLabeller,
  getTranslator as translatorFor,
} from "@/lib/i18n/translate";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import {
  APP_NAME,
  APP_URL,
  ROUTES,
  LOGO_URL,
  NOREPLY_EMAIL,
  LEGAL_ENTITY,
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
  emailCodeBlock,
  emailFindingRows,
  emailChange,
  severityStrip,
  emailProse,
  type EmailAccent,
  type EmailDetailRow,
  type EmailSeverity,
} from "@/lib/email/layout";
import { FROZEN } from "@/lib/api/frozen-paths";
import { resolveEmailLogoSrc } from "@/lib/email/logo-src";
import { getSetting } from "@/lib/config/runtime-config";
import { secretLinkAppUrl } from "@/lib/config/server-app-url";
import { logError } from "@/lib/logging/log";
import { safeDisplayName } from "@/lib/email/safe-name";
import { SECURITY_ACK_HOURS } from "@/lib/security/response-times";
import { createFormatters } from "@/lib/i18n/format";
import type { SeverityName } from "@/lib/config/client-constants";
import type { CreditKind } from "@/lib/billing/credit-reversal-ledger";
import { escapeRegExp } from "@/lib/utils/escape";
import type { NotificationColumn } from "@/lib/notifications/columns";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import {
  isRetryableSendError,
  isRetryableTemplate,
  retryDelayAfter,
  type StoredEmail,
} from "@/lib/email/retry-policy";
import { supportEmail } from "@/lib/config/support-email";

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
// unset SMTP_FROM falls back to the login. Some relays use a login that is not
// an address ("apikey", an access key id): nodemailer refuses that as a sender,
// and it should not be shown to recipients.
function defaultSender(): string {
  if (SMTP_USER.includes("@")) return SMTP_USER;
  try {
    return `noreply@${new URL(APP_URL).hostname}`;
  } catch {
    return SMTP_USER;
  }
}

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
 * one. The value is the catalog key, so the label is in the reader's language.
 */
const HEADER_LABELS: Record<string, MessageKey> = {
  criticalFindings: "email.layout.label.scanAlert",
  scanComplete: "email.layout.label.scanReport",
  scheduledScanComplete: "email.layout.label.scheduledScan",
  scheduledScanFailed: "email.layout.label.scheduledScan",
  scheduleCreated: "email.layout.label.scheduledScan",
  scheduleDeleted: "email.layout.label.scheduledScan",
  scheduleDisabled: "email.layout.label.scheduledScan",
  bulkScanComplete: "email.layout.label.bulkScan",
  postureDigest: "email.layout.label.weeklyDigest",
  watchReminder: "email.layout.label.reminder",
  dormantNote: "email.layout.label.reminder",
  certExpiry: "email.layout.label.alert",
  webhookDeliveryFailed: "email.layout.label.alert",
  rateLimited: "email.layout.label.alert",
  emailVerification: "email.layout.label.account",
  emailVerified: "email.layout.label.account",
  signupAttemptOnExistingAccount: "email.layout.label.account",
  addressInUseNotice: "email.layout.label.account",
  passwordReset: "email.layout.label.account",
  accountDeleted: "email.layout.label.account",
  googleRemovedNotice: "email.layout.label.account",
  dataRequestCreated: "email.layout.label.privacy",
  email2FACode: "email.layout.label.signIn",
  stepUpCode: "email.layout.label.security",
  emailCodesSetupCode: "email.layout.label.security",
  billingVerificationCode: "email.layout.label.billing",
  twoFactorRecoveryCode: "email.layout.label.signIn",
  newLogin: "email.layout.label.security",
  failedLoginAttempts: "email.layout.label.security",
  passwordChanged: "email.layout.label.security",
  profilePasswordChanged: "email.layout.label.security",
  profileNameChanged: "email.layout.label.security",
  profileEmailChanged: "email.layout.label.security",
  twoFactorEnabled: "email.layout.label.security",
  twoFactorDisabled: "email.layout.label.security",
  email2FAEnabled: "email.layout.label.security",
  email2FADisabled: "email.layout.label.security",
  backupCodesRegenerated: "email.layout.label.security",
  sessionRevoked: "email.layout.label.security",
  loginMethodChanged: "email.layout.label.security",
  adminAccountChange: "email.layout.label.security",
  apiKeyCreated: "email.layout.label.security",
  apiKeyDeleted: "email.layout.label.security",
  apiKeyRotation: "email.layout.label.security",
  apiKeyBindingReset: "email.layout.label.security",
  apiKeyExpiring: "email.layout.label.security",
  webhookCreated: "email.layout.label.security",
  webhookDeleted: "email.layout.label.security",
  webhookModified: "email.layout.label.security",
  webhookSecretRotated: "email.layout.label.security",
  teamInvite: "email.layout.label.teamInvite",
  staffInvite: "email.layout.label.teamInvite",
  teamInviteResolved: "email.layout.label.team",
  teamMemberRemoved: "email.layout.label.team",
  teamRoleChanged: "email.layout.label.team",
  teamDeleted: "email.layout.label.team",
  teamOwnershipTransferred: "email.layout.label.team",
  paymentReceipt: "email.layout.label.billing",
  creditPurchaseReceipt: "email.layout.label.billing",
  paymentFailed: "email.layout.label.billing",
  planCancelled: "email.layout.label.billing",
  subscriptionChanged: "email.layout.label.billing",
  creditRefund: "email.layout.label.billing",
  trialEnding: "email.layout.label.billing",
  referralWelcome: "email.layout.label.billing",
  referralSignups: "email.layout.label.billing",
  referralCreditEarned: "email.layout.label.billing",
  referralCreditReversed: "email.layout.label.billing",
  supportTicketReceived: "email.layout.label.support",
  supportTicketReply: "email.layout.label.support",
  supportTicketStatusChanged: "email.layout.label.support",
  supportTicketStaffAlert: "email.layout.label.support",
  contact: "email.layout.label.support",
  contactConfirmation: "email.layout.label.support",
  adminNotification: "email.layout.label.admin",
  broadcast: "email.layout.label.productUpdate",
  broadcastTest: "email.layout.label.productUpdate",
};

function headerLabel(template: string | undefined): MessageKey | undefined {
  if (!template) return undefined;
  if (template.startsWith("v3-sunset-notice")) {
    return "email.layout.label.productUpdate";
  }
  return Object.hasOwn(HEADER_LABELS, template)
    ? HEADER_LABELS[template]
    : undefined;
}

/**
 * The footer's reason on mail the recipient can turn off, naming the switch
 * that governs it ("scan reports are on for your account") instead of saying
 * only that they have an account. One whole sentence per switch, since the
 * agreement between the phrase and its verb differs by language.
 * A column with no entry, or a message with no column, keeps the generic line.
 */
const PREFERENCE_REASONS: Partial<Record<NotificationColumn, MessageKey>> = {
  email_scan_complete: "email.layout.reason.scanComplete",
  email_critical_findings: "email.layout.reason.criticalFindings",
  email_regression_alert: "email.layout.reason.regressionAlert",
  email_schedules: "email.layout.reason.schedules",
  email_posture_digest: "email.layout.reason.postureDigest",
  email_cert_expiry: "email.layout.reason.certExpiry",
  email_api_keys: "email.layout.reason.apiKeys",
  email_api_limit_warning: "email.layout.reason.apiLimitWarning",
  email_webhooks: "email.layout.reason.webhooks",
  email_webhook_failure: "email.layout.reason.webhookFailure",
  email_data_requests: "email.layout.reason.dataRequests",
  email_account_deletion: "email.layout.reason.accountDeletion",
  email_team_invite: "email.layout.reason.teamInvite",
  email_team_changes: "email.layout.reason.teamChanges",
  email_product_updates: "email.layout.reason.productUpdates",
  email_tips_guides: "email.layout.reason.tipsGuides",
  email_reminders: "email.layout.reason.reminders",
  email_referrals: "email.layout.reason.referrals",
};

function preferenceReason(
  column: NotificationColumn | undefined,
  t: Translator,
): string | undefined {
  const key = column ? PREFERENCE_REASONS[column] : undefined;
  return key ? t(key) : undefined;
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
  const label = headerLabel(template);
  return emailLayout({
    label: label ? escapeHtml(t(label)) : "",
    reasonHtml: preferenceReason(column, t),
    recipient,
    content,
    appName: APP_NAME,
    appUrl: APP_URL,
    logoSrc: resolveEmailLogoSrc(LOGO_URL, APP_URL),
    supportEmail: supportEmail(),
    unsubscribeUrl: unsubscribeUrl ?? null,
    preheaderHtml: preheaderBlock(preheader ?? ""),
    title,
    lang: locale,
    footer: {
      reasonAccount: t("email.layout.reasonAccount", { app }),
      reasonService: t("email.layout.reasonService", { app }),
      managePreferences: t("email.layout.managePreferences"),
      sentTo: t("email.layout.sentTo"),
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
// wasn't you" aside, both of which name the support address.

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
 * "Firefox 155 on Windows" (in the reader's language) from a raw user-agent
 * string. The browser and platform names are names and stay as they are.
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
function describeUserAgent(userAgent: string, t: Translator): string {
  const ua = userAgent.trim();
  if (!ua) return t("email.security.unknownDevice");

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

  if (browser && platform) {
    return t("email.security.browserOnPlatform", { browser, platform });
  }
  if (browser) return browser;
  if (platform) return t("email.security.unknownBrowserOn", { platform });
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
function deviceRow(userAgent: string, t: Translator): EmailDetailRow {
  const described = describeUserAgent(userAgent, t);
  const raw = userAgent.trim();
  const showRaw = raw && raw !== described;
  return {
    label: t("email.label.device"),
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
function securityDetailRows(
  details: SecurityAlertDetails,
  t: Translator,
): EmailDetailRow[] {
  return [
    {
      label: t("email.label.ipAddress"),
      value: escapeHtml(details.ipAddress),
      mono: true,
    },
    deviceRow(details.userAgent, t),
  ];
}

function securityDetailsBlock(
  details: SecurityAlertDetails,
  t: Translator,
): string {
  return emailDetailPanel(securityDetailRows(details, t));
}

/** The IP and device rows for the plain-text part, which has to say the same
 * thing the HTML panel says. */
function securityText(details: SecurityAlertDetails, t: Translator): string {
  return [
    field(t, t("email.label.ipAddress"), details.ipAddress),
    field(t, t("email.label.device"), describeUserAgent(details.userAgent, t)),
  ].join("\n");
}

/**
 * One "Label: value" line of a plain-text part. The separator is part of the
 * message because French puts a space before the colon and Japanese uses a
 * full-width one.
 */
function field(t: Translator, label: string, value: string | number): string {
  return t("email.field", { label, value: String(value) });
}

// The "if this wasn't you" aside shared by the account-change notices. Prose in
// a warning-accent note, no rhetorical question label.
function securityWarningBlock(t: Translator): string {
  return emailNote(
    t("email.security.warning", { support: supportLink() }),
    "warn",
  );
}

/** The same aside for the plain-text part, with the bare address. */
function securityWarningText(t: Translator): string {
  return t("email.security.warning", { support: supportEmail() });
}

/**
 * Every template and the shell take their translator here, so this is where the
 * saved support address is read before supportEmail() names it: a worker's
 * first mail after a restart may be the first thing to touch the settings.
 */
async function getTranslator(locale: Locale) {
  await getSetting("SUPPORT_EMAIL");
  return translatorFor(locale);
}

/**
 * The translator a template writes with, for the recipient's language. Typed
 * from the English catalog, so a key that does not exist fails to compile.
 */
type Translator = Awaited<ReturnType<typeof getTranslator>>;
type MessageKey = Parameters<Translator>[0];

// A support-address link inside note or paragraph copy.
function supportLink(): string {
  return emailLink(`mailto:${supportEmail()}`, supportEmail());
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
export interface EmailLogDelivery {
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
 *
 * Resolves whether the row was written, because a retry exists only once it
 * is: a failed send is reported as queued only when its payload is stored.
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
  /** Kept to send it again, for a failure lib/email/retry-policy.ts retries. */
  retry?: StoredEmail;
}): Promise<boolean> {
  try {
    const { default: pool } = await import("@/lib/database/db");
    const redactedHtml = redactEmailHtml(params.html);
    const delivery = params.delivery ?? {};
    // next_retry_at is NULL, and the row is never picked up, unless a payload
    // was kept: NULL times an interval is NULL.
    await pool.query(
      `INSERT INTO email_logs
         (recipient, subject, status, error_message, redacted_preview, redacted_html,
          template, from_address, smtp_host, smtp_code, smtp_command, smtp_response,
          error_code, message_id, retry_payload, next_retry_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
               NOW() + $16::float8 * INTERVAL '1 millisecond')`,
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
        delivery.messageId ?? params.retry?.messageId ?? null,
        params.retry ? JSON.stringify(params.retry) : null,
        params.retry ? retryDelayAfter(1) : null,
      ],
    );
    return true;
  } catch (err) {
    logError("email", "could not write the email log row", err, {
      template: params.template,
      status: params.status,
    });
    return false;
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

/**
 * Resolves when the relay accepted the message, or when it failed for a reason
 * on our side and was queued to be sent again (lib/email/retry-policy.ts).
 * Rejects when it was refused for good, could not be queued, or is a kind that
 * is never retried, such as a sign-in code.
 */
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
      : defaultSender());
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

  // Set here rather than left to nodemailer so a later retry of this message
  // carries the same one (see StoredEmail).
  const message: StoredEmail = {
    from,
    to,
    subject,
    text: finalText,
    html: finalHtml,
    replyTo,
    headers,
    messageId: `<${randomUUID()}@${fromAddress.split("@").pop() || "localhost"}>`,
  };

  try {
    const info: unknown = await withSmtpRetry(() =>
      transporter.sendMail(message),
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
    const retry =
      isRetryableTemplate(template) && isRetryableSendError(err)
        ? message
        : undefined;
    const queued = await logEmailAttempt({
      ...attempt,
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
      delivery,
      retry,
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
      queuedForRetry: queued && retry !== undefined,
    });
    // Queued to be sent again (lib/email/retry-worker.ts), so it is on its
    // way and the caller is told so. A caller that releases a claim when this
    // throws and tries again itself would otherwise send it a second time.
    if (queued && retry) return;
    throw err;
  }
}

/**
 * Sends a message kept by a failed sendEmail, exactly as it was built, for
 * lib/email/retry-worker.ts. Resolves the outcome rather than throwing, so the
 * worker can write it to the row.
 */
export async function resendStoredMessage(
  mail: StoredEmail,
): Promise<
  | { sent: true; delivery: EmailLogDelivery }
  | { sent: false; error: unknown; delivery: EmailLogDelivery }
> {
  if (!transporter) {
    return {
      sent: false,
      error: new Error("Email service not configured"),
      delivery: {},
    };
  }
  try {
    const info: unknown = await transporter.sendMail(mail);
    noteRelaySuccess();
    return { sent: true, delivery: deliveryFromInfo(info) };
  } catch (error) {
    const delivery = deliveryFromError(error);
    noteRelayFailure(delivery, undefined);
    return { sent: false, error, delivery };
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
export async function contactEmail(
  locale: Locale,
  input: {
    submissionId: number;
    /** The category id the form sent (bug, security, ...), not its label. */
    category: string;
  },
) {
  const t = await getTranslator(locale);
  const category = contactCategoryLabel(t, input.category);
  const inboxUrl = supportInboxUrl("contact");
  const id = input.submissionId;
  const button = t("emailSupport.contact.button");

  return {
    template: "contact",
    locale,
    preheader: t("emailSupport.contact.preheader"),
    subject: t("emailSupport.contact.subject", { id, category }),
    text: `${t("emailSupport.contact.lead", { id, category })}\n\n${field(t, button, inboxUrl)}`,
    html: `
      ${emailHeading(t("emailSupport.contact.heading"))}
      ${emailLead(t("emailSupport.contact.lead", { id, category: escapeHtml(category) }))}
      ${emailButton(inboxUrl, button)}
      ${emailNote(t("emailSupport.contact.note"))}
    `,
  };
}

/**
 * The words for a contact-form category id (components/contact/contact-types.ts
 * lists what the form offers), "Other" for one we do not know. Object.hasOwn,
 * not a bare index: "constructor" or "toString" would otherwise resolve to an
 * Object.prototype function. "ticket" is absent on purpose: that option opens
 * a tracked support thread through a different route.
 */
const CONTACT_CATEGORY_KEYS: Record<string, MessageKey> = {
  bug: "emailSupport.contactCategory.bug",
  feature: "emailSupport.contactCategory.feature",
  security: "emailSupport.contactCategory.security",
  help: "emailSupport.contactCategory.help",
  billing: "emailSupport.contactCategory.billing",
  enterprise: "emailSupport.contactCategory.enterprise",
  staff_application: "emailSupport.contactCategory.staff_application",
  feedback: "emailSupport.contactCategory.feedback",
};

function contactCategoryLabel(t: Translator, category: string): string {
  return t(
    Object.hasOwn(CONTACT_CATEGORY_KEYS, category)
      ? CONTACT_CATEGORY_KEYS[category]
      : "emailSupport.contactCategory.other",
  );
}

/** The reply window both the contact receipt and a new ticket promise. */
const SUPPORT_REPLY_HOURS = { from: 24, to: 48 } as const;

/**
 * The receipt sent to whoever filled in the contact form.
 *
 * It goes to an address nobody has verified, so it says nothing the sender
 * typed except a category from our own fixed list. There is no greeting
 * either: a name field that reads "Claim your payout at example.tld/x" was
 * being delivered from our domain to a stranger's inbox as "Hi Claim your
 * payout at example.tld/x".
 */
export async function contactConfirmationEmail(
  locale: Locale,
  input: { category: string },
) {
  const t = await getTranslator(locale);
  const category = contactCategoryLabel(t, input.category);
  const responseTime =
    input.category === "security"
      ? t("emailSupport.contactConfirmation.responseSecurity", {
          hours: SECURITY_ACK_HOURS,
        })
      : t("emailSupport.contactConfirmation.response", SUPPORT_REPLY_HOURS);
  // There is no inbound mail handling, so a reply was never going to land on
  // any thread: it went to the no-reply sender. Reply-To sends it to a mailbox
  // someone reads, and the copy promises only that.
  const followUp = t("emailSupport.contactConfirmation.followUp");
  const subject = t("emailSupport.contactConfirmation.subject");

  return {
    template: "contactConfirmation",
    locale,
    replyTo: supportEmail(),
    preheader: responseTime,
    subject,
    text: `${t("emailSupport.contactConfirmation.lead", { category })}\n\n${responseTime} ${followUp}\n\n${t("emailSupport.contactConfirmation.signoff", { app: APP_NAME })}`,
    html: `
      ${emailHeading(subject)}
      ${emailLead(t("emailSupport.contactConfirmation.lead", { category: escapeHtml(category) }))}
      ${emailDetailPanel([
        { label: t("email.label.requestType"), value: escapeHtml(category) },
        {
          label: t("email.label.status"),
          value: t("email.status.inReview"),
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
  // Required: a default here is how a caller forgets to look the recipient up.
  locale: Locale,
  name: string,
  verifyLink: string,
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
export async function signupAttemptOnExistingAccountEmail(
  locale: Locale,
  name: string,
  loginLink: string,
  resetLink: string,
) {
  const t = await getTranslator(locale);
  const lead = (who: string) =>
    who
      ? t("emailAccount.signupAttempt.leadNamed", { name: who, app: APP_NAME })
      : t("emailAccount.signupAttempt.lead", { app: APP_NAME });
  // Same scheme guard teamInviteEmail uses. The signup route builds both links
  // from secretLinkAppUrl(), which reads only the process environment, but a
  // template that renders an href must never assume its caller.
  const safeLoginLink = /^https?:\/\//i.test(loginLink)
    ? loginLink
    : "#invalid";
  const safeResetLink = /^https?:\/\//i.test(resetLink)
    ? resetLink
    : "#invalid";
  const ignore = t("emailAccount.signupAttempt.ignore");
  return {
    template: "signupAttemptOnExistingAccount",
    locale,
    preheader: t("emailAccount.signupAttempt.preheader"),
    subject: t("emailAccount.signupAttempt.subject", { app: APP_NAME }),
    text: `${lead(name)}\n\n${t("emailAccount.signupAttempt.textSignIn")}\n${loginLink}\n\n${t("emailAccount.signupAttempt.textReset")}\n${resetLink}\n\n${ignore}`,
    html: `
      ${emailHeading(t("emailAccount.signupAttempt.heading"))}
      ${emailLead(lead(escapeHtml(name)))}
      ${emailButton(safeLoginLink, t("emailAccount.signupAttempt.button"))}
      ${emailParagraph(
        t("emailAccount.signupAttempt.forgot", {
          link: emailLink(
            safeResetLink,
            t("emailAccount.signupAttempt.resetLink"),
          ),
        }),
      )}
      ${emailNote(ignore)}
      ${emailFallbackLink(safeLoginLink, t("email.layout.fallbackLink"))}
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
export async function addressInUseNoticeEmail(locale: Locale) {
  const t = await getTranslator(locale);
  const body = t("emailAccount.addressInUse.body", { app: APP_NAME });
  return {
    template: "addressInUseNotice",
    locale,
    preheader: t("emailAccount.addressInUse.preheader"),
    subject: t("emailAccount.addressInUse.subject", { app: APP_NAME }),
    text: body,
    html: `
      ${emailHeading(t("emailAccount.addressInUse.heading"))}
      ${emailLead(escapeHtml(body))}
    `,
  };
}

export async function passwordResetEmail(
  locale: Locale,
  resetLink: string,
  // PASSWORD_RESET_HOURS is admin-editable. Same reasoning as the code and
  // invite templates: mail that states a window the link does not have is
  // worse than mail that states none.
  hours: number = CONFIG_PASSWORD_RESET_HOURS,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.passwordReset.lead", { app: APP_NAME });
  const button = t("emailAccount.passwordReset.button");
  const note = t("emailAccount.passwordReset.note", { hours });
  return {
    template: "passwordReset",
    locale,
    preheader: t("emailAccount.passwordReset.preheader", { hours }),
    subject: t("emailAccount.passwordReset.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, button, resetLink)}\n\n${note}`,
    html: `
      ${emailHeading(t("emailAccount.passwordReset.heading"))}
      ${emailLead(lead)}
      ${emailButton(resetLink, button)}
      ${emailNote(note, "warn")}
      ${emailFallbackLink(resetLink, t("email.layout.fallbackLink"))}
    `,
  };
}

export async function passwordChangedEmail(
  locale: Locale,
  hasTwoFactor: boolean,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const securityInfo = hasTwoFactor
    ? t("emailAccount.passwordChanged.twoFactorOn")
    : t("emailAccount.passwordChanged.signedOut");
  const lead = t("emailAccount.passwordChanged.lead", { app: APP_NAME });

  return {
    template: "passwordChanged",
    locale,
    preheader: securityInfo,
    subject: t("emailAccount.passwordChanged.subject", { app: APP_NAME }),
    text: `${lead}\n\n${securityInfo}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.passwordChanged.heading"))}
      ${emailLead(lead)}
      ${emailNote(securityInfo)}
      ${securityDetailsBlock(details, t)}
      ${securityWarningBlock(t)}
    `,
  };
}

export async function teamInviteEmail(
  locale: Locale,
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
  const t = await getTranslator(locale);
  // Both names are typed by the sender and the invitee's address has been
  // verified by nobody, so a team called "Claim your payout at example.tld/x"
  // would otherwise open the subject line of a message from our domain. A name
  // that carries a link, an address or a long run of digits is not printed;
  // the copy falls back to wording that needs no name.
  const team = safeDisplayName(teamName);
  const inviter = safeDisplayName(invitedBy);
  const safeInviteLink = /^https?:\/\//i.test(inviteLink)
    ? inviteLink
    : "#invalid";
  const days = expiryDays;
  const expiryCopy = t("emailTeam.expiry", { days });
  const lead = (who: string) =>
    who
      ? t("emailTeam.invite.lead", { inviter: who })
      : t("emailTeam.invite.leadSomeone");
  const button = t("emailTeam.acceptButton");
  // The heading names the team, so the plain-text part opens with it too.
  const heading = (name: string) =>
    name
      ? t("emailTeam.invite.headingNamed", { team: name, app: APP_NAME })
      : t("emailTeam.invite.heading", { app: APP_NAME });
  return {
    template: "teamInvite",
    locale,
    preheader: inviter
      ? t("emailTeam.invite.preheaderBy", { inviter, days })
      : t("emailTeam.invite.preheader", { days }),
    subject: team
      ? t("emailTeam.invite.subjectNamed", { team, app: APP_NAME })
      : t("emailTeam.invite.subject", { app: APP_NAME }),
    text: `${heading(team)}\n\n${lead(inviter)}\n\n${field(t, button, inviteLink)}\n\n${expiryCopy}`,
    html: `
      ${emailHeading(heading(team ? escapeHtml(team) : ""))}
      ${emailLead(lead(inviter ? emailStrong(escapeHtml(inviter)) : ""))}
      ${emailButton(safeInviteLink, button)}
      ${emailNote(expiryCopy)}
      ${emailFallbackLink(inviteLink, t("email.layout.fallbackLink"))}
    `,
  };
}

export async function staffInviteEmail(
  locale: Locale,
  roleLabel: string,
  inviteLink: string,
  invitedBy: string,
) {
  const t = await getTranslator(locale);
  const safeInviteLink = /^https?:\/\//i.test(inviteLink)
    ? inviteLink
    : "#invalid";
  const days = STAFF_INVITE_EXPIRY_DAYS;
  const expiry = t("emailTeam.expiry", { days });
  const button = t("emailTeam.acceptButton");
  return {
    template: "staffInvite",
    locale,
    preheader: t("emailTeam.staffInvite.preheader", {
      inviter: invitedBy,
      role: roleLabel,
      days,
    }),
    subject: t("emailTeam.staffInvite.subject", {
      app: APP_NAME,
      role: roleLabel,
    }),
    text: `${t("emailTeam.staffInvite.lead", { inviter: invitedBy, app: APP_NAME, role: roleLabel })}\n\n${field(t, button, inviteLink)}\n\n${expiry}`,
    html: `
      ${emailHeading(t("emailTeam.staffInvite.heading", { app: APP_NAME }))}
      ${emailLead(
        t("emailTeam.staffInvite.lead", {
          inviter: emailStrong(escapeHtml(invitedBy)),
          app: APP_NAME,
          role: escapeHtml(roleLabel),
        }),
      )}
      ${emailButton(safeInviteLink, button)}
      ${emailNote(expiry, "warn")}
      ${emailFallbackLink(inviteLink, t("email.layout.fallbackLink"))}
    `,
  };
}

export async function profileNameChangedEmail(
  locale: Locale,
  oldName: string,
  newName: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.profileNameChanged.lead", { app: APP_NAME });
  const previousLabel = t("email.label.previousName");
  const newLabel = t("email.label.newName");
  return {
    template: "profileNameChanged",
    locale,
    preheader: t("emailAccount.profileNameChanged.preheader", {
      previous: oldName,
      current: newName,
    }),
    subject: t("emailAccount.profileNameChanged.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, previousLabel, oldName)}\n${field(t, newLabel, newName)}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.profileNameChanged.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: previousLabel, value: escapeHtml(oldName) },
        {
          label: newLabel,
          value: escapeHtml(newName),
          accent: "ok",
        },
        ...securityDetailRows(details, t),
      ])}
      ${securityWarningBlock(t)}
    `,
  };
}

export async function profileEmailChangedEmail(
  locale: Locale,
  oldEmail: string,
  newEmail: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.profileEmailChanged.lead", { app: APP_NAME });
  const previousLabel = t("email.label.previousEmail");
  const newLabel = t("email.label.newEmail");
  return {
    template: "profileEmailChanged",
    locale,
    preheader: t("emailAccount.profileEmailChanged.preheader", {
      previous: oldEmail,
      current: newEmail,
    }),
    subject: t("emailAccount.profileEmailChanged.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, previousLabel, oldEmail)}\n${field(t, newLabel, newEmail)}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.profileEmailChanged.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: previousLabel, value: escapeHtml(oldEmail) },
        {
          label: newLabel,
          value: escapeHtml(newEmail),
          accent: "ok",
        },
        ...securityDetailRows(details, t),
      ])}
      ${securityWarningBlock(t)}
    `,
  };
}

export async function profilePasswordChangedEmail(
  locale: Locale,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.profilePasswordChanged.lead", { app: APP_NAME });
  const note = t("emailAccount.profilePasswordChanged.note");
  return {
    template: "profilePasswordChanged",
    locale,
    preheader: t("emailAccount.profilePasswordChanged.preheader", {
      ip: details.ipAddress,
    }),
    subject: t("emailAccount.passwordChanged.subject", { app: APP_NAME }),
    text: `${lead}\n\n${note}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.passwordChanged.heading"))}
      ${emailLead(lead)}
      ${emailNote(note)}
      ${securityDetailsBlock(details, t)}
      ${securityWarningBlock(t)}
    `,
  };
}

export async function twoFactorEnabledEmail(
  locale: Locale,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.twoFactorEnabled.lead", { app: APP_NAME });
  const note = t("emailAccount.twoFactorEnabled.note");
  return {
    template: "twoFactorEnabled",
    locale,
    preheader: t("emailAccount.twoFactorEnabled.preheader"),
    subject: t("emailAccount.twoFactorEnabled.subject", { app: APP_NAME }),
    text: `${lead}\n\n${note}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.twoFactorEnabled.heading"))}
      ${emailLead(lead)}
      ${emailNote(note)}
      ${securityDetailsBlock(details, t)}
      ${securityWarningBlock(t)}
    `,
  };
}

export async function twoFactorDisabledEmail(
  locale: Locale,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.twoFactorDisabled.lead", { app: APP_NAME });
  const body = t("emailAccount.twoFactorDisabled.body");
  return {
    template: "twoFactorDisabled",
    locale,
    preheader: t("emailAccount.twoFactorDisabled.preheader"),
    subject: t("emailAccount.twoFactorDisabled.subject", { app: APP_NAME }),
    text: `${lead}\n\n${body}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.twoFactorDisabled.heading"))}
      ${emailLead(lead)}
      ${emailParagraph(body)}
      ${securityDetailsBlock(details, t)}
      ${securityWarningBlock(t)}
    `,
  };
}

export async function backupCodesRegeneratedEmail(
  locale: Locale,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.backupCodes.lead", { app: APP_NAME });
  const body = t("emailAccount.backupCodes.body");
  return {
    template: "backupCodesRegenerated",
    locale,
    preheader: t("emailAccount.backupCodes.preheader"),
    subject: t("emailAccount.backupCodes.subject", { app: APP_NAME }),
    text: `${lead}\n\n${body}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.backupCodes.heading"))}
      ${emailLead(lead)}
      ${emailParagraph(body)}
      ${securityDetailsBlock(details, t)}
      ${securityWarningBlock(t)}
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
export async function twoFactorRecoveryCodeEmail(locale: Locale, code: string) {
  const t = await getTranslator(locale);
  const howTo = t("emailAccount.recoveryCode.howTo");
  const next = t("emailAccount.recoveryCode.next");
  return {
    template: "twoFactorRecoveryCode",
    locale,
    preheader: t("emailAccount.recoveryCode.preheader"),
    subject: t("emailAccount.recoveryCode.subject", { app: APP_NAME }),
    text: `${t("emailAccount.recoveryCode.lead", { app: APP_NAME })}\n\n${t("emailAccount.recoveryCode.textCode", { code })}\n\n${howTo}\n\n${next}\n\n${t("emailAccount.recoveryCode.warning", { support: supportEmail() })}`,
    html: `
      ${emailHeading(t("emailAccount.recoveryCode.heading"))}
      ${emailLead(t("emailAccount.recoveryCode.lead", { app: APP_NAME }))}
      ${emailCodeBlock(code, t("emailAccount.recoveryCode.caption"))}
      ${emailParagraph(escapeHtml(howTo))}
      ${emailParagraph(escapeHtml(next))}
      ${emailNote(
        t("emailAccount.recoveryCode.warning", {
          support: escapeHtml(supportEmail()),
        }),
        "warn",
      )}
    `,
  };
}

// API Key emails
export async function apiKeyCreatedEmail(
  locale: Locale,
  keyName: string,
  keyPrefix: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.apiKeyCreated.lead", { app: APP_NAME });
  return {
    template: "apiKeyCreated",
    locale,
    // No key name or prefix here: the preheader is what a lock screen shows,
    // and a name like "prod-payments-writer" says more than it should there.
    preheader: t("emailAccount.apiKeyCreated.preheader"),
    subject: t("emailAccount.apiKeyCreated.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, t("email.label.keyName"), keyName)}\n${field(t, t("email.label.keyPrefix"), `${keyPrefix}...`)}\n${securityText(details, t)}\n\n${t("emailAccount.apiKeyCreated.note", { support: supportEmail() })}`,
    html: `
      ${emailHeading(t("emailAccount.apiKeyCreated.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: t("email.label.keyName"), value: escapeHtml(keyName) },
        {
          label: t("email.label.keyPrefix"),
          value: `${escapeHtml(keyPrefix)}...`,
          mono: true,
          accent: "brand",
        },
        ...securityDetailRows(details, t),
      ])}
      ${emailNote(
        t("emailAccount.apiKeyCreated.note", { support: supportLink() }),
        "warn",
      )}
    `,
  };
}

export async function apiKeyDeletedEmail(
  locale: Locale,
  keyName: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const safeName = escapeHtml(keyName);
  return {
    template: "apiKeyDeleted",
    locale,
    preheader: t("emailAccount.apiKeyRevoked.preheader", { key: keyName }),
    subject: t("emailAccount.apiKeyRevoked.subject", { app: APP_NAME }),
    text: `${t("emailAccount.apiKeyRevoked.lead", { key: keyName, app: APP_NAME })}\n\n${securityText(details, t)}\n\n${t("emailAccount.apiKeyRevoked.note", { support: supportEmail() })}`,
    html: `
      ${emailHeading(t("emailAccount.apiKeyRevoked.heading"))}
      ${emailLead(t("emailAccount.apiKeyRevoked.lead", { key: safeName, app: APP_NAME }))}
      ${emailDetailPanel([
        { label: t("email.label.keyName"), value: safeName },
        {
          label: t("email.label.status"),
          value: t("email.status.revoked"),
          accent: "bad",
        },
        ...securityDetailRows(details, t),
      ])}
      ${emailNote(
        t("emailAccount.apiKeyRevoked.note", { support: supportLink() }),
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
export function maskedWebhookEndpoint(
  url: string,
  unreadable = "(unreadable URL)",
): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return unreadable;
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  const shown = segments.slice(
    0,
    Math.min(2, Math.max(0, segments.length - 1)),
  );
  const hidden = segments.length > shown.length || parsed.search !== "";
  const path = shown.length > 0 ? `/${shown.join("/")}` : "";
  return `${parsed.host}${path}${hidden ? "/…" : ""}`;
}

export async function webhookCreatedEmail(
  locale: Locale,
  webhookName: string,
  webhookUrl: string,
  webhookType: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const endpoint = maskedWebhookEndpoint(webhookUrl, t("email.unreadableUrl"));
  const lead = t("emailAccount.webhookCreated.lead", { app: APP_NAME });
  const note = t("emailAccount.webhookCreated.note");
  return {
    template: "webhookCreated",
    locale,
    preheader: t("emailAccount.webhookCreated.preheader", {
      name: webhookName,
      type: webhookType,
    }),
    subject: t("emailAccount.webhookCreated.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, t("email.label.webhookName"), webhookName)}\n${field(t, t("email.label.type"), webhookType)}\n${field(t, t("email.label.endpoint"), endpoint)}\n${securityText(details, t)}\n\n${note}`,
    html: `
      ${emailHeading(t("emailAccount.webhookCreated.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: t("email.label.webhookName"), value: escapeHtml(webhookName) },
        {
          label: t("email.label.type"),
          value: escapeHtml(webhookType),
          accent: "brand",
        },
        {
          label: t("email.label.endpoint"),
          value: escapeHtml(endpoint),
          mono: true,
        },
        ...securityDetailRows(details, t),
      ])}
      ${emailNote(note, "warn")}
    `,
  };
}

export async function webhookDeletedEmail(
  locale: Locale,
  webhookName: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const safeName = escapeHtml(webhookName);
  const note = t("emailAccount.webhookDeleted.note");
  return {
    template: "webhookDeleted",
    locale,
    preheader: t("emailAccount.webhookDeleted.preheader", {
      name: webhookName,
    }),
    subject: t("emailAccount.webhookDeleted.subject", { app: APP_NAME }),
    text: `${t("emailAccount.webhookDeleted.lead", { name: webhookName, app: APP_NAME })}\n\n${securityText(details, t)}\n\n${note}`,
    html: `
      ${emailHeading(t("emailAccount.webhookDeleted.heading"))}
      ${emailLead(t("emailAccount.webhookDeleted.lead", { name: safeName, app: APP_NAME }))}
      ${emailDetailPanel([
        { label: t("email.label.webhookName"), value: safeName },
        {
          label: t("email.label.status"),
          value: t("email.status.deleted"),
          accent: "bad",
        },
        ...securityDetailRows(details, t),
      ])}
      ${emailNote(note, "warn")}
    `,
  };
}

/**
 * A webhook that was edited, as its owner needs to hear it. The quietest way
 * to take scan results out of an account is to repoint a webhook, so an edit
 * to where it goes, what it receives or whether it is live is mailed to the
 * creator even when a teammate made it. A rename is not.
 */
export async function webhookModifiedEmail(
  locale: Locale,
  webhookName: string,
  changes: string[],
  webhookUrl: string,
  details: SecurityAlertDetails & { byTeammate?: boolean },
) {
  const t = await getTranslator(locale);
  const safeName = escapeHtml(webhookName);
  const endpoint = maskedWebhookEndpoint(webhookUrl, t("email.unreadableUrl"));
  const changed = new Intl.ListFormat(locale, {
    style: "long",
    type: "conjunction",
  }).format(
    changes.map((change) =>
      Object.hasOwn(WEBHOOK_CHANGE_KEYS, change)
        ? t(WEBHOOK_CHANGE_KEYS[change])
        : change,
    ),
  );
  const lead = (name: string) =>
    details.byTeammate
      ? t("emailAccount.webhookModified.leadTeammate", { name, app: APP_NAME })
      : t("emailAccount.webhookModified.leadSelf", { name, app: APP_NAME });
  const note = t("emailAccount.webhookModified.note");
  return {
    template: "webhookModified",
    locale,
    preheader: t("emailAccount.webhookModified.preheader", {
      name: webhookName,
      changes: changed,
    }),
    subject: t("emailAccount.webhookModified.subject", { app: APP_NAME }),
    text: `${lead(webhookName)}\n\n${field(t, t("email.label.changed"), changed)}\n${field(t, t("email.label.endpoint"), endpoint)}\n${securityText(details, t)}\n\n${note}`,
    html: `
      ${emailHeading(t("emailAccount.webhookModified.heading"))}
      ${emailLead(lead(safeName))}
      ${emailDetailPanel([
        { label: t("email.label.webhookName"), value: safeName },
        {
          label: t("email.label.changed"),
          value: escapeHtml(changed),
          accent: "warn",
        },
        {
          label: t("email.label.endpoint"),
          value: escapeHtml(endpoint),
          mono: true,
        },
        ...securityDetailRows(details, t),
      ])}
      ${emailNote(note, "warn")}
    `,
  };
}

/** The words for the change names app/api/internal/webhooks/[id] reports. */
const WEBHOOK_CHANGE_KEYS: Record<string, MessageKey> = {
  address: "emailAccount.webhookModified.change.address",
  type: "emailAccount.webhookModified.change.type",
  resumed: "emailAccount.webhookModified.change.resumed",
  paused: "emailAccount.webhookModified.change.paused",
  team: "emailAccount.webhookModified.change.team",
};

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

function statusLabel(status: number | null, t: Translator): string {
  return status === null
    ? t("emailScan.webhookFailed.statusNone")
    : t("emailScan.webhookFailed.statusHttp", { status: String(status) });
}

export async function webhookDeliveryFailedEmail(
  locale: Locale,
  webhookUrl: string,
  details: WebhookFailureDetails,
) {
  const t = await getTranslator(locale);
  const endpoint = maskedWebhookEndpoint(webhookUrl, t("email.unreadableUrl"));
  const firstLabel = statusLabel(details.firstStatus, t);
  const retryLabel = statusLabel(details.retryStatus, t);
  const retried = details.retried !== false;
  const attempts = retried
    ? t("emailScan.webhookFailed.bothFailed")
    : t("emailScan.webhookFailed.noRetry", { status: firstLabel });
  const lead = `${
    details.teammateScan
      ? t("emailScan.webhookFailed.leadTeammate", { app: APP_NAME })
      : t("emailScan.webhookFailed.leadOwn", { app: APP_NAME })
  } ${attempts}`;
  const aftermath = details.paused
    ? t("emailScan.webhookFailed.paused", { app: APP_NAME })
    : details.pauseAfter
      ? t("emailScan.webhookFailed.pauseAfter", {
          count: details.pauseAfter,
          app: APP_NAME,
        })
      : t("emailScan.webhookFailed.stillActive");
  const button = t("emailScan.webhookFailed.button");
  return {
    template: "webhookDeliveryFailed",
    locale,
    preheader: retried
      ? t("emailScan.webhookFailed.preheaderRetried", {
          first: firstLabel,
          retry: retryLabel,
        })
      : t("emailScan.webhookFailed.preheaderNoRetry", {
          first: firstLabel,
          app: APP_NAME,
        }),
    subject: t("emailScan.webhookFailed.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, t("email.label.webhook"), endpoint)}\n${field(t, t("email.label.firstAttempt"), firstLabel)}${retried ? `\n${field(t, t("email.label.retry"), retryLabel)}` : ""}\n\n${aftermath}\n\n${field(t, button, details.manageUrl)}`,
    html: `
      ${emailHeading(t("emailScan.webhookFailed.heading"))}
      ${emailLead(escapeHtml(lead))}
      ${emailDetailPanel([
        {
          label: t("email.label.webhook"),
          value: escapeHtml(endpoint),
          mono: true,
        },
        {
          label: t("email.label.firstAttempt"),
          value: escapeHtml(firstLabel),
          accent: "warn",
        },
        ...(retried
          ? [
              {
                label: t("email.label.retry"),
                value: escapeHtml(retryLabel),
                accent: "warn" as const,
              },
            ]
          : []),
      ])}
      ${emailNote(escapeHtml(aftermath), "warn")}
      ${emailButton(details.manageUrl, button)}
    `,
  };
}

// Scheduled scan emails
export async function scheduleCreatedEmail(
  locale: Locale,
  url: string,
  frequency: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const frequencyLabel = frequencyWord(frequency, t);
  const lead = t("emailScan.scheduleCreated.lead", { app: APP_NAME });
  const note = t("emailScan.scheduleCreated.note");
  return {
    template: "scheduleCreated",
    locale,
    preheader: t("emailScan.scheduleCreated.preheader", {
      url,
      frequency: frequencyLabel,
    }),
    subject: t("emailScan.scheduleCreated.subject", { host: hostOf(url) }),
    text: `${lead}\n\n${field(t, t("email.label.target"), url)}\n${field(t, t("email.label.frequency"), frequencyLabel)}\n${securityText(details, t)}\n\n${note}`,
    html: `
      ${emailHeading(t("emailScan.scheduleCreated.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        {
          label: t("email.label.target"),
          value: escapeHtml(url),
          mono: true,
          accent: "brand",
        },
        {
          label: t("email.label.frequency"),
          value: escapeHtml(frequencyLabel),
        },
        ...securityDetailRows(details, t),
      ])}
      ${emailNote(note, "warn")}
    `,
  };
}

/** The keys of lib/scanner/schedule-timing.ts's FREQUENCIES, as words. */
const FREQUENCY_KEYS: Record<string, MessageKey> = {
  hourly: "email.frequency.hourly",
  "6hourly": "email.frequency.sixHourly",
  daily: "email.frequency.daily",
  weekly: "email.frequency.weekly",
  monthly: "email.frequency.monthly",
};

/** A schedule frequency key in the reader's language; an unknown one as it is. */
function frequencyWord(frequency: string, t: Translator): string {
  return Object.hasOwn(FREQUENCY_KEYS, frequency)
    ? t(FREQUENCY_KEYS[frequency])
    : frequency;
}

export async function scheduleDeletedEmail(
  locale: Locale,
  url: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailScan.scheduleDeleted.lead", { app: APP_NAME });
  const note = t("emailScan.scheduleDeleted.note");
  return {
    template: "scheduleDeleted",
    locale,
    preheader: t("emailScan.scheduleDeleted.preheader", { url }),
    subject: t("emailScan.scheduleDeleted.subject", { host: hostOf(url) }),
    text: `${lead}\n\n${field(t, t("email.label.target"), url)}\n${securityText(details, t)}\n\n${note}`,
    html: `
      ${emailHeading(t("emailScan.scheduleDeleted.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        {
          label: t("email.label.target"),
          value: escapeHtml(url),
          mono: true,
          accent: "brand",
        },
        {
          label: t("email.label.status"),
          value: t("email.status.deleted"),
          accent: "bad",
        },
        ...securityDetailRows(details, t),
      ])}
      ${emailNote(note, "warn")}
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
export async function scheduleDisabledEmail(
  locale: Locale,
  url: string,
  reason: string,
) {
  const t = await getTranslator(locale);
  const lead = t("emailScan.scheduleDisabled.lead");
  const body = t("emailScan.scheduleDisabled.body");
  return {
    template: "scheduleDisabled",
    locale,
    preheader: t("emailScan.scheduleDisabled.preheader"),
    subject: t("emailScan.scheduleDisabled.subject", { host: hostOf(url) }),
    text: `${lead}\n\n${field(t, t("email.label.target"), url)}\n${field(t, t("email.label.reason"), reason)}\n\n${body}`,
    html: `
      ${emailHeading(t("emailScan.scheduleDisabled.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        {
          label: t("email.label.target"),
          value: escapeHtml(url),
          mono: true,
          accent: "brand",
        },
        {
          label: t("email.label.reason"),
          value: escapeHtml(reason),
          accent: "bad",
        },
      ])}
      ${emailParagraph(body)}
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
export async function scheduledScanFailedEmail(
  locale: Locale,
  /** The schedule's frequency key (daily, weekly, ...). */
  frequency: string,
  url: string,
  reason: string,
) {
  const t = await getTranslator(locale);
  const schedule = frequencyWord(frequency, t);
  const lead = t("emailScan.scheduledFailed.lead");
  const body = t("emailScan.scheduledFailed.body");
  return {
    template: "scheduledScanFailed",
    locale,
    preheader: t("emailScan.scheduledFailed.preheader"),
    subject: t("emailScan.scheduledFailed.subject", { host: hostOf(url) }),
    text: `${lead}\n\n${field(t, t("email.label.target"), url)}\n${field(t, t("email.label.schedule"), schedule)}\n${field(t, t("email.label.whatHappened"), reason)}\n\n${body}`,
    html: `
      ${emailHeading(t("emailScan.scheduledFailed.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        {
          label: t("email.label.target"),
          value: escapeHtml(url),
          mono: true,
          accent: "brand",
        },
        { label: t("email.label.schedule"), value: escapeHtml(schedule) },
        {
          label: t("email.label.whatHappened"),
          value: escapeHtml(reason),
          accent: "bad",
        },
      ])}
      ${emailParagraph(body)}
    `,
  };
}

// Data request emails
export async function dataRequestCreatedEmail(
  locale: Locale,
  requestType: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const exporting = requestType === "export";
  const typeLabel = exporting
    ? t("emailAccount.dataRequest.export.type")
    : t("emailAccount.dataRequest.deletion.type");
  const lead = exporting
    ? t("emailAccount.dataRequest.export.lead")
    : t("emailAccount.dataRequest.deletion.lead");
  const body = t("emailAccount.dataRequest.body", {
    days: DATA_REQUEST_DAYS,
  });
  return {
    template: "dataRequestCreated",
    locale,
    preheader: t("emailAccount.dataRequest.preheader", {
      days: DATA_REQUEST_DAYS,
    }),
    subject: exporting
      ? t("emailAccount.dataRequest.export.subject")
      : t("emailAccount.dataRequest.deletion.subject"),
    text: `${lead}\n\n${body}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(
        exporting
          ? t("emailAccount.dataRequest.export.heading")
          : t("emailAccount.dataRequest.deletion.heading"),
      )}
      ${emailLead(lead)}
      ${emailParagraph(body)}
      ${emailDetailPanel([
        { label: t("email.label.requestType"), value: typeLabel },
        {
          label: t("email.label.status"),
          value: t("email.status.pendingReview"),
          accent: "warn",
        },
        ...securityDetailRows(details, t),
      ])}
      ${securityWarningBlock(t)}
    `,
  };
}

/** The GDPR window the data-request notice promises. */
const DATA_REQUEST_DAYS = 30;

// Security notification emails
export async function newLoginEmail(
  locale: Locale,
  /** How the session started, which the notice names as its location. */
  via: NewLoginVia,
  ipAddress: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const location =
    via.kind === "apiKeyNetwork"
      ? t("emailAccount.newLogin.via.apiKeyNetwork", { key: via.keyName })
      : t(NEW_LOGIN_VIA_KEYS[via.kind]);
  const sessionsUrl = `${APP_URL}/profile?tab=security`;
  const lead = t("emailAccount.newLogin.lead", { app: APP_NAME });
  const button = t("emailAccount.newLogin.button");
  return {
    template: "newLogin",
    locale,
    preheader: t("emailAccount.newLogin.preheader", {
      location,
      ip: ipAddress,
    }),
    subject: t("emailAccount.newLogin.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, t("email.label.location"), location)}\n${field(t, t("email.label.ipAddress"), ipAddress)}\n${field(t, t("email.label.device"), describeUserAgent(details.userAgent, t))}\n\n${securityWarningText(t)}\n\n${field(t, button, sessionsUrl)}`,
    html: `
      ${emailHeading(t("emailAccount.newLogin.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: t("email.label.location"), value: escapeHtml(location) },
        {
          label: t("email.label.ipAddress"),
          value: escapeHtml(ipAddress),
          mono: true,
        },
        deviceRow(details.userAgent, t),
      ])}
      ${securityWarningBlock(t)}
      ${emailButton(sessionsUrl, button)}
    `,
  };
}

/** Where a new sign-in came from, as the sign-in paths report it. */
export type NewLoginVia =
  | { kind: "twoFactor" | "trustedDevice" | "newSession" | "newNetwork" }
  | { kind: "apiKeyNetwork"; keyName: string };

const NEW_LOGIN_VIA_KEYS: Record<
  Exclude<NewLoginVia["kind"], "apiKeyNetwork">,
  MessageKey
> = {
  twoFactor: "emailAccount.newLogin.via.twoFactor",
  trustedDevice: "emailAccount.newLogin.via.trustedDevice",
  newSession: "emailAccount.newLogin.via.newSession",
  newNetwork: "emailAccount.newLogin.via.newNetwork",
};

export async function failedLoginAttemptsEmail(
  locale: Locale,
  attempts: number,
  ipAddress: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.failedLogins.lead", {
    attempts,
    app: APP_NAME,
  });
  const note = t("emailAccount.failedLogins.note");
  return {
    template: "failedLoginAttempts",
    locale,
    preheader: t("emailAccount.failedLogins.preheader", { attempts }),
    subject: t("emailAccount.failedLogins.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, t("email.label.failedAttempts"), attempts)}\n${field(t, t("email.label.latestIpAddress"), ipAddress)}\n${field(t, t("email.label.device"), describeUserAgent(details.userAgent, t))}\n\n${note}`,
    html: `
      ${emailHeading(t("emailAccount.failedLogins.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: t("email.label.failedAttempts"), value: String(attempts) },
        {
          label: t("email.label.latestIpAddress"),
          value: escapeHtml(ipAddress),
          mono: true,
        },
        deviceRow(details.userAgent, t),
      ])}
      ${emailNote(note, "bad")}
    `,
  };
}

// keyName: an account with several keys (CI, a staging deploy, a laptop) had
// no way to tell from this email which one was stuck in a retry loop.
export async function rateLimitedEmail(
  locale: Locale,
  ipAddress: string,
  _details: SecurityAlertDetails,
  keyName: string,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.rateLimited.lead", { app: APP_NAME });
  const note = t("emailAccount.rateLimited.note", {
    hours: RATE_LIMIT_WINDOW_HOURS,
  });
  const status = t("email.status.rateLimited");
  return {
    template: "rateLimited",
    locale,
    preheader: t("emailAccount.rateLimited.preheader", {
      key: keyName,
      ip: ipAddress,
    }),
    subject: t("emailAccount.rateLimited.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, t("email.label.keyName"), keyName)}\n${field(t, t("email.label.ipAddress"), ipAddress)}\n${field(t, t("email.label.status"), status)}\n\n${note}`,
    html: `
      ${emailHeading(t("emailAccount.rateLimited.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: t("email.label.keyName"), value: escapeHtml(keyName) },
        {
          label: t("email.label.ipAddress"),
          value: escapeHtml(ipAddress),
          mono: true,
        },
        { label: t("email.label.status"), value: status, accent: "warn" },
      ])}
      ${emailNote(note)}
    `,
  };
}

/** The window the API request limit resets in, as the notice states it. */
const RATE_LIMIT_WINDOW_HOURS = 24;

export async function apiKeyRotationEmail(
  locale: Locale,
  keyName: string,
  newKeyCreatedAt: Date | string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const created =
    createFormatters(locale).dateTime(newKeyCreatedAt) ??
    String(newKeyCreatedAt);
  const lead = t("emailAccount.apiKeyRotated.lead", { app: APP_NAME });
  return {
    template: "apiKeyRotation",
    locale,
    preheader: t("emailAccount.apiKeyRotated.preheader", { key: keyName }),
    subject: t("emailAccount.apiKeyRotated.subject", { app: APP_NAME }),
    text: `${lead}\n\n${field(t, t("email.label.keyName"), keyName)}\n${field(t, t("email.label.newKeyCreated"), created)}\n${field(t, t("email.label.ipAddress"), details.ipAddress)}\n\n${t("emailAccount.apiKeyRotated.note", { support: supportEmail() })}`,
    html: `
      ${emailHeading(t("emailAccount.apiKeyRotated.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: t("email.label.keyName"), value: escapeHtml(keyName) },
        { label: t("email.label.newKeyCreated"), value: escapeHtml(created) },
        {
          label: t("email.label.ipAddress"),
          value: escapeHtml(details.ipAddress),
          mono: true,
        },
      ])}
      ${emailNote(
        t("emailAccount.apiKeyRotated.note", { support: supportLink() }),
        "warn",
      )}
    `,
  };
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

export async function email2FACodeEmail(
  locale: Locale,
  code: string,
  // EMAIL_2FA_CODE_EXPIRY_MINUTES is admin-editable, and the call sites
  // already resolve it one line above their INSERT. Hardcoding "10 minutes"
  // meant an operator who tightened the window for a compliance requirement
  // shipped mail telling every user it lasted twice as long, which users
  // then report as codes "expiring early".
  expiryMinutes: number = CONFIG_EMAIL_2FA_CODE_EXPIRY_MINUTES,
) {
  const t = await getTranslator(locale);
  const minutes = expiryMinutes;
  const note = t("emailAccount.signInCode.note", { app: APP_NAME });
  const neverShare = t("emailAccount.signInCode.neverShare");
  return {
    template: "email2FACode",
    locale,
    preheader: t("emailAccount.signInCode.preheader", { minutes }),
    // Never the code itself: a subject is on the lock screen, in the inbox
    // list and in search, which is why derivePreheader already keeps codes
    // out of the preheader.
    subject: t("emailAccount.signInCode.subject", { app: APP_NAME }),
    text: `${t("emailAccount.signInCode.textCode", { app: APP_NAME, code, minutes })}\n\n${neverShare} ${note}`,
    html: `
      ${emailHeading(t("emailAccount.signInCode.heading"))}
      ${emailLead(t("emailAccount.signInCode.lead"))}
      ${emailCodeBlock(code, t("emailAccount.signInCode.caption", { minutes }))}
      ${emailNote(`${emailStrong(neverShare)} ${note}`, "warn")}
    `,
  };
}

export async function billingVerificationCodeEmail(
  locale: Locale,
  code: string,
  expiryMinutes: number = CONFIG_BILLING_VERIFY_CODE_EXPIRY_MINUTES,
) {
  const t = await getTranslator(locale);
  const minutes = expiryMinutes;
  const note = t("emailBilling.code.note");
  const body = t("emailBilling.code.body");
  return {
    template: "billingVerificationCode",
    locale,
    preheader: t("emailBilling.code.preheader", { minutes }),
    subject: t("emailBilling.code.subject", { app: APP_NAME }),
    text: `${t("emailBilling.code.textCode", { app: APP_NAME, code, minutes })}\n\n${note} ${body}\n\n${t("emailBilling.code.ignore")}`,
    html: `
      ${emailHeading(t("emailBilling.code.heading"))}
      ${emailLead(t("emailBilling.code.lead"))}
      ${emailCodeBlock(code, t("emailBilling.code.caption", { minutes }))}
      ${emailNote(note, "warn")}
      ${emailParagraph(body)}
    `,
  };
}

export async function email2FAEnabledEmail(
  locale: Locale,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.emailTwoFactorEnabled.lead", { app: APP_NAME });
  return {
    template: "email2FAEnabled",
    locale,
    preheader: t("emailAccount.emailTwoFactorEnabled.preheader"),
    subject: t("emailAccount.emailTwoFactorEnabled.subject", { app: APP_NAME }),
    text: `${lead}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.emailTwoFactorEnabled.heading"))}
      ${emailLead(lead)}
      ${securityDetailsBlock(details, t)}
      ${securityWarningBlock(t)}
    `,
  };
}

export async function email2FADisabledEmail(
  locale: Locale,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.emailTwoFactorDisabled.lead", {
    app: APP_NAME,
  });
  const body = t("emailAccount.emailTwoFactorDisabled.body");
  return {
    template: "email2FADisabled",
    locale,
    preheader: t("emailAccount.emailTwoFactorDisabled.preheader"),
    subject: t("emailAccount.emailTwoFactorDisabled.subject", {
      app: APP_NAME,
    }),
    text: `${lead}\n\n${body}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.emailTwoFactorDisabled.heading"))}
      ${emailLead(lead)}
      ${emailParagraph(body)}
      ${securityDetailsBlock(details, t)}
      ${securityWarningBlock(t)}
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

export async function adminNotificationEmail(
  locale: Locale,
  input: AdminNotificationInput,
) {
  const t = await getTranslator(locale);
  const title = escapeHtml(input.title);
  const message = escapeHtml(input.message).replace(/\n/g, "<br>");
  const timestamp =
    createFormatters(locale).dateTime(input.timestamp) ??
    input.timestamp.toISOString();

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
  const from = (admin: string) =>
    t("emailAccount.adminMessage.from", { admin, app: APP_NAME });

  return {
    template: "adminNotification",
    locale,
    preheader: t("emailAccount.adminMessage.preheader", {
      admin: input.adminName,
      app: APP_NAME,
    }),
    subject: input.title,
    text: `${t("email.greeting", { name: input.userName })}\n\n${input.title}\n\n${input.message}\n\n${field(t, t("email.label.from"), from(input.adminName))}\n${field(t, t("email.label.sent"), timestamp)}\n\n${t("emailAccount.adminMessage.footer", { support: supportEmail() })}`,
    html: `
      ${emailHeading(title)}
      ${emailLead(
        t("emailAccount.adminMessage.lead", {
          name: escapeHtml(input.userName),
          app: APP_NAME,
        }),
      )}
      ${emailNote(message, accent)}
      ${emailDetailPanel([
        {
          label: t("email.label.from"),
          value: from(escapeHtml(input.adminName)),
        },
        { label: t("email.label.sent"), value: escapeHtml(timestamp) },
      ])}
      ${emailParagraph(
        t("emailAccount.adminMessage.footer", { support: supportLink() }),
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

export async function scanCompleteEmail(
  locale: Locale,
  url: string,
  summary: ScanCompleteSummary,
  duration: number,
  scanHistoryId?: number,
) {
  const t = await getTranslator(locale);
  const severityLabel = await getSeverityLabeller(locale);
  const viewLink = scanHistoryId
    ? `${APP_URL}/history/${scanHistoryId}`
    : `${APP_URL}/history`;
  const count = summary.total;
  const took = t("email.duration", { seconds: duration / 1000 });
  const host = hostOf(url);
  const monoHost = emailMono(escapeHtml(host));

  // One strip for the scan report, the scheduled-scan report and the bulk
  // report, so the same five severities are never drawn from two ramps.
  const strip = severityStrip(
    summary,
    t("emailScan.scanComplete.strip", { count }),
    severityWords(severityLabel),
  );

  const lead =
    count === 0
      ? t("emailScan.scanComplete.leadClean", {
          host: monoHost,
          duration: took,
        })
      : `${t("emailScan.scanComplete.leadFindings", { host: monoHost, duration: took, count })}${summary.critical === 0 ? ` ${t("emailScan.scanComplete.noCritical")}` : ""}`;

  const priority = summary.critical + summary.high;
  const priorityNote =
    priority > 0
      ? emailNote(
          t("emailScan.priority", {
            critical: summary.critical,
            high: summary.high,
            total: priority,
          }),
          "bad",
        )
      : "";

  // The first sentence of the plain-text body is what sendEmail turns into
  // the inbox preheader, so it leads with the counts rather than the
  // duration. A recipient scanning an inbox can now tell a clean scan from
  // one with two criticals without opening the mail, which is the judgement
  // this email exists to let them make.
  const breakdown = new Intl.ListFormat(locale, {
    style: "short",
    type: "unit",
  }).format(
    SEVERITY_NAMES.filter((s) => summary[s] > 0).map(
      (s) => `${summary[s]} ${severityLabel(s)}`,
    ),
  );
  const textLead =
    count === 0
      ? t("emailScan.scanComplete.textClean", { url, duration: took })
      : t("emailScan.scanComplete.textFindings", {
          breakdown,
          url,
          duration: took,
        });
  const findings = t("emailScan.scanComplete.findings", { count });
  const button = t("emailScan.openReport");

  return {
    template: "scanComplete",
    locale,
    preheader: textLead,
    subject: t("emailScan.scanComplete.subject", { host, count }),
    text: `${textLead}\n\n${severityTable(summary, severityLabel, t)}\n\n${field(t, button, viewLink)}`,
    html: `
      ${emailHeading(t("emailScan.scanComplete.heading", { count, host: monoHost }))}
      ${emailLead(lead)}
      ${strip}
      ${emailButton(viewLink, button)}
      ${emailDetailPanel([
        {
          label: t("email.label.target"),
          value: escapeHtml(url),
          mono: true,
        },
        { label: t("email.label.findings"), value: findings },
        { label: t("email.label.scanTime"), value: took },
      ])}
      ${priorityNote}
    `,
  };
}

const SEVERITY_NAMES = ["critical", "high", "medium", "low", "info"] as const;

/** The per-severity counts and the total, one line each, for a text part. */
function severityTable(
  summary: ScanCompleteSummary,
  severityLabel: (severity: SeverityName) => string,
  t: Translator,
): string {
  return [
    `${t("email.label.findings")}:`,
    ...SEVERITY_NAMES.map((s) => `- ${field(t, severityLabel(s), summary[s])}`),
    field(t, t("email.label.total"), summary.total),
  ].join("\n");
}

/** Minimal shape the critical-findings alert needs from a finding -- kept
 *  decoupled from lib/scanner/types.ts's full Vulnerability so this module
 *  doesn't have to import the scanner domain. */
export interface CriticalFindingSummary {
  title: string;
  severity: string;
}

/** The five severity words in the recipient's language, for the HTML strip and rows. */
function severityWords(
  severityLabel: (severity: SeverityName) => string,
): Record<EmailSeverity, string> {
  return {
    critical: severityLabel("critical"),
    high: severityLabel("high"),
    medium: severityLabel("medium"),
    low: severityLabel("low"),
    info: severityLabel("info"),
  };
}

function findingRows(
  label: string,
  items: CriticalFindingSummary[],
  words: Record<EmailSeverity, string>,
): string {
  return emailFindingRows(
    label,
    items.length,
    items.map((f) => ({ severity: f.severity, title: escapeHtml(f.title) })),
    words,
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
function fixHint(critical: number, t: Translator): string {
  const steps = t("emailScan.critical.fixSteps");
  if (critical === 0) return steps;
  return `${t("emailScan.critical.fixCritical", { count: critical })} ${steps}`;
}

function findingListText(
  items: CriticalFindingSummary[],
  severityLabel: (severity: SeverityName) => string,
): string {
  return items
    .map((f) => `  - [${severityLabel(f.severity as SeverityName)}] ${f.title}`)
    .join("\n");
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
export async function criticalFindingsEmail(
  locale: Locale,
  url: string,
  newFindings: CriticalFindingSummary[],
  outstandingFindings: CriticalFindingSummary[],
  scanHistoryId?: number,
) {
  const t = await getTranslator(locale);
  const severityLabel = await getSeverityLabeller(locale);
  const safeUrl = escapeHtml(url);
  const host = hostOf(url);
  const monoHost = emailMono(escapeHtml(host));
  const viewLink = scanHistoryId
    ? `${APP_URL}/history/${scanHistoryId}`
    : `${APP_URL}/history`;
  const button = t("emailScan.openReport");
  const risk = t("emailScan.critical.risk");
  const listNew = t("emailScan.critical.listNew");
  const listOutstanding = t("emailScan.critical.listOutstanding");
  const open = outstandingFindings.length;
  const outstandingText = `${listOutstanding} (${open}):\n${findingListText(outstandingFindings, severityLabel)}`;

  // Nothing new is the Critical findings switch on a rescan that still has a
  // known critical (lib/webhooks/scan-notifications.ts). The wording below
  // would call that "0 new critical/high findings" above an empty panel.
  if (newFindings.length === 0) {
    return {
      template: "criticalFindings",
      locale,
      preheader: t("emailScan.critical.stillOpen.preheader", {
        url,
        count: open,
      }),
      subject: t("emailScan.critical.stillOpen.subject", { host, count: open }),
      text: `${t("emailScan.critical.stillOpen.textIntro")}\n\n${field(t, t("email.label.url"), url)}\n\n${outstandingText}\n\n${risk}\n\n${field(t, button, viewLink)}`,
      html: `
      ${emailHeading(t("emailScan.critical.stillOpen.heading", { host: monoHost }))}
      ${emailLead(t("emailScan.critical.stillOpen.lead", { url: emailStrong(safeUrl), count: open }))}
      ${severityStrip(severityCounts(outstandingFindings), t("emailScan.critical.stillOpen.strip", { count: open }), severityWords(severityLabel))}
      ${emailButton(viewLink, button)}
      ${findingRows(listOutstanding, outstandingFindings, severityWords(severityLabel))}
      ${emailParagraph(fixHint(severityCounts(outstandingFindings).critical, t))}
    `,
    };
  }

  const count = newFindings.length;
  const newCritical = newFindings.filter(
    (f) => f.severity === "critical",
  ).length;
  const newHigh = newFindings.filter((f) => f.severity === "high").length;
  const lead = (target: string) =>
    `${t("emailScan.critical.new.lead", { url: target, count })}${open > 0 ? ` ${t("emailScan.critical.new.leadMore", { count: open })}` : ""}`;

  return {
    template: "criticalFindings",
    locale,
    preheader: t("emailScan.critical.new.preheader", { url, count, open }),
    subject: t("emailScan.critical.new.subject", { host, count }),
    text: `${t("emailScan.critical.new.textIntro")}\n\n${field(t, t("email.label.url"), url)}\n\n${listNew} (${count}):\n${findingListText(newFindings, severityLabel)}\n${open > 0 ? `\n${outstandingText}\n` : ""}\n${risk}\n\n${field(t, button, viewLink)}`,
    html: `
      ${emailHeading(t("emailScan.critical.new.heading", { count, host: monoHost }))}
      ${emailLead(lead(emailStrong(safeUrl)))}
      ${severityStrip({ critical: newCritical, high: newHigh }, t("emailScan.critical.new.strip", { count }), severityWords(severityLabel))}
      ${emailButton(viewLink, button)}
      ${findingRows(listNew, newFindings, severityWords(severityLabel))}
      ${open > 0 ? findingRows(listOutstanding, outstandingFindings, severityWords(severityLabel)) : ""}
      ${emailParagraph(fixHint(newCritical + severityCounts(outstandingFindings).critical, t))}
    `,
  };
}

export async function scheduledScanCompleteEmail(
  locale: Locale,
  /** The schedule's frequency key (daily, weekly, ...), which names it. */
  frequency: string,
  url: string,
  summary: ScanCompleteSummary,
  duration: number,
  scanHistoryId?: number,
  /** Written by the AI review, when the schedule has one. */
  aiSummary?: string | null,
) {
  const t = await getTranslator(locale);
  const severityLabel = await getSeverityLabeller(locale);
  const schedule = frequencyWord(frequency, t);
  const safeSchedule = escapeHtml(schedule);
  const host = hostOf(url);
  const monoHost = emailMono(escapeHtml(host));
  const took = t("email.duration", { seconds: duration / 1000 });
  const viewLink = scanHistoryId
    ? `${APP_URL}/history/${scanHistoryId}`
    : `${APP_URL}/history`;
  const count = summary.total;
  const findings = t("emailScan.scanComplete.findings", { count });
  const button = t("emailScan.openReport");

  const lead =
    count === 0
      ? t("emailScan.scheduledComplete.leadClean", {
          schedule: emailStrong(safeSchedule),
          host: monoHost,
          duration: took,
        })
      : t("emailScan.scheduledComplete.leadFindings", {
          schedule: emailStrong(safeSchedule),
          host: monoHost,
          duration: took,
          count,
        });

  const priority = summary.critical + summary.high;
  const priorityNote =
    priority > 0
      ? emailNote(
          t("emailScan.priority", {
            critical: summary.critical,
            high: summary.high,
            total: priority,
          }),
          "bad",
        )
      : "";

  return {
    template: "scheduledScanComplete",
    locale,
    preheader: t("emailScan.scheduledComplete.preheader", {
      count,
      url,
      duration: took,
    }),
    subject: t("emailScan.scheduledComplete.subject", { host, schedule }),
    text: `${t("emailScan.scheduledComplete.textIntro", { schedule, duration: took })}\n\n${aiSummary ? `${field(t, t("emailScan.scheduledComplete.aiSummary"), aiSummary)}\n\n` : ""}${field(t, t("email.label.url"), url)}\n${severityTable(summary, severityLabel, t)}\n\n${field(t, button, viewLink)}`,
    html: `
      ${emailHeading(t("emailScan.scheduledComplete.heading", { count }))}
      ${emailLead(lead)}
      ${severityStrip(summary, t("emailScan.scanComplete.strip", { count }), severityWords(severityLabel))}
      ${aiSummary ? emailNote(`${emailStrong(t("emailScan.scheduledComplete.aiSummary"))}<br>${escapeHtml(aiSummary)}`) : ""}
      ${emailButton(viewLink, button)}
      ${emailDetailPanel([
        { label: t("email.label.schedule"), value: safeSchedule },
        {
          label: t("email.label.target"),
          value: escapeHtml(url),
          mono: true,
        },
        { label: t("email.label.findings"), value: findings },
        { label: t("email.label.scanTime"), value: took },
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

function postureFindingListText(
  items: PostureDigestFinding[],
  severityLabel: (severity: SeverityName) => string,
): string {
  return items
    .map(
      (f) =>
        `  - [${severityLabel(f.severity as SeverityName)}] ${f.title} (${f.url})`,
    )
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
export async function postureDigestEmail(
  locale: Locale,
  data: PostureDigestData,
) {
  const t = await getTranslator(locale);
  const severityLabel = await getSeverityLabeller(locale);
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

  const monthly = windowDays >= 28;
  const sites = siteCount;
  const count = newFindingsTotal;

  const subject =
    count > 0
      ? t("emailScan.digest.subjectNew", { count, sites })
      : monthly
        ? t("emailScan.digest.subjectQuietMonth", { sites })
        : t("emailScan.digest.subjectQuietWeek", { sites });

  const trendCopy: Record<
    PostureDigestData["trend"],
    { accent: EmailAccent; label: string }
  > = {
    up: { accent: "bad", label: t("emailScan.digest.trendUp") },
    down: { accent: "ok", label: t("emailScan.digest.trendDown") },
    flat: { accent: "neutral", label: t("emailScan.digest.trendFlat") },
  };
  const trend_ = trendCopy[trend];

  const findingsLabel = t("emailScan.digest.listLabel");
  const button = t("emailScan.digest.button");
  const historyUrl = `${APP_URL}/history`;

  const text = `${monthly ? t("emailScan.digest.textIntroMonth", { sites }) : t("emailScan.digest.textIntroWeek", { sites })}\n\n${t("emailScan.digest.textNew", { count })}\n${
    newFindings.length > 0
      ? `\n${postureFindingListText(newFindings, severityLabel)}\n`
      : ""
  }\n${field(t, trend_.label, `${previousOpenCount} -> ${currentOpenCount}`)}\n\n${field(t, button, historyUrl)}`;

  const findingsBlock =
    newFindings.length > 0
      ? emailFindingRows(
          findingsLabel,
          count > newFindings.length
            ? t("emailScan.digest.showing", {
                shown: newFindings.length,
                total: count,
              })
            : count,
          newFindings.map((f) => ({
            severity: f.severity,
            title: escapeHtml(f.title),
            context: escapeHtml(f.url),
          })),
          severityWords(severityLabel),
        )
      : emailNote(t("emailScan.digest.none"), "ok");

  const heading =
    count > 0
      ? monthly
        ? t("emailScan.digest.headingNewMonth", { count, sites })
        : t("emailScan.digest.headingNewWeek", { count, sites })
      : monthly
        ? t("emailScan.digest.headingQuietMonth", { sites })
        : t("emailScan.digest.headingQuietWeek", { sites });
  const lead =
    trend === "flat"
      ? t("emailScan.digest.leadFlat", { count: currentOpenCount })
      : t("emailScan.digest.leadMoved", {
          previous: previousOpenCount,
          current: currentOpenCount,
        });

  const html = `
      ${emailHeading(heading)}
      ${emailLead(lead)}
      ${severityStrip({ critical: newCriticalCount, high: newHighCount }, t("emailScan.digest.strip", { count }), severityWords(severityLabel))}
      ${emailButton(historyUrl, button)}
      ${findingsBlock}
      ${emailDetailPanel([
        { label: t("email.label.sitesMonitored"), value: `${siteCount}` },
        {
          label: t("email.label.newCriticalHigh"),
          value: `${count}`,
          ...(count > 0 ? { accent: "bad" as const } : {}),
        },
        {
          // The trend used to be a callout under this panel repeating the two
          // numbers the panel already carried, which on a quiet week meant
          // two green boxes in a row saying the same thing. The previous
          // count belongs next to the current one.
          label: t("email.label.openNow"),
          value: `${currentOpenCount} ${emailQuiet(t("emailScan.digest.was", { count: previousOpenCount }))}`,
          accent: trend_.accent,
        },
      ])}
    `;

  const preheader = t("emailScan.digest.preheader", {
    previous: previousOpenCount,
    current: currentOpenCount,
    sites,
  });

  return {
    template: "postureDigest",
    locale,
    subject,
    preheader,
    text,
    html,
  };
}

/**
 * A change staff made to someone's account, for the mail that tells them.
 * There is no field for who made it: the notice says our staff did, and never
 * names the staff member.
 */
export interface AdminChangeNotification {
  userName: string;
  changes: { field: string; oldValue: string; newValue: string }[];
  timestamp: Date;
  /** A badge among the changes this account could also show as a Discord role. */
  discordRoleBadge?: string;
}

export async function adminAccountChangeEmail(
  locale: Locale,
  input: AdminChangeNotification,
) {
  const t = await getTranslator(locale);
  const timestamp =
    createFormatters(locale).dateTime(input.timestamp) ??
    input.timestamp.toISOString();
  const empty = t("email.empty");

  // The field names and values are the administrator's own words, written in
  // the admin panel, which stays English (lib/i18n/README.md).
  const changesHtml = emailDetailPanel(
    input.changes.map((c) => ({
      label: escapeHtml(c.field),
      value: emailChange(c.oldValue || empty, c.newValue || empty),
    })),
  );

  const changesText = input.changes
    .map(
      (c) =>
        `  - ${c.field}: "${c.oldValue || empty}" -> "${c.newValue || empty}"`,
    )
    .join("\n");

  const socialUrl = `${APP_URL}${ROUTES.PROFILE}?tab=social`;
  const roleLine = (badge: string, link: string) =>
    t("emailAccount.adminChange.discordRole", { badge, link });
  const roleText = input.discordRoleBadge
    ? `${roleLine(input.discordRoleBadge, `${t("emailAccount.adminChange.discordRoleLink")} (${socialUrl})`)}\n\n`
    : "";
  const roleHtml = input.discordRoleBadge
    ? emailParagraph(
        roleLine(
          escapeHtml(input.discordRoleBadge),
          emailLink(
            socialUrl,
            escapeHtml(t("emailAccount.adminChange.discordRoleLink")),
          ),
        ),
      )
    : "";

  return {
    template: "adminAccountChange",
    locale,
    preheader: t("emailAccount.adminChange.preheader", {
      count: input.changes.length,
    }),
    subject: t("emailAccount.adminChange.subject", { app: APP_NAME }),
    text: `${t("emailAccount.adminChange.lead", { name: input.userName, app: APP_NAME, date: timestamp })}\n\n${t("email.label.changes")}:\n${changesText}\n\n${roleText}${t("emailAccount.adminChange.footer", { support: supportEmail() })}`,
    html: `
      ${emailHeading(t("emailAccount.adminChange.heading"))}
      ${emailLead(
        t("emailAccount.adminChange.lead", {
          name: escapeHtml(input.userName),
          app: APP_NAME,
          date: escapeHtml(timestamp),
        }),
      )}
      ${changesHtml}
      ${roleHtml}
      ${emailParagraph(
        t("emailAccount.adminChange.footer", { support: supportLink() }),
      )}
    `,
  };
}

/**
 * The mail for one change staff made, written as a sentence in the reader's
 * language. It is the same sentence the bell shows (the `accountChange` entry
 * of the notifications catalog, see lib/admin/account-change-notice.ts), so
 * the two never describe one change differently. adminAccountChangeEmail
 * stays for the before-and-after rows the admin panel collects on a save.
 */
export async function adminAccountNoticeEmail(
  locale: Locale,
  input: {
    userName: string;
    change: string;
    values?: Record<string, string | number>;
    timestamp: Date;
  },
) {
  const t = await getTranslator(locale);
  const timestamp =
    createFormatters(locale).dateTime(input.timestamp) ??
    input.timestamp.toISOString();
  const sentence = t("notifications.accountChange.message", {
    ...input.values,
    change: input.change,
  });
  const lead = (name: string, date: string) =>
    t("emailAccount.adminChange.noticeLead", { name, app: APP_NAME, date });
  return {
    template: "adminAccountChange",
    locale,
    preheader: sentence,
    subject: t("emailAccount.adminChange.subject", { app: APP_NAME }),
    text: `${lead(input.userName, timestamp)}\n\n${sentence}\n\n${t("emailAccount.adminChange.footer", { support: supportEmail() })}`,
    html: `
      ${emailHeading(t("emailAccount.adminChange.heading"))}
      ${emailLead(lead(escapeHtml(input.userName), escapeHtml(timestamp)))}
      ${emailParagraph(emailStrong(escapeHtml(sentence)))}
      ${emailParagraph(
        t("emailAccount.adminChange.footer", { support: supportLink() }),
      )}
    `,
  };
}

// Billing / receipt emails. These are transactional: they're the record of a
// real charge, refund, or plan change on the account, so they send through
// sendEmail directly (see app/api/webhooks/stripe/route.ts) rather than the
// preference-gated sendNotificationEmail path -- a paying customer can't opt
// out of a receipt.

// Renders a Stripe minor-unit amount (cents) in its currency. Stripe hands us
// the currency lowercase ("usd"); Intl.NumberFormat wants it uppercase.
function formatMoney(
  amountCents: number,
  currency: string,
  locale: Locale,
): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(amountCents / 100);
  } catch {
    // An unknown/non-ISO currency code would make NumberFormat throw; fall
    // back to a plain amount + code rather than lose the receipt entirely.
    return `${(amountCents / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

export async function paymentReceiptEmail(
  locale: Locale,
  input: {
    planName: string;
    amountCents: number;
    currency: string;
    date: string;
    invoiceUrl?: string | null;
  },
) {
  const t = await getTranslator(locale);
  const safePlan = escapeHtml(input.planName);
  const amount = formatMoney(input.amountCents, input.currency, locale);
  const manageUrl = `${APP_URL}/profile?tab=billing`;
  const hasInvoice =
    !!input.invoiceUrl && /^https?:\/\//i.test(input.invoiceUrl);
  const invoice = t("emailBilling.invoiceButton");
  const manage = t("emailBilling.manageButton");

  return {
    template: "paymentReceipt",
    locale,
    preheader: t("emailBilling.receipt.preheader", {
      amount,
      plan: input.planName,
      date: input.date,
    }),
    subject: t("emailBilling.receipt.subject", { app: APP_NAME }),
    text: `${t("emailBilling.receipt.lead", { amount, plan: input.planName })}\n\n${field(t, t("email.label.plan"), input.planName)}\n${field(t, t("email.label.amount"), amount)}\n${field(t, t("email.label.date"), input.date)}\n${
      hasInvoice ? `\n${field(t, invoice, input.invoiceUrl!)}\n` : ""
    }\n${field(t, manage, manageUrl)}${LEGAL_ENTITY.billedBy && `\n\n${LEGAL_ENTITY.billedBy}`}`,
    html: `
      ${emailHeading(t("emailBilling.receipt.heading"))}
      ${emailLead(t("emailBilling.receipt.lead", { amount, plan: safePlan }))}
      ${emailDetailPanel([
        { label: t("email.label.plan"), value: safePlan },
        { label: t("email.label.amount"), value: amount, accent: "ok" },
        { label: t("email.label.date"), value: escapeHtml(input.date) },
      ])}
      ${
        hasInvoice
          ? emailButton(input.invoiceUrl!, invoice)
          : emailButton(manageUrl, manage)
      }
      ${emailParagraph(
        t("emailBilling.receipt.manage", {
          link: emailLink(manageUrl, t("emailBilling.receipt.billingSettings")),
        }),
      )}
      ${LEGAL_ENTITY.billedBy && emailParagraph(escapeHtml(LEGAL_ENTITY.billedBy))}
    `,
  };
}

export async function paymentFailedEmail(
  locale: Locale,
  input: {
    planName: string;
    amountCents: number;
    currency: string;
    nextAttempt?: string | null;
    /** Whether the webhook's two-strike rule cancels the plan on the next
     *  failure. It never does for a staff account, an active gift or an invoice
     *  that is not a renewal, so the sentence is only true when the caller
     *  knows it applies. */
    secondFailureCancels?: boolean;
  },
) {
  const t = await getTranslator(locale);
  const safePlan = escapeHtml(input.planName);
  const amount = formatMoney(input.amountCents, input.currency, locale);
  const updateUrl = `${APP_URL}/profile?tab=billing`;
  const consequence = input.secondFailureCancels
    ? t("emailBilling.paymentFailed.consequence")
    : null;
  const retry = input.nextAttempt
    ? t("emailBilling.paymentFailed.retryOn", { date: input.nextAttempt })
    : t("emailBilling.paymentFailed.retrySoon");
  const retryLine = consequence ? `${retry} ${consequence}` : retry;
  const button = t("emailBilling.paymentFailed.button");

  const rows: EmailDetailRow[] = [
    { label: t("email.label.plan"), value: safePlan },
    { label: t("email.label.amountDue"), value: amount, accent: "bad" },
  ];
  if (input.nextAttempt) {
    rows.push({
      label: t("email.label.nextRetry"),
      value: escapeHtml(input.nextAttempt),
    });
  }

  return {
    template: "paymentFailed",
    locale,
    preheader: t("emailBilling.paymentFailed.preheader", {
      amount,
      plan: input.planName,
    }),
    subject: t("emailBilling.paymentFailed.subject", { app: APP_NAME }),
    text: `${t("emailBilling.paymentFailed.lead", { amount, plan: input.planName })} ${t("emailBilling.paymentFailed.staysActive")}\n${
      input.nextAttempt
        ? `\n${field(t, t("email.label.nextRetry"), input.nextAttempt)}\n`
        : ""
    }\n${field(t, button, updateUrl)}${consequence ? `\n\n${consequence}` : ""}`,
    html: `
      ${emailHeading(t("emailBilling.paymentFailed.heading"))}
      ${emailLead(t("emailBilling.paymentFailed.lead", { amount, plan: safePlan }))}
      ${emailDetailPanel(rows)}
      ${emailNote(escapeHtml(retryLine), "warn")}
      ${emailButton(updateUrl, button)}
    `,
  };
}

// The second strike: the renewal failed on its retry too, so the webhook
// canceled the subscription. Transactional, like the failure notice before it.
export async function planCancelledEmail(
  locale: Locale,
  input: {
    planName: string;
    amountCents: number;
    currency: string;
  },
) {
  const t = await getTranslator(locale);
  const safePlan = escapeHtml(input.planName);
  const amount = formatMoney(input.amountCents, input.currency, locale);
  const pricingUrl = `${APP_URL}${ROUTES.PRICING}`;
  const note = t("emailBilling.planCancelled.note");
  const button = t("emailBilling.planCancelled.button");

  return {
    template: "planCancelled",
    locale,
    preheader: t("emailBilling.planCancelled.preheader", { amount }),
    subject: t("emailBilling.planCancelled.subject", { plan: input.planName }),
    text: `${t("emailBilling.planCancelled.lead", { amount, plan: input.planName })} ${note}\n\n${field(t, button, pricingUrl)}`,
    html: `
      ${emailHeading(t("emailBilling.planCancelled.heading"))}
      ${emailLead(t("emailBilling.planCancelled.lead", { amount, plan: safePlan }))}
      ${emailDetailPanel([
        { label: t("email.label.plan"), value: safePlan },
        { label: t("email.label.amountDue"), value: amount, accent: "bad" },
        {
          label: t("email.label.status"),
          value: t("email.status.canceled"),
          accent: "bad",
        },
      ])}
      ${emailNote(note, "warn")}
      ${emailButton(pricingUrl, button)}
    `,
  };
}

/**
 * The referral program's mail (lib/referrals/mailer.ts). None of it names the
 * person on the other side of a referral: the referrer sees counts and
 * amounts, and the referee is told only about their own discount.
 */
export async function referralWelcomeEmail(
  locale: Locale,
  input: {
    /** The cheapest paid plan, which the lead uses as its worked example. */
    planName: string;
    discountCents: number;
    currency: string;
    percent: number;
    until: Date | string;
  },
) {
  const t = await getTranslator(locale);
  const amount = formatMoney(input.discountCents, input.currency, locale);
  const date =
    createFormatters(locale, { timeZone: "UTC" }).date(input.until) ??
    String(input.until);
  const pricingUrl = `${APP_URL}${ROUTES.PRICING}`;
  const values = { amount, percent: input.percent, date };
  const safe = {
    ...values,
    amount: escapeHtml(amount),
    date: escapeHtml(date),
  };
  const button = t("emailBilling.referral.welcome.button");
  const plans = t("emailBilling.referral.welcome.plans", values);
  return {
    template: "referralWelcome",
    locale,
    preheader: t("emailBilling.referral.welcome.preheader", values),
    subject: t("emailBilling.referral.welcome.subject", {
      app: APP_NAME,
      amount,
    }),
    text: `${t("emailBilling.referral.welcome.lead", { ...values, plan: input.planName })}\n\n${plans}\n\n${field(t, button, pricingUrl)}`,
    html: `
      ${emailHeading(t("emailBilling.referral.welcome.heading", safe))}
      ${emailLead(
        t("emailBilling.referral.welcome.lead", {
          ...safe,
          plan: escapeHtml(input.planName),
        }),
      )}
      ${emailParagraph(t("emailBilling.referral.welcome.plans", safe))}
      ${emailButton(pricingUrl, button)}
    `,
  };
}

export async function referralSignupsEmail(
  locale: Locale,
  input: {
    count: number;
    /** The UTC day the sign-ups were on. */
    day: Date | string;
    holdDays: number;
  },
) {
  const t = await getTranslator(locale);
  const date =
    createFormatters(locale, { timeZone: "UTC" }).date(input.day) ??
    String(input.day);
  const values = { count: input.count, date, days: input.holdDays };
  const lead = t("emailBilling.referral.signups.lead", values);
  const safeLead = t("emailBilling.referral.signups.lead", {
    ...values,
    date: escapeHtml(date),
  });
  const note = t("emailBilling.referral.signups.note");
  return {
    template: "referralSignups",
    locale,
    preheader: t("emailBilling.referral.signups.preheader"),
    subject: t("emailBilling.referral.signups.subject", values),
    text: `${t("emailBilling.referral.signups.heading", values)}\n\n${lead}\n\n${note}`,
    html: `
      ${emailHeading(t("emailBilling.referral.signups.heading", values))}
      ${emailLead(safeLead)}
      ${emailParagraph(emailQuiet(note))}
    `,
  };
}

export async function referralCreditEarnedEmail(
  locale: Locale,
  input: {
    amountCents: number;
    currency: string;
    /** Set for a referrer with no subscription: when the unspent credit ends. */
    expiresAt?: Date | string | null;
  },
) {
  const t = await getTranslator(locale);
  const amount = formatMoney(input.amountCents, input.currency, locale);
  const manageUrl = `${APP_URL}/profile?tab=billing`;
  const manage = t("emailBilling.manageButton");
  const expires = input.expiresAt
    ? (createFormatters(locale, { timeZone: "UTC" }).date(input.expiresAt) ??
      String(input.expiresAt))
    : null;
  const when = expires
    ? t("emailBilling.referral.earned.free", { date: expires })
    : t("emailBilling.referral.earned.subscribed");
  const safeWhen = expires
    ? t("emailBilling.referral.earned.free", { date: escapeHtml(expires) })
    : when;
  const safeAmount = escapeHtml(amount);
  const terms = t("emailBilling.referral.earned.terms");
  return {
    template: "referralCreditEarned",
    locale,
    preheader: t("emailBilling.referral.earned.preheader"),
    subject: t("emailBilling.referral.earned.subject", {
      app: APP_NAME,
      amount,
    }),
    text: `${t("emailBilling.referral.earned.lead", { amount })}\n\n${when} ${terms}\n\n${field(t, manage, manageUrl)}`,
    html: `
      ${emailHeading(t("emailBilling.referral.earned.heading", { amount: safeAmount }))}
      ${emailLead(t("emailBilling.referral.earned.lead", { amount: safeAmount }))}
      ${emailParagraph(safeWhen)}
      ${emailParagraph(emailQuiet(terms))}
      ${emailButton(manageUrl, manage)}
    `,
  };
}

export async function referralCreditReversedEmail(
  locale: Locale,
  input: {
    amountCents: number;
    currency: string;
    reason: "refunded" | "disputed" | "staff";
  },
) {
  const t = await getTranslator(locale);
  const amount = formatMoney(input.amountCents, input.currency, locale);
  const manageUrl = `${APP_URL}/profile?tab=billing`;
  const manage = t("emailBilling.manageButton");
  const reason =
    input.reason === "disputed"
      ? t("emailBilling.referral.reversed.reasonDisputed")
      : input.reason === "staff"
        ? t("emailBilling.referral.reversed.reasonStaff")
        : t("emailBilling.referral.reversed.reasonRefunded");
  const note = t("emailBilling.referral.reversed.note");
  return {
    template: "referralCreditReversed",
    locale,
    preheader: reason,
    subject: t("emailBilling.referral.reversed.subject", { amount }),
    text: `${t("emailBilling.referral.reversed.lead", { amount })} ${reason}\n\n${note}\n\n${field(t, manage, manageUrl)}`,
    html: `
      ${emailHeading(t("emailBilling.referral.reversed.heading"))}
      ${emailLead(t("emailBilling.referral.reversed.lead", { amount: escapeHtml(amount) }))}
      ${emailParagraph(reason)}
      ${emailParagraph(emailQuiet(note))}
      ${emailButton(manageUrl, manage)}
    `,
  };
}

/**
 * The reminder before a free trial charges for the first time
 * (lib/billing/trial-reminders.ts). Transactional: it is the notice of a
 * charge, so it has no unsubscribe footer and ignores email preferences. The
 * button opens the billing section with the cancel confirm already open; it
 * never cancels by itself, so a forwarded mail cannot cancel anyone's plan.
 */
export async function trialEndingEmail(
  locale: Locale,
  input: {
    planName: string;
    /** The trial's length, as the subscription has it. */
    days: number;
    /** When the trial ends and the first charge is taken. */
    trialEnd: Date | string;
    /** What that first invoice charges, any discount already taken off. */
    amountCents: number;
    currency: string;
    interval: string;
    /** Null when Stripe has no card on the subscription to name. */
    cardLast4: string | null;
    /** The referral discount on that invoice; 0 for none. */
    discountCents: number;
  },
) {
  const t = await getTranslator(locale);
  const amount = formatMoney(input.amountCents, input.currency, locale);
  const date =
    createFormatters(locale, { timeZone: "UTC" }).date(input.trialEnd) ??
    String(input.trialEnd);
  const reviewUrl = `${APP_URL}/profile?tab=billing&cancel=1`;
  const button = t("emailBilling.trial.ending.button");
  const values = {
    amount,
    date,
    plan: input.planName,
    days: input.days,
    interval: input.interval === "year" ? "year" : "month",
    last4:
      input.cardLast4 && /^\d{4}$/.test(input.cardLast4)
        ? input.cardLast4
        : "none",
  };
  const safe = {
    ...values,
    amount: escapeHtml(amount),
    date: escapeHtml(date),
    plan: escapeHtml(input.planName),
  };
  const discount =
    input.discountCents > 0
      ? formatMoney(input.discountCents, input.currency, locale)
      : null;
  const note = t("emailBilling.trial.ending.note", values);

  return {
    template: "trialEnding",
    locale,
    preheader: t("emailBilling.trial.ending.preheader", values),
    subject: t("emailBilling.trial.ending.subject", {
      app: APP_NAME,
      plan: input.planName,
      date,
    }),
    text: `${t("emailBilling.trial.ending.lead", values)}${
      discount
        ? ` ${t("emailBilling.trial.ending.discount", { discount })}`
        : ""
    }\n\n${note}\n\n${field(t, button, reviewUrl)}`,
    html: `
      ${emailHeading(t("emailBilling.trial.ending.heading", safe))}
      ${emailLead(t("emailBilling.trial.ending.lead", safe))}
      ${emailDetailPanel([
        { label: t("email.label.plan"), value: safe.plan },
        { label: t("email.label.amountDue"), value: safe.amount },
        { label: t("email.label.date"), value: safe.date },
      ])}
      ${
        discount
          ? emailParagraph(
              t("emailBilling.trial.ending.discount", {
                discount: escapeHtml(discount),
              }),
            )
          : ""
      }
      ${emailNote(t("emailBilling.trial.ending.note", safe))}
      ${emailButton(reviewUrl, button)}
    `,
  };
}

export type SubscriptionChangeKind =
  "upgraded" | "downgraded" | "canceled" | "renewed";

// One builder for every subscription lifecycle change, parameterized by kind.
// The Stripe webhook (customer.subscription.created/updated/deleted) resolves
// the kind from the old and new plan prices and calls this once.
export async function subscriptionChangedEmail(
  locale: Locale,
  input: {
    kind: SubscriptionChangeKind;
    planName: string;
    previousPlanName?: string | null;
    effectiveDate?: string | null;
  },
) {
  const t = await getTranslator(locale);
  const safePlan = escapeHtml(input.planName);
  const manageUrl = `${APP_URL}/profile?tab=billing`;
  const isPlanMove = input.kind === "upgraded" || input.kind === "downgraded";
  const plan = input.planName;
  const app = APP_NAME;
  const manage = t("emailBilling.manageButton");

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
      subject: t("emailBilling.subscription.upgraded.subject", { plan }),
      heading: t("emailBilling.subscription.upgraded.heading"),
      lead: t("emailBilling.subscription.upgraded.lead", { plan: safePlan }),
      statusLabel: t("email.status.upgraded"),
      statusAccent: "ok",
      cta: manage,
    },
    downgraded: {
      subject: t("emailBilling.subscription.downgraded.subject", { plan }),
      heading: t("emailBilling.subscription.downgraded.heading"),
      lead: t("emailBilling.subscription.downgraded.lead", { plan: safePlan }),
      statusLabel: t("email.status.downgraded"),
      statusAccent: "warn",
      cta: manage,
    },
    canceled: {
      subject: t("emailBilling.subscription.canceled.subject", { app }),
      heading: t("emailBilling.subscription.canceled.heading"),
      lead: t("emailBilling.subscription.canceled.lead", { plan: safePlan }),
      statusLabel: t("email.status.canceled"),
      statusAccent: "bad",
      cta: t("emailBilling.subscription.reactivate"),
    },
    renewed: {
      subject: t("emailBilling.subscription.renewed.subject", { app }),
      heading: t("emailBilling.subscription.renewed.heading"),
      lead: t("emailBilling.subscription.renewed.lead", { plan: safePlan }),
      statusLabel: t("email.status.active"),
      statusAccent: "ok",
      cta: manage,
    },
  };
  const c = copy[input.kind];
  const dateLabel =
    input.kind === "canceled"
      ? t("email.label.accessUntil")
      : t("email.label.effective");

  const rows: EmailDetailRow[] = [];
  if (input.previousPlanName && isPlanMove) {
    rows.push({
      label: t("email.label.previousPlan"),
      value: escapeHtml(input.previousPlanName),
    });
  }
  rows.push({ label: t("email.label.plan"), value: safePlan });
  rows.push({
    label: t("email.label.status"),
    value: c.statusLabel,
    accent: c.statusAccent,
  });
  if (input.effectiveDate) {
    rows.push({ label: dateLabel, value: escapeHtml(input.effectiveDate) });
  }

  const textLines = [c.heading, ""];
  if (input.previousPlanName && isPlanMove) {
    textLines.push(
      field(t, t("email.label.previousPlan"), input.previousPlanName),
    );
  }
  textLines.push(field(t, t("email.label.plan"), input.planName));
  textLines.push(field(t, t("email.label.status"), c.statusLabel));
  if (input.effectiveDate) {
    textLines.push(field(t, dateLabel, input.effectiveDate));
  }
  textLines.push("", field(t, c.cta, manageUrl));

  return {
    template: "subscriptionChanged",
    locale,
    preheader: t("emailBilling.subscription.preheader", {
      plan,
      status: c.statusLabel,
    }),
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
export async function accountDeletedEmail(
  locale: Locale,
  name?: string | null,
) {
  const t = await getTranslator(locale);
  const lead = (who: string | null | undefined) =>
    who
      ? t("emailAccount.accountDeleted.leadNamed", { name: who, app: APP_NAME })
      : t("emailAccount.accountDeleted.lead", { app: APP_NAME });
  const gone = t("emailAccount.accountDeleted.gone");
  const last = t("emailAccount.accountDeleted.last");
  const notYou = t("emailAccount.accountDeleted.notYou");
  const notYouBody = t("emailAccount.accountDeleted.notYouBody");
  const thanks = t("emailAccount.accountDeleted.thanks", { app: APP_NAME });

  return {
    template: "accountDeleted",
    locale,
    preheader: t("emailAccount.accountDeleted.preheader"),
    subject: t("emailAccount.accountDeleted.subject", { app: APP_NAME }),
    // Deletion is immediate and final: backups are whole-database copies and
    // are never restored for one account. So the mail does not send anyone to
    // support to "stop" it. The one useful thing left to say is what an
    // unrequested deletion means: someone had the password.
    text: `${lead(name)} ${gone}\n\n${last}\n\n${notYou} ${notYouBody}\n\n${thanks}`,
    html: `
      ${emailHeading(t("emailAccount.accountDeleted.heading"))}
      ${emailLead(lead(name ? escapeHtml(name) : null))}
      ${emailBulletList([gone, last])}
      ${emailParagraph(`${emailStrong(notYou)} ${notYouBody}`)}
      ${emailParagraph(thanks)}
    `,
  };
}

// Sent when a user revokes every session ("sign out everywhere"). Security
// notice, gated on the session_alerts preference.
export async function sessionRevokedEmail(
  locale: Locale,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const lead = t("emailAccount.sessionRevoked.lead", { app: APP_NAME });
  return {
    template: "sessionRevoked",
    locale,
    preheader: t("emailAccount.sessionRevoked.preheader", {
      ip: details.ipAddress,
    }),
    subject: t("emailAccount.sessionRevoked.subject", { app: APP_NAME }),
    text: `${lead}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(t("emailAccount.sessionRevoked.heading"))}
      ${emailLead(lead)}
      ${securityDetailsBlock(details, t)}
      ${securityWarningBlock(t)}
    `,
  };
}

// Sent to a member removed from a team by someone with manage_members. Gated
// on the team_changes preference.
export async function teamMemberRemovedEmail(locale: Locale, teamName: string) {
  const t = await getTranslator(locale);
  const body = t("emailTeam.memberRemoved.body");
  const note = t("emailTeam.memberRemoved.note");
  return {
    template: "teamMemberRemoved",
    locale,
    preheader: t("emailTeam.memberRemoved.preheader"),
    subject: t("emailTeam.memberRemoved.subject", {
      team: teamName,
      app: APP_NAME,
    }),
    text: `${t("emailTeam.memberRemoved.lead", { team: teamName, app: APP_NAME })} ${body}\n\n${note}`,
    html: `
      ${emailHeading(t("emailTeam.memberRemoved.heading"))}
      ${emailLead(t("emailTeam.memberRemoved.lead", { team: escapeHtml(teamName), app: APP_NAME }))}
      ${emailParagraph(body)}
      ${emailNote(note)}
    `,
  };
}

// Sent to a member whose role in a team was changed. Gated on the team_changes
// preference.
export async function teamRoleChangedEmail(
  locale: Locale,
  teamName: string,
  oldRole: string,
  newRole: string,
) {
  const t = await getTranslator(locale);
  const previous = roleWord(oldRole, t);
  const current = roleWord(newRole, t);
  const teamUrl = `${APP_URL}/teams`;
  const body = t("emailTeam.roleChanged.body");
  const button = t("emailTeam.viewTeam");
  return {
    template: "teamRoleChanged",
    locale,
    preheader: t("emailTeam.roleChanged.preheader", {
      previous,
      current,
      team: teamName,
    }),
    subject: t("emailTeam.roleChanged.subject", { team: teamName }),
    text: `${t("emailTeam.roleChanged.lead", { team: teamName })}\n\n${field(t, t("email.label.previousRole"), previous)}\n${field(t, t("email.label.newRole"), current)}\n\n${body}\n\n${field(t, button, teamUrl)}`,
    html: `
      ${emailHeading(t("emailTeam.roleChanged.heading"))}
      ${emailLead(t("emailTeam.roleChanged.lead", { team: escapeHtml(teamName) }))}
      ${emailDetailPanel([
        { label: t("email.label.previousRole"), value: escapeHtml(previous) },
        {
          label: t("email.label.newRole"),
          value: escapeHtml(current),
          accent: "brand",
        },
      ])}
      ${emailParagraph(body)}
      ${emailButton(teamUrl, button)}
      ${emailNote(t("emailTeam.roleChanged.note"))}
    `,
  };
}

/** lib/config/client-constants.ts's TEAM_ROLES, as words. */
const TEAM_ROLE_KEYS: Record<string, MessageKey> = {
  owner: "emailTeam.role.owner",
  admin: "emailTeam.role.admin",
  manager: "emailTeam.role.manager",
  operator: "emailTeam.role.operator",
  member: "emailTeam.role.member",
  viewer: "emailTeam.role.viewer",
};

function roleWord(role: string, t: Translator): string {
  return Object.hasOwn(TEAM_ROLE_KEYS, role) ? t(TEAM_ROLE_KEYS[role]) : role;
}

// Sent to the person who sent the invite once the recipient answers it. The
// invitee already gets the invite mail and the in-app bell; the inviter had no
// signal at all, so a team owner who invited five people had to keep opening
// the members page to find out who had joined.
export async function teamInviteResolvedEmail(
  locale: Locale,
  teamName: string,
  inviteeEmail: string,
  accepted: boolean,
) {
  const t = await getTranslator(locale);
  const safeTeam = escapeHtml(teamName);
  const safeEmail = escapeHtml(inviteeEmail);
  const teamUrl = `${APP_URL}/teams`;
  const button = t("emailTeam.manageTeam");
  const body = accepted
    ? t("emailTeam.inviteResolved.bodyAccepted")
    : t("emailTeam.inviteResolved.bodyDeclined");
  const lead = (invitee: string, team: string) =>
    accepted
      ? t("emailTeam.inviteResolved.leadAccepted", { invitee, team })
      : t("emailTeam.inviteResolved.leadDeclined", { invitee, team });
  return {
    template: "teamInviteResolved",
    locale,
    subject: accepted
      ? t("emailTeam.inviteResolved.subjectAccepted", {
          invitee: inviteeEmail,
          team: teamName,
        })
      : t("emailTeam.inviteResolved.subjectDeclined", {
          invitee: inviteeEmail,
          team: teamName,
        }),
    preheader: accepted
      ? t("emailTeam.inviteResolved.preheaderAccepted")
      : t("emailTeam.inviteResolved.preheaderDeclined"),
    text: `${lead(inviteeEmail, teamName)}\n\n${body}\n\n${field(t, button, teamUrl)}`,
    html: `
      ${emailHeading(
        accepted
          ? t("emailTeam.inviteResolved.headingAccepted")
          : t("emailTeam.inviteResolved.headingDeclined"),
      )}
      ${emailLead(lead(emailStrong(safeEmail), safeTeam))}
      ${emailDetailPanel([
        { label: t("email.label.team"), value: safeTeam },
        { label: t("email.label.invitee"), value: safeEmail },
        {
          label: t("email.label.answer"),
          value: accepted
            ? t("email.status.accepted")
            : t("email.status.declined"),
          accent: accepted ? "ok" : "neutral",
        },
      ])}
      ${emailParagraph(body)}
      ${emailButton(teamUrl, button)}
    `,
  };
}

// Sent to every member when a team is deleted outright. teamMemberRemovedEmail
// covers one member being removed; deleting the team removed all of them and
// told none of them, so a member's shared scans simply stopped being there.
export async function teamDeletedEmail(locale: Locale, teamName: string) {
  const t = await getTranslator(locale);
  const body = t("emailTeam.deleted.body");
  const note = t("emailTeam.deleted.note");
  return {
    template: "teamDeleted",
    locale,
    subject: t("emailTeam.deleted.subject", { team: teamName }),
    preheader: t("emailTeam.memberRemoved.preheader"),
    text: `${t("emailTeam.deleted.lead", { team: teamName })}\n\n${body}\n\n${note}`,
    html: `
      ${emailHeading(t("emailTeam.deleted.heading"))}
      ${emailLead(t("emailTeam.deleted.lead", { team: escapeHtml(teamName) }))}
      ${emailParagraph(body)}
      ${emailNote(note)}
    `,
  };
}

// Sent to both people when a team's owner hands it to another member, from
// PATCH /api/v3/teams. Not behind a preference: it moves who can delete the
// team and whose plan pays for its seats, and an owner whose session was used
// to give their team away must hear about it.
export async function teamOwnershipTransferredEmail(
  locale: Locale,
  {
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
  },
) {
  const t = await getTranslator(locale);
  const safeTeam = escapeHtml(teamName);
  const safePrevious = escapeHtml(previousOwner);
  const safeNew = escapeHtml(newOwner);
  const teamUrl = `${APP_URL}/teams`;
  if (recipient === "new") {
    const body = t("emailTeam.ownership.toNew.body");
    const button = t("emailTeam.viewTeam");
    return {
      template: "teamOwnershipTransferred",
      locale,
      subject: t("emailTeam.ownership.toNew.subject", {
        team: teamName,
        app: APP_NAME,
      }),
      preheader: t("emailTeam.ownership.toNew.preheader", {
        previous: previousOwner,
      }),
      text: `${t("emailTeam.ownership.toNew.lead", { previous: previousOwner, team: teamName })}\n\n${body}\n\n${field(t, button, teamUrl)}`,
      html: `
      ${emailHeading(t("emailTeam.ownership.toNew.heading"))}
      ${emailLead(t("emailTeam.ownership.toNew.lead", { previous: emailStrong(safePrevious), team: safeTeam }))}
      ${emailDetailPanel([
        { label: t("email.label.team"), value: safeTeam },
        { label: t("email.label.owner"), value: safeNew, accent: "brand" },
        {
          label: t("email.label.previousOwner"),
          value: t("emailTeam.ownership.toNew.previousValue", {
            previous: safePrevious,
          }),
        },
      ])}
      ${emailParagraph(body)}
      ${emailButton(teamUrl, button)}
    `,
    };
  }
  return {
    template: "teamOwnershipTransferred",
    locale,
    subject: t("emailTeam.ownership.toPrevious.subject", {
      team: teamName,
      owner: newOwner,
    }),
    preheader: t("emailTeam.ownership.toPrevious.preheader", {
      owner: newOwner,
    }),
    text: `${t("emailTeam.ownership.toPrevious.lead", { team: teamName, owner: newOwner })}\n\n${t("emailTeam.ownership.toPrevious.body", { owner: newOwner })}\n\n${t("emailTeam.ownership.toPrevious.note", { support: supportEmail() })}`,
    html: `
      ${emailHeading(t("emailTeam.ownership.toPrevious.heading"))}
      ${emailLead(t("emailTeam.ownership.toPrevious.lead", { team: safeTeam, owner: emailStrong(safeNew) }))}
      ${emailDetailPanel([
        { label: t("email.label.team"), value: safeTeam },
        { label: t("email.label.owner"), value: safeNew, accent: "brand" },
        { label: t("email.label.yourRole"), value: t("email.status.admin") },
      ])}
      ${emailParagraph(t("emailTeam.ownership.toPrevious.body", { owner: safeNew }))}
      ${emailNote(t("emailTeam.ownership.toPrevious.note", { support: escapeHtml(supportEmail()) }))}
    `,
  };
}

// Sent the first time an address is confirmed. The verification mail covers
// the request; nothing covered the result, so a new account's first successful
// action produced silence.
export async function emailVerifiedEmail(locale: Locale, name?: string | null) {
  const t = await getTranslator(locale);
  const lead = (who: string | null | undefined) =>
    who
      ? t("emailAccount.emailVerified.leadNamed", { name: who, app: APP_NAME })
      : t("emailAccount.emailVerified.lead", { app: APP_NAME });
  const body = t("emailAccount.emailVerified.body");
  const button = t("emailAccount.emailVerified.button");
  const dashboardUrl = `${APP_URL}/dashboard`;
  const docsUrl = `${APP_URL}/docs`;
  return {
    template: "emailVerified",
    locale,
    subject: t("emailAccount.emailVerified.subject", { app: APP_NAME }),
    preheader: t("emailAccount.emailVerified.preheader"),
    text: `${lead(name)}\n\n${body}\n\n${field(t, button, dashboardUrl)}\n${field(t, t("emailAccount.emailVerified.docsButton"), docsUrl)}`,
    html: `
      ${emailHeading(t("emailAccount.emailVerified.heading"))}
      ${emailLead(lead(name ? escapeHtml(name) : null))}
      ${emailParagraph(body)}
      ${emailButton(dashboardUrl, button)}
      ${emailNote(
        t("emailAccount.emailVerified.docs", {
          docs: emailLink(docsUrl, t("emailAccount.emailVerified.docsLink")),
        }),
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
export async function loginMethodChangedEmail(
  locale: Locale,
  providerLabel: string,
  connected: boolean,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const provider = providerLabel;
  const consequence = connected
    ? t("emailAccount.loginMethod.connected", { provider })
    : t("emailAccount.loginMethod.disconnected", { provider });
  const lead = (name: string) =>
    connected
      ? t("emailAccount.loginMethod.leadConnected", {
          provider: name,
          app: APP_NAME,
        })
      : t("emailAccount.loginMethod.leadDisconnected", {
          provider: name,
          app: APP_NAME,
        });
  return {
    template: "loginMethodChanged",
    locale,
    subject: connected
      ? t("emailAccount.loginMethod.subjectConnected", {
          provider,
          app: APP_NAME,
        })
      : t("emailAccount.loginMethod.subjectDisconnected", {
          provider,
          app: APP_NAME,
        }),
    preheader: consequence,
    text: `${lead(provider)}\n\n${consequence}\n\n${securityText(details, t)}\n\n${securityWarningText(t)}`,
    html: `
      ${emailHeading(
        connected
          ? t("emailAccount.loginMethod.headingConnected")
          : t("emailAccount.loginMethod.headingDisconnected"),
      )}
      ${emailLead(`${lead(emailStrong(escapeHtml(provider)))} ${escapeHtml(consequence)}`)}
      ${securityDetailsBlock(details, t)}
      ${securityWarningBlock(t)}
    `,
  };
}

// Sent when an API key's IP binding is cleared. The binding being VIOLATED
// already emailed; deliberately removing it did not, which is the wrong way
// round: one is a failed request, the other is a security control being
// switched off.
export async function apiKeyBindingResetEmail(
  locale: Locale,
  keyName: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const safeName = escapeHtml(keyName);
  return {
    template: "apiKeyBindingReset",
    locale,
    subject: t("emailAccount.apiKeyBindingReset.subject"),
    preheader: t("emailAccount.apiKeyBindingReset.preheader", { key: keyName }),
    text: `${t("emailAccount.apiKeyBindingReset.lead", { key: keyName })}\n\n${securityText(details, t)}\n\n${t("emailAccount.apiKeyBindingReset.note", { support: supportEmail() })}`,
    html: `
      ${emailHeading(t("emailAccount.apiKeyBindingReset.heading"))}
      ${emailLead(t("emailAccount.apiKeyBindingReset.lead", { key: safeName }))}
      ${emailDetailPanel([
        { label: t("email.label.keyName"), value: safeName },
        {
          label: t("email.label.binding"),
          value: t("email.status.cleared"),
          accent: "warn",
        },
        ...securityDetailRows(details, t),
      ])}
      ${emailNote(
        t("emailAccount.apiKeyBindingReset.note", { support: supportLink() }),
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
export async function apiKeyExpiringEmail(
  locale: Locale,
  keyName: string,
  expiresAt: Date | string,
  manageUrl: string,
) {
  const t = await getTranslator(locale);
  const safeName = escapeHtml(keyName);
  const date = createFormatters(locale).date(expiresAt) ?? String(expiresAt);
  const body = t("emailAccount.apiKeyExpiring.body");
  const button = t("emailAccount.apiKeyExpiring.button");
  return {
    template: "apiKeyExpiring",
    locale,
    preheader: t("emailAccount.apiKeyExpiring.preheader", {
      key: keyName,
      date,
    }),
    subject: t("emailAccount.apiKeyExpiring.subject", { key: keyName, date }),
    text: `${t("emailAccount.apiKeyExpiring.lead", { key: keyName, date })}\n\n${body}\n\n${field(t, button, manageUrl)}`,
    html: `
      ${emailHeading(t("emailAccount.apiKeyExpiring.heading"))}
      ${emailLead(t("emailAccount.apiKeyExpiring.lead", { key: safeName, date: escapeHtml(date) }))}
      ${emailDetailPanel([
        { label: t("email.label.keyName"), value: safeName },
        {
          label: t("email.label.expires"),
          value: escapeHtml(date),
          accent: "warn",
        },
      ])}
      ${emailParagraph(escapeHtml(body))}
      ${emailButton(manageUrl, button)}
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

function gradeRow(grade: string | null, t: Translator): EmailDetailRow[] {
  return grade
    ? [{ label: t("email.label.lastGrade"), value: escapeHtml(grade) }]
    : [];
}

/**
 * The one reminder a week after a first scan, sent only to an account with no
 * schedule (lib/notifications/lifecycle-mail.ts). watchUrl opens the schedule
 * form already filled in with this site.
 */
export async function watchReminderEmail(
  locale: Locale,
  site: LifecycleSite & {
    scanCount: number;
    criticalCount: number;
    highCount: number;
  },
  watchUrl: string,
) {
  const t = await getTranslator(locale);
  const safeHost = escapeHtml(site.host);
  const open = site.criticalCount + site.highCount;
  const watching = t("emailScan.watchReminder.watching");
  const onlyOne = t("emailScan.watchReminder.onlyOne");
  const counts = { critical: site.criticalCount, high: site.highCount };
  const button = (host: string) =>
    t("emailScan.watchReminder.subject", { host });
  return {
    template: "watchReminder",
    locale,
    subject: button(site.host),
    preheader: site.grade
      ? t("emailScan.watchReminder.preheaderGraded", {
          grade: site.grade,
          ...counts,
        })
      : t("emailScan.watchReminder.preheader", counts),
    text: `${t("emailScan.watchReminder.lead", { host: site.host, count: site.scanCount })}\n\n${field(t, t("email.label.site"), site.url)}\n${site.grade ? `${field(t, t("email.label.lastGrade"), site.grade)}\n` : ""}${field(t, t("email.label.openCriticalHigh"), open)}\n\n${watching}\n\n${field(t, button(site.host), watchUrl)}\n\n${onlyOne}`,
    html: `
      ${emailHeading(button(safeHost))}
      ${emailLead(t("emailScan.watchReminder.lead", { host: safeHost, count: site.scanCount }))}
      ${emailDetailPanel([
        {
          label: t("email.label.site"),
          value: escapeHtml(site.url),
          mono: true,
          accent: "brand",
        },
        ...gradeRow(site.grade, t),
        {
          label: t("email.label.openCriticalHigh"),
          value: `${open}`,
          ...(open > 0 ? { accent: "bad" as const } : {}),
        },
      ])}
      ${emailParagraph(watching)}
      ${emailButton(watchUrl, button(safeHost))}
      ${emailParagraph(emailQuiet(onlyOne))}
    `,
  };
}

/**
 * The one note to an account nobody has used for two months
 * (lib/notifications/lifecycle-mail.ts): the site it scanned last, the grade it
 * had then, and a rescan link. Nothing about features it did not ask about.
 */
export async function dormantNoteEmail(
  locale: Locale,
  site: LifecycleSite & { scannedAt: Date | string },
  rescanUrl: string,
) {
  const t = await getTranslator(locale);
  const safeHost = escapeHtml(site.host);
  const when =
    createFormatters(locale).date(site.scannedAt) ?? String(site.scannedAt);
  const grade = site.grade;
  const body = t("emailScan.dormant.body");
  const never = t("emailScan.dormant.never");
  const button = (host: string) => t("emailScan.dormant.button", { host });
  return {
    template: "dormantNote",
    locale,
    subject: t("emailScan.dormant.subject", { host: site.host, date: when }),
    preheader: grade
      ? t("emailScan.dormant.preheaderGraded", { grade })
      : t("emailScan.dormant.preheader"),
    text: `${
      grade
        ? t("emailScan.dormant.textLeadGraded", {
            app: APP_NAME,
            url: site.url,
            date: when,
            grade,
          })
        : t("emailScan.dormant.textLead", {
            app: APP_NAME,
            url: site.url,
            date: when,
          })
    }\n\n${body}\n\n${field(t, button(site.host), rescanUrl)}\n\n${never}`,
    html: `
      ${emailHeading(t("emailScan.dormant.subject", { host: safeHost, date: escapeHtml(when) }))}
      ${emailLead(
        grade
          ? t("emailScan.dormant.leadGraded", {
              app: APP_NAME,
              grade: escapeHtml(grade),
            })
          : t("emailScan.dormant.lead", { app: APP_NAME }),
      )}
      ${emailDetailPanel([
        {
          label: t("email.label.site"),
          value: escapeHtml(site.url),
          mono: true,
          accent: "brand",
        },
        ...gradeRow(grade, t),
        { label: t("email.label.scanned"), value: escapeHtml(when) },
      ])}
      ${emailParagraph(body)}
      ${emailButton(rescanUrl, button(safeHost))}
      ${emailParagraph(emailQuiet(never))}
    `,
  };
}

/**
 * A TLS certificate on a site the recipient watches is close to its end date
 * (lib/notifications/cert-expiry.ts), at 14, 7 and 1 days. A renewed
 * certificate has a new end date, so it stops the warnings on its own.
 */
export async function certExpiryEmail(
  locale: Locale,
  host: string,
  notAfter: Date | string,
  daysLeft: number,
) {
  const t = await getTranslator(locale);
  const safeHost = escapeHtml(host);
  const date = createFormatters(locale).date(notAfter) ?? String(notAfter);
  // Under a day reads as "less than a day" (the =0 branch), never "0 days".
  const days = Math.max(0, Math.floor(daysLeft));
  const left = t("emailScan.certExpiry.left", { days });
  return {
    template: "certExpiry",
    locale,
    subject: t("emailScan.certExpiry.subject", { host, date }),
    preheader: t("emailScan.certExpiry.preheader", { days }),
    text: `${t("emailScan.certExpiry.textIntro", { host, date, days })} ${t("emailScan.certExpiry.lead")}\n\n${t("emailScan.certExpiry.body", { host })}`,
    html: `
      ${emailHeading(t("emailScan.certExpiry.heading", { host: safeHost }))}
      ${emailLead(t("emailScan.certExpiry.lead"))}
      ${emailDetailPanel([
        {
          label: t("email.label.site"),
          value: safeHost,
          mono: true,
          accent: "brand",
        },
        {
          label: t("email.label.expires"),
          value: escapeHtml(date),
          accent: "warn",
        },
        { label: t("email.label.timeLeft"), value: left, accent: "warn" },
      ])}
      ${emailParagraph(t("emailScan.certExpiry.body", { host: safeHost }))}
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
export async function googleRemovedNoticeEmail(
  locale: Locale,
  setPasswordUrl: string,
) {
  const t = await getTranslator(locale);
  const intro = t("emailAccount.googleRemoved.intro", { app: APP_NAME });
  const setPassword = t("emailAccount.googleRemoved.setPassword");
  const linkLater = t("emailAccount.googleRemoved.linkLater");
  return {
    template: "googleRemovedNotice",
    locale,
    subject: t("emailAccount.googleRemoved.subject", { app: APP_NAME }),
    preheader: t("emailAccount.googleRemoved.preheader"),
    text: [intro, `${setPassword}\n${setPasswordUrl}`, linkLater].join("\n\n"),
    html: `
      ${emailHeading(t("emailAccount.googleRemoved.heading"))}
      ${emailLead(intro)}
      ${emailParagraph(setPassword)}
      ${emailButton(setPasswordUrl, t("emailAccount.googleRemoved.button"))}
      ${emailParagraph(linkLater)}
      ${emailFallbackLink(setPasswordUrl, t("email.layout.fallbackLink"))}
    `,
  };
}

// Sent when a webhook's signing secret is rotated. Every receiver verifying
// signatures starts rejecting deliveries the moment this happens, which makes
// it the webhook change most worth an email, and it was the one with none.
export async function webhookSecretRotatedEmail(
  locale: Locale,
  webhookName: string,
  details: SecurityAlertDetails,
) {
  const t = await getTranslator(locale);
  const manageUrl = `${APP_URL}${ROUTES.ALERTS}`;
  const note = t("emailAccount.webhookSecretRotated.note");
  const button = t("emailAccount.webhookSecretRotated.button");
  return {
    template: "webhookSecretRotated",
    locale,
    subject: t("emailAccount.webhookSecretRotated.subject"),
    preheader: t("emailAccount.webhookSecretRotated.preheader", {
      name: webhookName,
    }),
    text: `${t("emailAccount.webhookSecretRotated.lead", { name: webhookName })}\n\n${note}\n\n${securityText(details, t)}\n\n${field(t, button, manageUrl)}`,
    html: `
      ${emailHeading(t("emailAccount.webhookSecretRotated.heading"))}
      ${emailLead(t("emailAccount.webhookSecretRotated.lead", { name: escapeHtml(webhookName) }))}
      ${emailNote(note, "warn")}
      ${securityDetailsBlock(details, t)}
      ${emailButton(manageUrl, button)}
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
  /** Which balance the credits are on; the receipt names them from it. */
  credit: CreditKind;
  quantity: number;
  amountCents: number;
  currency: string;
}

const CREDIT_KEYS: Record<CreditKind, MessageKey> = {
  ai: "emailBilling.credit.ai",
  github: "emailBilling.credit.github",
  browserbase: "emailBilling.credit.browserbase",
};

export async function creditPurchaseReceiptEmail(
  locale: Locale,
  input: CreditLedgerEntry & { date: string; invoiceUrl?: string | null },
) {
  const t = await getTranslator(locale);
  const amount = formatMoney(input.amountCents, input.currency, locale);
  const credits = t(CREDIT_KEYS[input.credit], { count: input.quantity });
  const balanceUrl = `${APP_URL}/profile?tab=billing`;
  const hasInvoice =
    !!input.invoiceUrl && /^https?:\/\//i.test(input.invoiceUrl);
  const invoice = t("emailBilling.invoiceButton");
  const balance = t("emailBilling.creditReceipt.balanceButton");
  const lead = t("emailBilling.creditReceipt.lead", { amount });
  return {
    template: "creditPurchaseReceipt",
    locale,
    subject: t("emailBilling.creditReceipt.subject", { app: APP_NAME }),
    preheader: t("emailBilling.creditReceipt.preheader", { credits, amount }),
    text: `${lead}\n\n${field(t, t("email.label.credits"), credits)}\n${field(t, t("email.label.amount"), amount)}\n${field(t, t("email.label.date"), input.date)}\n${
      hasInvoice ? `\n${field(t, invoice, input.invoiceUrl!)}\n` : ""
    }\n${field(t, balance, balanceUrl)}${LEGAL_ENTITY.billedBy && `\n\n${LEGAL_ENTITY.billedBy}`}`,
    html: `
      ${emailHeading(t("emailBilling.creditReceipt.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: t("email.label.credits"), value: credits, accent: "ok" },
        { label: t("email.label.amount"), value: amount },
        { label: t("email.label.date"), value: escapeHtml(input.date) },
      ])}
      ${
        hasInvoice
          ? emailButton(input.invoiceUrl!, invoice)
          : emailButton(balanceUrl, balance)
      }
      ${emailParagraph(t("emailBilling.creditReceipt.body"))}
      ${LEGAL_ENTITY.billedBy && emailParagraph(escapeHtml(LEGAL_ENTITY.billedBy))}
    `,
  };
}

export async function creditRefundEmail(
  locale: Locale,
  input: CreditLedgerEntry & { disputed?: boolean },
) {
  const t = await getTranslator(locale);
  const amount = formatMoney(input.amountCents, input.currency, locale);
  const credits = t(CREDIT_KEYS[input.credit], { count: input.quantity });
  const reason = input.disputed
    ? t("emailBilling.creditRefund.disputed")
    : t("emailBilling.creditRefund.refunded");
  return {
    template: "creditRefund",
    locale,
    subject: t("emailBilling.creditRefund.subject", { amount }),
    preheader: t("emailBilling.creditRefund.preheader", { credits }),
    text: `${reason}\n\n${field(t, t("email.label.refunded"), amount)}\n${field(t, t("email.label.creditsRemoved"), credits)}\n\n${t("emailBilling.creditRefund.note", { support: supportEmail() })}`,
    html: `
      ${emailHeading(t("emailBilling.creditRefund.heading"))}
      ${emailLead(reason)}
      ${emailDetailPanel([
        { label: t("email.label.refunded"), value: amount, accent: "ok" },
        {
          label: t("email.label.creditsRemoved"),
          value: credits,
          accent: "bad",
        },
      ])}
      ${emailNote(t("emailBilling.creditRefund.note", { support: supportLink() }))}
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
function ticketBodyBlock(body: string, t: Translator): string {
  return emailQuote(
    t("email.label.message"),
    // Bright, not muted: it is the sentence the mail exists to deliver.
    emailProse(escapeHtml(body).replace(/\n/g, "<br />"), "bright"),
  );
}

/** A ticket category id in the reader's language; an unknown one as it is. */
const TICKET_CATEGORY_KEYS: Record<string, MessageKey> = {
  billing: "emailSupport.category.billing",
  scanning: "emailSupport.category.scanning",
  account: "emailSupport.category.account",
  other: "emailSupport.category.other",
};

const TICKET_STATUS_KEYS: Record<string, MessageKey> = {
  open: "emailSupport.status.open",
  awaiting_staff: "emailSupport.status.awaiting_staff",
  awaiting_user: "emailSupport.status.awaiting_user",
  resolved: "emailSupport.status.resolved",
  closed: "emailSupport.status.closed",
};

function lookupWord(
  table: Record<string, MessageKey>,
  value: string,
  t: Translator,
): string {
  return Object.hasOwn(table, value) ? t(table[value]) : value;
}

/** To the user, confirming their in-app ticket landed. */
export async function supportTicketReceivedEmail(
  locale: Locale,
  input: {
    ticketId: number;
    subject: string;
    category: string;
    body: string;
  },
) {
  const t = await getTranslator(locale);
  const id = input.ticketId;
  const url = `${APP_URL}${ROUTES.SUPPORT}?ticket=${id}`;
  const category = lookupWord(TICKET_CATEGORY_KEYS, input.category, t);
  const replyTime = t("emailSupport.replyTime", SUPPORT_REPLY_HOURS);
  const lead = `${t("emailSupport.received.lead", { id })} ${replyTime}`;
  const button = t("emailSupport.received.button");
  return {
    template: "supportTicketReceived",
    locale,
    subject: t("emailSupport.ticketSubject", { id, subject: input.subject }),
    preheader: replyTime,
    text: `${lead}\n\n${field(t, t("email.label.subject"), input.subject)}\n${field(t, t("email.label.category"), category)}\n\n${t("emailSupport.received.whatYouSent")}\n${input.body}\n\n${field(t, button, url)}`,
    html: `
      ${emailHeading(t("emailSupport.received.heading"))}
      ${emailLead(lead)}
      ${emailDetailPanel([
        { label: t("email.label.ticket"), value: `#${id}`, mono: true },
        { label: t("email.label.subject"), value: escapeHtml(input.subject) },
        { label: t("email.label.category"), value: escapeHtml(category) },
        {
          label: t("email.label.status"),
          value: t("emailSupport.status.open"),
          accent: "ok",
        },
      ])}
      ${ticketBodyBlock(input.body, t)}
      ${emailButton(url, button)}
    `,
  };
}

/** To the staff inbox, on a new ticket or a user reply. */
export async function supportTicketStaffAlertEmail(
  locale: Locale,
  input: {
    ticketId: number;
    subject: string;
    category: string;
    fromEmail: string;
    body: string;
    isNew: boolean;
    /** A link that opens this ticket's thread; the plain queue when omitted. */
    inboxUrl?: string;
  },
) {
  const t = await getTranslator(locale);
  const id = input.ticketId;
  const inboxUrl = input.inboxUrl ?? supportInboxUrl();
  const category = lookupWord(TICKET_CATEGORY_KEYS, input.category, t);
  const lead = (from: string) =>
    input.isNew
      ? t("emailSupport.staffAlert.leadNew", { from, id })
      : t("emailSupport.staffAlert.leadReply", { from, id });
  const button = t("emailSupport.staffAlert.button");
  return {
    template: "supportTicketStaffAlert",
    locale,
    subject: t("emailSupport.ticketSubject", { id, subject: input.subject }),
    preheader: t("emailSupport.staffAlert.preheader", {
      category,
      from: input.fromEmail,
    }),
    text: `${lead(input.fromEmail)}\n\n${field(t, t("email.label.subject"), input.subject)}\n${field(t, t("email.label.category"), category)}\n\n${input.body}\n\n${field(t, button, inboxUrl)}`,
    html: `
      ${emailHeading(
        input.isNew
          ? t("emailSupport.staffAlert.headingNew")
          : t("emailSupport.staffAlert.headingReply"),
      )}
      ${emailLead(lead(emailStrong(escapeHtml(input.fromEmail))))}
      ${emailDetailPanel([
        { label: t("email.label.ticket"), value: `#${id}`, mono: true },
        { label: t("email.label.subject"), value: escapeHtml(input.subject) },
        {
          label: t("email.label.category"),
          value: escapeHtml(category),
          accent: "brand",
        },
        { label: t("email.label.from"), value: escapeHtml(input.fromEmail) },
      ])}
      ${ticketBodyBlock(input.body, t)}
      ${emailButton(inboxUrl, button)}
    `,
  };
}

/** To the user, when staff reply. */
export async function supportTicketReplyEmail(
  locale: Locale,
  input: {
    ticketId: number;
    subject: string;
    body: string;
  },
) {
  const t = await getTranslator(locale);
  const id = input.ticketId;
  const url = `${APP_URL}${ROUTES.SUPPORT}?ticket=${id}`;
  const button = t("emailSupport.reply.button");
  return {
    template: "supportTicketReply",
    locale,
    subject: t("emailSupport.replySubject", { id, subject: input.subject }),
    preheader: t("emailSupport.reply.preheader"),
    text: `${t("emailSupport.reply.lead", { id, subject: input.subject })}\n\n${input.body}\n\n${field(t, button, url)}`,
    html: `
      ${emailHeading(t("emailSupport.reply.heading"))}
      ${emailLead(t("emailSupport.reply.lead", { id, subject: escapeHtml(input.subject) }))}
      ${ticketBodyBlock(input.body, t)}
      ${emailButton(url, button)}
    `,
  };
}

/** To the user, when staff resolve, close, or reopen the ticket. */
export async function supportTicketStatusChangedEmail(
  locale: Locale,
  input: {
    ticketId: number;
    subject: string;
    status: string;
  },
) {
  const t = await getTranslator(locale);
  const id = input.ticketId;
  const url = `${APP_URL}${ROUTES.SUPPORT}?ticket=${id}`;
  const key = input.status.toLowerCase();
  const closed = key === "resolved" || key === "closed";
  const status = lookupWord(TICKET_STATUS_KEYS, key, t);
  const body = closed
    ? t("emailSupport.statusChanged.bodyClosed")
    : t("emailSupport.statusChanged.bodyOpen");
  const button = t("emailSupport.statusChanged.button");
  return {
    template: "supportTicketStatusChanged",
    locale,
    subject: t("emailSupport.statusChanged.subject", { id, status }),
    preheader: closed
      ? t("emailSupport.statusChanged.preheaderClosed")
      : t("emailSupport.statusChanged.preheaderOpen"),
    text: `${t("emailSupport.statusChanged.lead", { subject: input.subject, status })}\n\n${body}\n\n${field(t, button, url)}`,
    html: `
      ${emailHeading(t("emailSupport.statusChanged.heading", { id, status: escapeHtml(status) }))}
      ${emailLead(t("emailSupport.statusChanged.lead", { subject: escapeHtml(input.subject), status: escapeHtml(status) }))}
      ${emailDetailPanel([
        { label: t("email.label.ticket"), value: `#${id}`, mono: true },
        {
          label: t("email.label.status"),
          value: escapeHtml(status),
          accent: closed ? "ok" : "brand",
        },
      ])}
      ${emailParagraph(body)}
      ${emailButton(url, button)}
    `,
  };
}
