import { NextResponse } from "next/server";
import { getServiceState } from "@/lib/admin/service-state";
import { getSettings } from "@/lib/config/runtime-config";
import { isEmailConfigured } from "@/lib/email/email";

// A handful of runtime-tier settings only matter to client components
// ("use client", can't call the server-only getSetting()/getSettings()
// resolver directly): poll intervals, dismiss windows, and a couple of
// feature flags that gate what a client component renders. This route is
// the one place those values cross from the admin-editable resolver to the
// browser. Nothing here is sensitive -- every value already ships in the
// client bundle today as a compiled default, this just makes the admin
// panel's edit actually reach the browser instead of being silently
// ignored. No auth required for the same reason.
export async function GET() {
  const settings = await getSettings([
    "VERSION_COOKIE_MAX_AGE_DAYS",
    "NOTIFICATION_POLL_INTERVAL_MS",
    "NOTIFICATION_DEFAULT_DISMISS_DAYS",
    "BROWSERBASE_LOGS_POLL_INTERVAL_MS",
    "SCAN_STATUS_POLL_INTERVAL_MS",
    // The watchdog budgets, so the dashboard keeps waiting for as long as the
    // server will let a scan run instead of giving up at a fixed 6 or 16
    // minutes once an admin has raised either.
    "SCAN_TIMEOUT_SECONDS",
    "CRAWL_SCAN_TIMEOUT_SECONDS",
    // All nine feature flags, not just PDF reports. Previously that was the
    // only one that crossed to the browser, so turning any other feature off
    // left its UI fully present and the user discovered the flag only from a
    // 403 on submit.
    "FEATURE_PDF_REPORTS",
    "FEATURE_DEMO_MODE",
    "FEATURE_TEAMS",
    "FEATURE_API_KEYS",
    "FEATURE_WEBHOOKS",
    "FEATURE_SCHEDULED_SCANS",
    "FEATURE_BULK_SCANS",
    "FEATURE_EMAIL_NOTIFICATIONS",
    "FEATURE_DOMAIN_VERIFICATION",
    // The contact form's message limit, so its maxLength and counter follow
    // the limit the contact route enforces once an admin changes it.
    "CONTACT_MESSAGE_MAX_LENGTH",
    // The date the pricing page prints beside "existing accounts keep what
    // they have until...".
    "BILLING_PLAN_CHANGES_EFFECTIVE_DATE",
  ] as const);
  const { maintenance } = await getServiceState();

  return NextResponse.json(
    {
      versionCookieMaxAgeDays: settings.VERSION_COOKIE_MAX_AGE_DAYS,
      notificationPollIntervalMs: settings.NOTIFICATION_POLL_INTERVAL_MS,
      notificationDefaultDismissDays:
        settings.NOTIFICATION_DEFAULT_DISMISS_DAYS,
      browserbaseLogsPollIntervalMs: settings.BROWSERBASE_LOGS_POLL_INTERVAL_MS,
      scanStatusPollIntervalMs: settings.SCAN_STATUS_POLL_INTERVAL_MS,
      scanTimeoutSeconds: settings.SCAN_TIMEOUT_SECONDS,
      crawlScanTimeoutSeconds: settings.CRAWL_SCAN_TIMEOUT_SECONDS,
      featurePdfReports: settings.FEATURE_PDF_REPORTS,
      featureDemoMode: settings.FEATURE_DEMO_MODE,
      featureTeams: settings.FEATURE_TEAMS,
      featureApiKeys: settings.FEATURE_API_KEYS,
      featureWebhooks: settings.FEATURE_WEBHOOKS,
      featureScheduledScans: settings.FEATURE_SCHEDULED_SCANS,
      featureBulkScans: settings.FEATURE_BULK_SCANS,
      featureEmailNotifications: settings.FEATURE_EMAIL_NOTIFICATIONS,
      featureDomainVerification: settings.FEATURE_DOMAIN_VERIFICATION,
      contactMessageMaxLength: settings.CONTACT_MESSAGE_MAX_LENGTH,
      planChangesEffectiveDate: settings.BILLING_PLAN_CHANGES_EFFECTIVE_DATE,
      // Whether this server can send mail at all. The Security tab hides
      // email codes without it (the first sign-in after turning them on
      // would wait for a code that never arrives), and the step-up for an
      // account with no password offers a fresh sign-in instead of a code.
      emailConfigured: isEmailConfigured(),
      // The admin maintenance switch. middleware.ts reads it from here over
      // loopback (it cannot reach the database) to answer signed-out page
      // requests with a 503, so crawlers do not index the maintenance screen
      // as the page. Public anyway: that screen is what everyone is shown.
      maintenance,
    },
    // Client components already have a compiled-constant fallback for
    // every one of these values, so a short cache is fine -- this is a
    // convenience refresh, not a security boundary.
    { headers: { "Cache-Control": "private, max-age=60" } },
  );
}
