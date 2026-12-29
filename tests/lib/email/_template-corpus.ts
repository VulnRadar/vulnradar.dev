/**
 * Every template in lib/email/email.ts, with representative input, in one
 * place.
 *
 * Two suites need the same list and neither should own it: email.test.ts
 * asserts the quality bar across all of them (a subject, a preheader that
 * says something the subject does not, a plain-text part, a rendered size
 * that still fits email_logs), and email-previews.test.ts renders the same
 * list to audits/email-previews/ so a human can open the files and look.
 *
 * A `_` prefix keeps vitest from collecting this as a suite; the include glob
 * is `tests/**\/*.test.ts`.
 *
 * The module namespace is passed in rather than imported here, because
 * lib/email/email.ts pulls in nodemailer and the database pool at load time
 * and both callers already mock those. Importing it here would resolve those
 * mocks in the wrong order.
 */
import type * as EmailModule from "@/lib/email/email";
import type { Locale } from "@/lib/i18n/config";

export interface RenderedTemplate {
  /** Filename stem for the preview, and the label in a test failure. */
  name: string;
  /** The identifier a builder gives sendEmail, stored on the Email Logs row. */
  template?: string;
  subject: string;
  preheader?: string;
  text: string;
  html: string;
}

// A full, real-length user-agent header rather than a tidied one. The old
// value here was trimmed to 60 characters, which hid the thing that made the
// security notices look bad: a real header wraps onto two lines and reads as
// a machine dump. The Device row now leads with "Firefox 155 on Windows" and
// keeps this underneath in small type, and the preview has to show that.
const DETAILS = {
  ipAddress: "203.0.113.42",
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:155.0) Gecko/20100101 Firefox/155.0",
};

const WHEN = new Date("2026-09-01T14:30:00Z");

/**
 * Every builder is written in the reader's language and loads its messages
 * (lib/i18n), so each returns a promise. `locale` is the language the whole
 * corpus is rendered in.
 */
