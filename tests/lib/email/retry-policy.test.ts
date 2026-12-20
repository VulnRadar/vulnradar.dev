import { describe, expect, it } from "vitest";
import {
  EMAIL_MAX_ATTEMPTS,
  isRetryableSendError,
  isRetryableTemplate,
  retryDelayAfter,
} from "@/lib/email/retry-policy";

function smtpError(fields: { code?: string; responseCode?: number }) {
  return Object.assign(new Error("send failed"), fields);
}

describe("isRetryableSendError", () => {
  it.each([
    ["the relay could not be reached", { code: "ECONNECTION" }],
    ["a timeout", { code: "ETIMEDOUT" }],
    ["a broken socket", { code: "ESOCKET" }],
    ["our SMTP host did not resolve", { code: "EDNS" }],
    ["a raw refused connection", { code: "ECONNREFUSED" }],
    ["a DNS lookup that should be tried again", { code: "EAI_AGAIN" }],
    ["a failed TLS handshake with our relay", { code: "ETLS" }],
    ["our login refused with a 535", { code: "EAUTH", responseCode: 535 }],
    ["a temporary 421", { code: "EENVELOPE", responseCode: 421 }],
    ["a provider rate limit (451)", { code: "EMESSAGE", responseCode: 451 }],
    ["greylisting (450)", { code: "EENVELOPE", responseCode: 450 }],
  ])("retries %s", (_why, fields) => {
    expect(isRetryableSendError(smtpError(fields))).toBe(true);
  });

  it.each([
    ["550 mailbox unavailable", { code: "EENVELOPE", responseCode: 550 }],
    ["553 invalid address", { code: "EENVELOPE", responseCode: 553 }],
    ["554 rejected as spam", { code: "EMESSAGE", responseCode: 554 }],
    ["an address nodemailer refused", { code: "EENVELOPE" }],
    ["a message nodemailer refused", { code: "EMESSAGE" }],
    ["missing credentials (configuration)", { code: "ENOAUTH" }],
    ["an error with no code", {}],
  ])("does not retry %s", (_why, fields) => {
    expect(isRetryableSendError(smtpError(fields))).toBe(false);
  });

  it("does not retry something that is not an error object", () => {
    expect(isRetryableSendError("boom")).toBe(false);
    expect(isRetryableSendError(null)).toBe(false);
  });
});

describe("isRetryableTemplate", () => {
  it.each([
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
  ])(
    "never retries %s, which holds a one-time token or wants an answer now",
    (template) => {
      expect(isRetryableTemplate(template)).toBe(false);
    },
  );

  it("never retries a message with no template name", () => {
    expect(isRetryableTemplate(undefined)).toBe(false);
    expect(isRetryableTemplate("")).toBe(false);
  });

  it.each(["scanComplete", "adminAccountChange", "newLogin", "broadcast"])(
    "retries %s",
    (template) => {
      expect(isRetryableTemplate(template)).toBe(true);
    },
  );
});

describe("the backoff schedule", () => {
  it("waits 1m, 5m, 30m, 2h, 12h, then gives up", () => {
    const minutes = [1, 2, 3, 4, 5, 6].map((n) => {
      const ms = retryDelayAfter(n);
      return ms === null ? null : ms / 60_000;
    });
    expect(minutes).toEqual([1, 5, 30, 120, 720, null]);
    expect(EMAIL_MAX_ATTEMPTS).toBe(6);
  });

  it("has no delay for a count that cannot be one", () => {
    expect(retryDelayAfter(0)).toBeNull();
    expect(retryDelayAfter(1.5)).toBeNull();
  });
});
