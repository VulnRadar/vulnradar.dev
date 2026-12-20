/**
 * Which failed sends are tried again later, and when.
 *
 * sendEmail already retries twice within a few seconds (withSmtpRetry in
 * lib/email/email.ts). That covers a relay restarting, not an outage: a relay
 * down for ten minutes, a DNS failure of our own SMTP host or a credential the
 * provider stopped accepting until someone fixed it lost every message sent in
 * that window. A message whose failure was on our side is now kept on its
 * Email Logs row and sent again by lib/email/retry-worker.ts on the schedule
 * below. A failure about the recipient (a 5xx such as 550 mailbox unavailable,
 * an address the relay refused) is the same answer every time, and repeating
 * it is what gets a sender blocked, so it stays failed.
 *
 * No database or mailer import, so the sender and the worker share it and a
 * test can read it directly.
 */

/**
 * The wait after each failed attempt: after the first send 1 minute, then 5,
 * 30, 2 hours and 12 hours. A sixth failure gives up and the row stays failed.
 */
export const EMAIL_RETRY_DELAYS_MS: readonly number[] = [
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 60 * 60_000,
  12 * 60 * 60_000,
];

/** The first send plus one per delay. */
export const EMAIL_MAX_ATTEMPTS = EMAIL_RETRY_DELAYS_MS.length + 1;

/**
 * How long to wait after `attempts` sends have failed, or null once the last
 * one has.
 */
export function retryDelayAfter(attempts: number): number | null {
  if (!Number.isInteger(attempts) || attempts < 1) return null;
  return EMAIL_RETRY_DELAYS_MS[attempts - 1] ?? null;
}

/**
 * nodemailer's codes (and the raw Node ones it can pass through) for a failure
 * between this server and our own relay: it could not be reached, resolved,
 * finished a TLS handshake with, or answered nonsense. None says anything
 * about the recipient.
 */
const OUR_SIDE_ERROR_CODES = new Set([
  "ECONNECTION",
  "ETIMEDOUT",
  "ESOCKET",
  "EDNS",
  "ETLS",
  "EPROTOCOL",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

/**
 * Whether a failed send is worth trying again later.
 *
 * EAUTH first: the relay refused our own login, which it answers with a 5xx
 * (535), and that is fixed on our side, not the recipient's. Otherwise the
 * relay's reply code decides when there is one: 4xx is SMTP for "not now",
 * which is also how a provider says we are sending too fast (421, 450, 451,
 * 454), and 5xx is "no". With no reply, only a connection-level code counts:
 * EENVELOPE and EMESSAGE without a reply are an address or a message nodemailer
 * refused before sending, and a plain Error is something we cannot name.
 */
export function isRetryableSendError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const { code, responseCode } = err as Record<string, unknown>;
  if (code === "EAUTH") return true;
  if (typeof responseCode === "number") {
    return responseCode >= 400 && responseCode < 500;
  }
  return typeof code === "string" && OUR_SIDE_ERROR_CODES.has(code);
}

/**
 * Templates never sent a second time.
 *
 * Each carries a one-time code or a link with a token in it, and the person is
 * waiting for it now: a sign-in code that lands after it expired, or a reset
 * link an hour late, is worse than the error the page already showed them,
 * which lets them ask for a fresh one. Keeping the body would also keep the
 * live token in the database for as long as the retries run. The admin's test
 * broadcast is here because the person who pressed it wants to see the
 * failure, not have it go out later.
 */
const NEVER_RETRIED_TEMPLATES: ReadonlySet<string> = new Set([
  "passwordReset",
  "emailVerification",
  "email2FACode",
  "billingVerificationCode",
  "twoFactorRecoveryCode",
  "stepUpCode",
  "emailCodesSetupCode",
  "teamInvite",
  "staffInvite",
  "broadcastTest",
]);

/**
 * Whether mail from this template may be retried. A message with no template
 * name is not: nothing says what is in it.
 */
export function isRetryableTemplate(template: string | undefined): boolean {
  return !!template && !NEVER_RETRIED_TEMPLATES.has(template);
}

/**
 * What is kept to send a message again: exactly what nodemailer was handed the
 * first time, Message-ID included. Reusing the Message-ID is what lets a mail
 * client fold two copies into one when a first attempt that timed out had in
 * fact been delivered. Stored on the Email Logs row and cleared as soon as the
 * message is sent or given up on.
 */
export interface StoredEmail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  headers?: Record<string, string>;
  messageId: string;
}