export async function buildTemplateCorpus(
  email: typeof EmailModule,
  locale: Locale = "en",
): Promise<RenderedTemplate[]> {
  const { signedInCodeEmail } = await import("@/lib/auth/step-up-email");
  const { bulkScanCompleteEmail } = await import("@/lib/email/bulk-scan-email");
  const e = email;
  return Promise.all([
    // Account and onboarding
    {
      name: "emailVerification",
      ...(await e.emailVerificationEmail(
        locale,
        "Sam",
        "https://vulnradar.dev/verify-email?token=6f1c0b9e4a2d",
      )),
    },
    { name: "emailVerified", ...(await e.emailVerifiedEmail(locale, "Sam")) },
    {
      name: "signupAttemptOnExistingAccount",
      ...(await e.signupAttemptOnExistingAccountEmail(
        locale,
        "Sam",
        "https://vulnradar.dev/login",
        "https://vulnradar.dev/forgot-password",
      )),
    },
    {
      name: "addressInUseNotice",
      ...(await e.addressInUseNoticeEmail(locale)),
    },
    {
      name: "passwordReset",
      ...(await e.passwordResetEmail(
        locale,
        "https://vulnradar.dev/reset-password?token=a1b2c3d4e5f6",
      )),
    },
    {
      name: "passwordChanged",
      ...(await e.passwordChangedEmail(locale, true, DETAILS)),
    },
    { name: "accountDeleted", ...(await e.accountDeletedEmail(locale, "Sam")) },
    {
      name: "profileNameChanged",
      ...(await e.profileNameChangedEmail(
        locale,
        "Sam Iyer",
        "Sam I.",
        DETAILS,
      )),
    },
    {
      name: "profileEmailChanged",
      ...(await e.profileEmailChangedEmail(
        locale,
        "sam@old-domain.dev",
        "sam@new-domain.dev",
        DETAILS,
      )),
    },
    {
      name: "profilePasswordChanged",
      ...(await e.profilePasswordChangedEmail(locale, DETAILS)),
    },

    // Sign-in and second factor
    {
      name: "newLogin",
      ...(await e.newLoginEmail(
        locale,
        { kind: "newSession" },
        "203.0.113.42",
        DETAILS,
      )),
    },
    {
      name: "failedLoginAttempts",
      ...(await e.failedLoginAttemptsEmail(locale, 9, "198.51.100.7", DETAILS)),
    },
    {
      name: "sessionRevoked",
      ...(await e.sessionRevokedEmail(locale, DETAILS)),
    },
    {
      name: "email2FACode",
      ...(await e.email2FACodeEmail(locale, "418246", 10)),
    },
    {
      name: "email2FAEnabled",
      ...(await e.email2FAEnabledEmail(locale, DETAILS)),
    },
    {
      name: "email2FADisabled",
      ...(await e.email2FADisabledEmail(locale, DETAILS)),
    },
    {
      name: "twoFactorEnabled",
      ...(await e.twoFactorEnabledEmail(locale, DETAILS)),
    },
    {
      name: "twoFactorDisabled",
      ...(await e.twoFactorDisabledEmail(locale, DETAILS)),
    },
    {
      name: "twoFactorRecoveryCode",
      ...(await e.twoFactorRecoveryCodeEmail(locale, "7KQ2-9XFD")),
    },
    {
      name: "backupCodesRegenerated",
      ...(await e.backupCodesRegeneratedEmail(locale, DETAILS)),
    },
    {
      name: "loginMethodConnected",
      ...(await e.loginMethodChangedEmail(locale, "GitHub", true, DETAILS)),
    },
    {
      name: "loginMethodDisconnected",
      ...(await e.loginMethodChangedEmail(locale, "Google", false, DETAILS)),
    },

    // API keys
    {
      name: "apiKeyCreated",
      ...(await e.apiKeyCreatedEmail(
        locale,
        "CI pipeline",
        "vr_live_9f2",
        DETAILS,
      )),
    },
    {
      name: "apiKeyDeleted",
      ...(await e.apiKeyDeletedEmail(locale, "CI pipeline", DETAILS)),
    },
    {
      name: "apiKeyRotation",
      ...(await e.apiKeyRotationEmail(
        locale,
        "CI pipeline",
        "1 September 2026",
        DETAILS,
      )),
    },
    {
      name: "apiKeyBindingReset",
      ...(await e.apiKeyBindingResetEmail(locale, "CI pipeline", DETAILS)),
    },
    {
      name: "rateLimited",
      ...(await e.rateLimitedEmail(
        locale,
        "203.0.113.42",
        DETAILS,
        "CI pipeline",
      )),
    },

    // Webhooks
    {
      name: "webhookCreated",
      ...(await e.webhookCreatedEmail(
        locale,
        "Ops channel",
        "https://hooks.example.dev/services/T0/B0/xyz",
        "discord",
        DETAILS,
      )),
    },
    {
      name: "webhookDeleted",
      ...(await e.webhookDeletedEmail(locale, "Ops channel", DETAILS)),
    },
    {
      name: "webhookSecretRotated",
      ...(await e.webhookSecretRotatedEmail(locale, "Ops channel", DETAILS)),
    },
    {
      name: "webhookDeliveryFailed",
      ...(await e.webhookDeliveryFailedEmail(
        locale,
        "https://hooks.example.dev/services/T0",
        {
          firstStatus: 500,
          retryStatus: null,
          manageUrl: "https://vulnradar.dev/alerts",
        },
      )),
    },

    // Scanning
    {
      name: "scanComplete",
      ...(await e.scanCompleteEmail(
        locale,
        "https://shop.example.dev/checkout",
        { critical: 1, high: 3, medium: 5, low: 2, info: 8, total: 19 },
        2840,
        4821,
      )),
    },
    {
      name: "scanCompleteClean",
      ...(await e.scanCompleteEmail(
        locale,
        "https://docs.example.dev",
        { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
        1910,
        4822,
      )),
    },
    {
      name: "criticalFindings",
      ...(await e.criticalFindingsEmail(
        locale,
        "https://shop.example.dev/checkout",
        [
          {
            title: "Reflected XSS in the search parameter",
            severity: "critical",
          },
          { title: "Session cookie missing the Secure flag", severity: "high" },
        ],
        [
          {
            title: "Content-Security-Policy allows unsafe-inline",
            severity: "high",
          },
        ],
        4821,
      )),
    },
    {
      name: "scheduledScanComplete",
      ...(await e.scheduledScanCompleteEmail(
        locale,
        "daily",
        "https://shop.example.dev",
        { critical: 0, high: 2, medium: 1, low: 0, info: 4, total: 7 },
        3120,
        4830,
      )),
    },
    {
      name: "scheduleCreated",
      ...(await e.scheduleCreatedEmail(
        locale,
        "https://shop.example.dev",
        "daily",
        DETAILS,
      )),
    },
    {
      name: "scheduleDeleted",
      ...(await e.scheduleDeletedEmail(
        locale,
        "https://shop.example.dev",
        DETAILS,
      )),
    },
    {
      name: "scheduleDisabled",
      ...(await e.scheduleDisabledEmail(
        locale,
        "https://internal.example.dev",
        "the host now resolves to a private address",
      )),
    },
    {
      name: "postureDigest",
      ...(await e.postureDigestEmail(locale, {
        siteCount: 6,
        newFindings: [
          {
            title: "Reflected XSS in the search parameter",
            severity: "critical",
            url: "https://shop.example.dev",
          },
          {
            title: "Session cookie missing the Secure flag",
            severity: "high",
            url: "https://app.example.dev",
          },
        ],
        newFindingsTotal: 5,
        newCriticalCount: 1,
        newHighCount: 4,
        currentOpenCount: 11,
        previousOpenCount: 7,
        trend: "up",
        windowDays: 7,
      })),
    },
    {
      name: "postureDigestQuiet",
      ...(await e.postureDigestEmail(locale, {
        siteCount: 3,
        newFindings: [],
        newFindingsTotal: 0,
        newCriticalCount: 0,
        newHighCount: 0,
        currentOpenCount: 2,
        previousOpenCount: 4,
        trend: "down",
        windowDays: 30,
      })),
    },

    // Lifecycle
    {
      name: "watchReminder",
      ...(await e.watchReminderEmail(
        locale,
        {
          host: "shop.example.dev",
          url: "https://shop.example.dev/",
          grade: "C",
          scanCount: 4,
          criticalCount: 1,
          highCount: 2,
        },
        "https://vulnradar.dev/schedules?schedule=https%3A%2F%2Fshop.example.dev%2F",
      )),
    },
    {
      name: "dormantNote",
      ...(await e.dormantNoteEmail(
        locale,
        {
          host: "app.example.dev",
          url: "https://app.example.dev/",
          grade: "B",
          scannedAt: WHEN,
        },
        "https://vulnradar.dev/dashboard?url=https%3A%2F%2Fapp.example.dev%2F",
      )),
    },
    {
      name: "certExpiry",
      ...(await e.certExpiryEmail(
        locale,
        "shop.example.dev",
        "2026-09-15T12:00:00.000Z",
        7,
      )),
    },
    {
      name: "googleRemovedNotice",
      ...(await e.googleRemovedNoticeEmail(
        locale,
        "https://vulnradar.dev/login?notice=google_removed&email=sam%40example.com",
      )),
    },

    // Teams
    {
      name: "teamInvite",
      ...(await e.teamInviteEmail(
        locale,
        "Payments Platform",
        "https://vulnradar.dev/teams/join?token=b7d3e1",
        "Priya",
        7,
      )),
    },
    {
      name: "teamInviteAccepted",
      ...(await e.teamInviteResolvedEmail(
        locale,
        "Payments Platform",
        "dev@example.dev",
        true,
      )),
    },
    {
      name: "teamInviteDeclined",
      ...(await e.teamInviteResolvedEmail(
        locale,
        "Payments Platform",
        "dev@example.dev",
        false,
      )),
    },
    {
      name: "teamMemberRemoved",
      ...(await e.teamMemberRemovedEmail(locale, "Payments Platform")),
    },
    {
      name: "teamRoleChanged",
      ...(await e.teamRoleChangedEmail(
        locale,
        "Payments Platform",
        "viewer",
        "admin",
      )),
    },
    {
      name: "teamDeleted",
      ...(await e.teamDeletedEmail(locale, "Payments Platform")),
    },
    {
      name: "teamOwnershipTransferredNew",
      ...(await e.teamOwnershipTransferredEmail(locale, {
        teamName: "Payments Platform",
        previousOwner: "Priya",
        newOwner: "Sam Rivera",
        recipient: "new",
      })),
    },
    {
      name: "teamOwnershipTransferredPrevious",
      ...(await e.teamOwnershipTransferredEmail(locale, {
        teamName: "Payments Platform",
        previousOwner: "Priya",
        newOwner: "Sam Rivera",
        recipient: "previous",
      })),
    },
    {
      name: "staffInvite",
      ...(await e.staffInviteEmail(
        locale,
        "Security Analyst",
        "https://vulnradar.dev/staff/accept?token=c9a2f4",
        "Priya",
      )),
    },

    // Billing
    {
      name: "paymentReceipt",
      ...(await e.paymentReceiptEmail(locale, {
        planName: "Team",
        amountCents: 1200,
        currency: "usd",
        date: "1 September 2026",
        invoiceUrl: "https://invoice.stripe.com/i/acct_1/live_abc",
      })),
    },
    {
      name: "referralWelcome",
      ...(await e.referralWelcomeEmail(locale, {
        planName: "Pro",
        discountCents: 250,
        currency: "usd",
        percent: 50,
        until: new Date("2026-12-01T00:00:00Z"),
      })),
    },
    {
      name: "referralSignups",
      ...(await e.referralSignupsEmail(locale, {
        count: 3,
        day: new Date("2026-09-01T00:00:00Z"),
        holdDays: 30,
      })),
    },
    {
      name: "referralCreditEarned",
      ...(await e.referralCreditEarnedEmail(locale, {
        amountCents: 250,
        currency: "usd",
        expiresAt: new Date("2027-09-01T00:00:00Z"),
      })),
    },
    {
      name: "referralCreditReversed",
      ...(await e.referralCreditReversedEmail(locale, {
        amountCents: 250,
        currency: "usd",
        reason: "refunded",
      })),
    },
    {
      name: "trialEnding",
      ...(await e.trialEndingEmail(locale, {
        planName: "Team",
        days: 7,
        trialEnd: new Date("2026-09-08T00:00:00Z"),
        amountCents: 500,
        currency: "usd",
        interval: "month",
        cardLast4: "4242",
        discountCents: 250,
      })),
    },
    {
      name: "paymentFailed",
      ...(await e.paymentFailedEmail(locale, {
        planName: "Team",
        amountCents: 1200,
        currency: "usd",
        nextAttempt: "4 September 2026",
        secondFailureCancels: true,
      })),
    },
    {
      name: "planCancelled",
      ...(await e.planCancelledEmail(locale, {
        planName: "Team",
        amountCents: 1200,
        currency: "usd",
      })),
    },
    {
      name: "subscriptionUpgraded",
      ...(await e.subscriptionChangedEmail(locale, {
        kind: "upgraded",
        planName: "Business",
        previousPlanName: "Team",
        effectiveDate: "1 September 2026",
      })),
    },
    {
      name: "subscriptionDowngraded",
      ...(await e.subscriptionChangedEmail(locale, {
        kind: "downgraded",
        planName: "Pro",
        previousPlanName: "Team",
        effectiveDate: "1 October 2026",
      })),
    },
    {
      name: "subscriptionCanceled",
      ...(await e.subscriptionChangedEmail(locale, {
        kind: "canceled",
        planName: "Team",
        effectiveDate: "1 October 2026",
      })),
    },
    {
      name: "subscriptionRenewed",
      ...(await e.subscriptionChangedEmail(locale, {
        kind: "renewed",
        planName: "Pro",
      })),
    },
    {
      name: "billingVerificationCode",
      ...(await e.billingVerificationCodeEmail(locale, "730914", 10)),
    },
    {
      name: "creditPurchaseReceipt",
      ...(await e.creditPurchaseReceiptEmail(locale, {
        credit: "ai",
        quantity: 500000,
        amountCents: 500,
        currency: "usd",
        date: "1 September 2026",
        invoiceUrl: null,
      })),
    },
    {
      name: "creditRefund",
      ...(await e.creditRefundEmail(locale, {
        credit: "ai",
        quantity: 500000,
        amountCents: 500,
        currency: "usd",
        disputed: false,
      })),
    },

    // Data and privacy
    {
      name: "dataRequestCreated",
      ...(await e.dataRequestCreatedEmail(locale, "export", DETAILS)),
    },

    // Contact and support
    {
      name: "contact",
      ...(await e.contactEmail(locale, { submissionId: 128, category: "bug" })),
    },
    {
      name: "contactConfirmation",
      ...(await e.contactConfirmationEmail(locale, { category: "bug" })),
    },
    {
      name: "supportTicketReceived",
      ...(await e.supportTicketReceivedEmail(locale, {
        ticketId: 3182,
        subject: "Scheduled scan stopped running on Tuesday",
        category: "help",
        body: "The nightly sweep of shop.example.dev has not produced a report since Tuesday.",
      })),
    },
    {
      name: "supportTicketStaffAlert",
      ...(await e.supportTicketStaffAlertEmail(locale, {
        ticketId: 3182,
        subject: "Scheduled scan stopped running on Tuesday",
        category: "help",
        fromEmail: "dana@example.dev",
        body: "The nightly sweep of shop.example.dev has not produced a report since Tuesday.",
        isNew: true,
      })),
    },
    {
      name: "supportTicketReply",
      ...(await e.supportTicketReplyEmail(locale, {
        ticketId: 3182,
        subject: "Scheduled scan stopped running on Tuesday",
        body: "The schedule was disabled automatically because the target started resolving to a private address. Re-add it once DNS is public again.",
      })),
    },
    {
      name: "supportTicketStatusChanged",
      ...(await e.supportTicketStatusChangedEmail(locale, {
        ticketId: 3182,
        subject: "Scheduled scan stopped running on Tuesday",
        status: "resolved",
      })),
    },

    // Written after this list was, and missing from it until now
    {
      name: "webhookModified",
      ...(await e.webhookModifiedEmail(
        locale,
        "Deploy alerts",
        ["address", "team"],
        "https://hooks.example.com/services/T000/B000/abcdef",
        { ...DETAILS, byTeammate: true },
      )),
    },
    {
      name: "scheduledScanFailed",
      ...(await e.scheduledScanFailedEmail(
        locale,
        "daily",
        "https://app.example.com/login",
        "The site did not answer within 30 seconds.",
      )),
    },
    {
      name: "apiKeyExpiring",
      ...(await e.apiKeyExpiringEmail(
        locale,
        "CI pipeline",
        WHEN,
        "https://vulnradar.dev/profile?tab=developer",
      )),
    },

    {
      name: "stepUpCode",
      ...(await signedInCodeEmail(locale, "reauth", "418305", 10)),
    },
    {
      name: "emailCodesSetupCode",
      ...(await signedInCodeEmail(locale, "setup", "418305", 10)),
    },
    {
      name: "bulkScanComplete",
      ...(await bulkScanCompleteEmail(
        [
          {
            scanId: 1,
            url: "https://app.example.com",
            status: "completed",
            summary: {
              critical: 1,
              high: 12,
              medium: 1040,
              low: 23,
              info: 1504,
              total: 2580,
            },
          },
          {
            scanId: 2,
            url: "https://shop.example.com",
            status: "failed",
            summary: null,
          },
        ],
        "https://vulnradar.dev/history",
        locale,
      )),
    },

    // Administration
    {
      name: "adminNotification",
      ...(await e.adminNotificationEmail(locale, {
        userName: "Sam",
        adminName: "Priya",
        title: "Scheduled maintenance on Saturday",
        message:
          "Scanning is paused between 02:00 and 04:00 UTC on Saturday while we move the worker pool.\nQueued scans run automatically afterwards.",
        type: "warning",
        timestamp: WHEN,
      })),
    },
    {
      name: "adminAccountChange",
      ...(await e.adminAccountChangeEmail(locale, {
        userName: "Sam",
        changes: [
          { field: "Plan", oldValue: "free", newValue: "team" },
          { field: "Daily scan limit", oldValue: "25", newValue: "500" },
        ],
        timestamp: WHEN,
        discordRoleBadge: "Premium",
      })),
    },
    {
      name: "adminAccountNotice",
      ...(await e.adminAccountNoticeEmail(locale, {
        userName: "Sam",
        change: "creditsGranted",
        values: { kind: "ai", amount: 200000 },
        timestamp: WHEN,
      })),
    },
  ]);
}
