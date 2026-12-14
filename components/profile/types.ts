// Profile page type definitions

import type { NotificationPrefs } from "@/lib/notifications/columns";

export interface UserBadge {
  id: number;
  name: string;
  display_name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  priority: number;
  is_limited: boolean;
  awarded_at: string;
}

export interface ProfileUser {
  userId: number;
  email: string;
  name: string | null;
  totpEnabled?: boolean;
  twoFactorMethod?: string | null;
  avatarUrl?: string | null;
  role?: string;
  badges?: UserBadge[];
  discordId?: string | null;
  discordUsername?: string | null;
  /** CDN avatar hash (discord_connections). */
  discordAvatar?: string | null;
  /** Whole avatar URL (users row, written by the Discord sign-in flow). */
  discordAvatarUrl?: string | null;
  /** False only for an OAuth-only account that never set a password. */
  hasPassword?: boolean;
  githubId?: string | null;
  githubEmail?: string | null;
  githubName?: string | null;
  githubLogin?: string | null;
  githubAvatarUrl?: string | null;
}

export interface ApiKey {
  id: number;
  key_prefix: string;
  name: string;
  daily_limit: number;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  usage_today: number;
  /** null for a key created before scoping existed -- treat as full access
   * (see resolveApiKeyScopes in lib/config/client-constants.ts). */
  scopes?: string[] | null;
}

export interface DataRequestInfo {
  hasData: boolean;
  canDownloadNew: boolean;
  cooldownEndsAt?: string;
  lastDownloadAt?: string;
}

export interface BillingInfo {
  billingEnabled: boolean;
  /**
   * The plan id (`free`, `core_supporter`, ...). Deliberately the only plan
   * field here: this type describes GET /api/v3/billing, which returns an id
   * and no display name. A `planName` used to sit beside it, and the Billing
   * tab rendered it as its headline, so the top line of the paid-account
   * screen was an empty paragraph for every user. The display name is derived
   * from this id through lib/billing/catalog.ts's getPlanById, which is the
   * same catalog the pricing page, the Stripe webhook emails and the admin
   * billing overview all name plans from.
   */
  plan: string;
  subscriptionStatus: string | null;
  stripeCustomerId: string | null;
  subscription: {
    id: string;
    status: string;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    cancelAt: string | null;
    // Price info
    priceAmount: number | null;
    priceCurrency: string | null;
    priceInterval: string | null;
    priceIntervalCount: number | null;
    // Payment method info
    cardBrand: string | null;
    cardLast4: string | null;
    cardExpMonth: number | null;
    cardExpYear: number | null;
    // Invoice info
    lastPaymentAmount: number | null;
    lastPaymentStatus: string | null;
    lastPaymentDate: string | null;
    // Next billing
    nextBillingDate: string | null;
  } | null;
  giftedSubscription: {
    plan: string;
    expiresAt: string;
    startedAt: string;
  } | null;
  usage: {
    used: number;
    limit: number;
    remaining: number;
    resetsAt: string;
    unlimited: boolean;
  };
  limits: {
    free: number;
    core_supporter: number;
    pro_supporter: number;
    elite_supporter: number;
  };
  /**
   * AI finding verification only -- chat and AI scan summaries are
   * free/unmetered on every plan, so they have no quota to show here. See
   * lib/billing/ai-usage.ts's checkAiUsageQuota, the same source
   * components/pricing/pricing-features.tsx's "AI finding verification"
   * row reads.
   */
  aiUsage: {
    used: number;
    /** -1 means unlimited (billing disabled or the user's own AI key -- a staff caller resolves to at least the Pro Supporter cap, keeping a higher paid or gifted plan, never -1). */
    limit: number;
    resetsAt: string;
    windowHours: number;
    unlimited: boolean;
    usingOwnAi: boolean;
    /** Purchased AI verification token balance (lib/billing/ai-usage.ts's
     *  ai_credit_balance column) -- never reset by the window above, spent
     *  only as a fallback once the free per-window allowance is exhausted. */
    creditBalance: number;
  };
  /**
   * GitHub repo AI code review only. Resets on the exact same fixed
   * window as aiUsage above (see lib/billing/github-review-usage.ts's
   * checkGithubReviewQuota, which imports its window resolution directly
   * from lib/billing/ai-usage.ts), through its own separate cap sized for
   * a whole-repo call instead of one chat/verify/summary call.
   */
  githubReviewUsage: {
    used: number;
    /** -1 means unlimited (billing disabled or the user's own AI key -- a staff caller resolves to at least the Pro Supporter cap, keeping a higher paid or gifted plan, never -1). 0 means the plan doesn't include the feature at all (see the free-plan daily trial in lib/billing/github-review-usage.ts). */
    limit: number;
    resetsAt: string;
    windowHours: number;
    unlimited: boolean;
    usingOwnAi: boolean;
    /** Purchased GitHub review token balance (lib/billing/github-review-usage.ts's
     *  github_credit_balance column) -- never reset by the window above, spent
     *  only as a fallback once the free per-window allowance is exhausted.
     *  Never a fallback for the hidden 0-limit free-trial state. */
    creditBalance: number;
  };
  /**
   * Live-browser (Browserbase) session minutes -- see
   * lib/billing/browserbase-usage.ts. Resets monthly, not on the fixed
   * AI_USAGE_WINDOW_HOURS window aiUsage/githubReviewUsage above share.
   */
  browserbaseUsage: {
    /** Real usage, in seconds -- see lib/billing/browserbase-usage.ts's
     *  own header comment for why this isn't tracked in whole minutes. */
    usedSeconds: number;
    /** -1 means unlimited (billing disabled). 0 means the plan doesn't include the feature at all. */
    limitMinutes: number;
    resetsAt: string;
    unlimited: boolean;
    /** Purchased Browserbase minute balance, in seconds -- never reset by
     *  the period above, spent only as a fallback once the free monthly
     *  allowance is exhausted. */
    creditBalanceSeconds: number;
  };
}

