import type { NotificationColumn } from "@/lib/notifications/columns";

// The groups as mocked (profile-notifications.html), in the order the rows
// are drawn. The words on each row are profile.notifications.columns.<column>,
// translated copies of PREFERENCE_COPY, the table /unsubscribe reads as well.
// `emailOnly` groups vanish when this instance sends security email only;
// inside the account group, only the columns isSecurityColumn names survive
// that switch.
export const NOTIFICATION_GROUPS: {
  id: "security" | "scans" | "api" | "account" | "product";
  hasSecurityOnlyDescription?: boolean;
  emailOnly: boolean;
  columns: NotificationColumn[];
}[] = [
  {
    id: "security",
    emailOnly: false,
    columns: [
      "email_security",
      "email_new_login",
      "email_password_change",
      "email_2fa_change",
      "email_session_revoked",
    ],
  },
  {
    id: "scans",
    emailOnly: true,
    columns: [
      "email_scan_complete",
      "email_critical_findings",
      "email_regression_alert",
      "email_schedules",
      "email_cert_expiry",
    ],
  },
  {
    id: "api",
    emailOnly: true,
    columns: [
      "email_api_keys",
      "email_api_limit_warning",
      "email_webhooks",
      "email_webhook_failure",
    ],
  },
  {
    id: "account",
    hasSecurityOnlyDescription: true,
    emailOnly: false,
    columns: [
      "email_data_requests",
      "email_account_deletion",
      "email_team_invite",
      "email_team_changes",
    ],
  },
  {
    // Reminders sit here too: they are about using the product, not about a
    // scan result. Tips and product updates were once only changeable from
    // the token-gated /unsubscribe page; this mirrors its Product group.
    id: "product",
    emailOnly: true,
    columns: [
      "email_product_updates",
      "email_tips_guides",
      "email_reminders",
      "email_referrals",
    ],
  },
];