export interface WebhookItem {
  id: number;
  /** null for a teammate who cannot write to it: the URL of a Discord or Slack
   *  webhook is the credential for posting there. */
  url: string | null;
  /** Just the host, for showing a row whose URL is withheld. */
  url_host?: string | null;
  name: string;
  type: string;
  active: boolean;
  created_at: string;
  /** Who created it. The list also carries webhooks a teammate shared, and
   *  only the creator may change a webhook's team. */
  user_id?: number;
  /** The team it fires for, or null when it is personal. */
  team_id?: number | null;
}

export interface ScheduleItem {
  id: number;
  url: string;
  frequency: string;
  active: boolean;
  created_at: string;
  last_run: string | null;
  next_run: string | null;
  /** UTC hour (0-23) the schedule prefers to run at. */
  preferred_hour_utc?: number;
  /** UTC day of week (0-6, Sunday=0). Only meaningful for a weekly schedule. */
  preferred_day_of_week?: number;
  /** UTC day of month (1-28). Only meaningful for a monthly schedule. */
  preferred_day_of_month?: number;
  /** Who created it. The list also carries schedules a teammate shared, and
   *  PATCH refuses a team change from anyone but the owner. */
  user_id?: number;
  /** The team it is shared with, or null when it is personal. */
  team_id?: number | null;
}

/**
 * The email preference flags, one per column. Declared once in
 * lib/notifications/columns.ts, which has no server imports, so this screen
 * and the routes it talks to cannot disagree about what exists.
 */
export type { NotificationPrefs };

export type ProfileTab =
  | "general"
  | "security"
  | "social"
  | "billing"
  | "referrals"
  | "developer"
  | "notifications"
  | "privacy"
  | "ai"
  | "data";

/**
 * Edits held for the profile page's save bar. The name, the email and the
 * email change's current password are not here: ProfileDetailsDialog in the
 * General tab saves them itself, so the password lives only in that dialog's
 * state and is gone when it closes, rather than in this page-wide object.
 */
export interface PendingChanges {
  notifications?: Partial<NotificationPrefs>;
  /** Pending edit to the account-level "scans are private by default"
   *  setting (Privacy tab). See PUT /api/v3/account/privacy. */
  scansPrivateByDefault?: boolean;
  /** Pending edit to the account-level "list new shares in Public Scans by
   *  default" setting (Privacy tab). See PUT /api/v3/account/share-privacy. */
  sharePubliclyListedByDefault?: boolean;
  /** Pending edit to the account-level posture-digest opt-in (Notifications
   *  tab). See PUT /api/v3/account/posture-digest. */
  digestEmailEnabled?: boolean;
}

/**
 * How many fields the save bar is holding. The Posture Digest switch writes
 * two columns (users.digest_email_enabled and
 * notification_preferences.email_posture_digest, see the Notifications tab),
 * so the mirror is not counted or one switch read as two changes.
 */
export function countPendingChanges(pending: PendingChanges): number {
  const notifications = Object.keys(pending.notifications ?? {}).filter(
    (key) => key !== "email_posture_digest",
  ).length;
  return (
    notifications +
    (pending.scansPrivateByDefault !== undefined ? 1 : 0) +
    (pending.sharePubliclyListedByDefault !== undefined ? 1 : 0) +
    (pending.digestEmailEnabled !== undefined ? 1 : 0)
  );
}

// Common props for all profile tab components
export interface ProfileTabProps {
  user: ProfileUser | null;
  loading: boolean;
  error: string | null;
  success: string | null;
  setError: (error: string | null) => void;
  setSuccess: (success: string | null) => void;
  onTabChange: (tab: ProfileTab) => void;
  pendingChanges: PendingChanges;
  setPendingChanges: React.Dispatch<React.SetStateAction<PendingChanges>>;
  discardKey?: number; // Incremented when discard is clicked to trigger child component resets
  saveKey?: number; // Incremented after successful save to update original values in child components
  // Pre-loaded data from parent to avoid loading delays
  preloadedApiKeys?: ApiKey[];
  preloadedNotifPrefs?: NotificationPrefs | null;
  preloadedBillingInfo?: BillingInfo | null;
  preloadedDataReqInfo?: DataRequestInfo | null;
  /** Account-level "scans are private by default" setting (Privacy tab). */
  preloadedScansPrivateByDefault?: boolean | null;
  /** Account-level "list new shares in Public Scans by default" setting
   *  (Privacy tab). See PUT /api/v3/account/share-privacy. */
  preloadedSharePubliclyListedByDefault?: boolean | null;
  /** Account-level posture-digest opt-in (Notifications tab). See
   *  PUT /api/v3/account/posture-digest. */
  preloadedDigestEmailEnabled?: boolean | null;
  setApiKeys?: React.Dispatch<React.SetStateAction<ApiKey[]>>;
  setNotifPrefs?: React.Dispatch<
    React.SetStateAction<NotificationPrefs | null>
  >;
  setBillingInfo?: React.Dispatch<React.SetStateAction<BillingInfo | null>>;
  setDataReqInfo?: React.Dispatch<React.SetStateAction<DataRequestInfo | null>>;
  /**
   * Patch the parent's `user` so a change a tab makes locally (e.g. toggling
   * 2FA) survives a tab switch. Without this the parent's `user` stays stale
   * and the tab, which remounts on switch, re-seeds from it -- showing the old
   * value (a false 2FA all-clear). Must be a stable reference.
   */
  onUserPatch?: (patch: Partial<ProfileUser>) => void;
}
