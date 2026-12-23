"use client";

import {
  createContext,
  useContext,
  ReactNode,
  useEffect,
  useMemo,
} from "react";
import useSWR, { mutate as swrMutate } from "swr";
import type { UiState } from "@/lib/account/ui-state";
import { API } from "@/lib/config/client-constants";
import {
  isStaffRole,
  hasStaffPermission,
  canAccessAdmin,
  canAccessStaffPage,
  getStaffPermissions,
  type StaffPermission,
} from "@/lib/auth/permissions-client";
import {
  authPresenceSettled,
  computeAuthPresence,
} from "@/lib/auth/auth-presence";

export interface MeResponse {
  userId: number;
  email: string;
  name: string | null;
  tosAcceptedAt: string | null;
  /** Runtime-configurable TERMS_UPDATED_AT setting, echoed by /auth/me so the
   *  ToS gate can compare it against tosAcceptedAt without a second request. */
  termsUpdatedAt: string | null;
  /** TERMS_REVISED_AT: shown and announced once, never forces re-acceptance. */
  termsRevisedAt: string | null;
  termsRevisionSummary: string | null;
  /** True when this session is an active admin-impersonation session. */
  isImpersonating: boolean;
  totpEnabled: boolean;
  twoFactorMethod: string | null;
  /** False for an account created through GitHub or Discord (or Google,
   *  before 4.0) that
   *  never set a password: its security changes confirm with a mailed code
   *  (components/shared/email-step-up.tsx) instead of a password. */
  hasPassword: boolean;
  role: string;
  avatarUrl: string | null;
  onboardingCompleted: boolean;
  /** Tours, tour hints and the getting-started list (lib/account/ui-state.ts). */
  uiState: UiState;
  backupCodesInvalid: boolean;
  /** Account-level "scans are private by default" setting (Profile ->
   *  Privacy). Seeds the pre-scan "Keep this scan private" toggle's
   *  initial value -- see components/scanner/scan-form.tsx. */
  scansPrivateByDefault: boolean;
  discordId: string | null;
  discordUsername: string | null;
  /** CDN avatar hash from the discord_connections row (the "join our server"
   *  flow). Built into a cdn.discordapp.com URL by the caller. */
  discordAvatar: string | null;
  /** Whole avatar URL from the users row (the Discord sign-in flow). Only
   *  one of these two is ever set for a given account. */
  discordAvatarUrl: string | null;
  githubId: string | null;
  githubEmail: string | null;
  githubName: string | null;
  githubLogin: string | null;
  githubAvatarUrl: string | null;
  plan: string;
  /** Real, admin-configurable per-plan limit (lib/billing/plan-limits.ts),
   *  -1 meaning unlimited (billing disabled) -- see
   *  components/scanner/scan-form.tsx, which uses this to cap bulk-scan
   *  URL entry at what the caller's plan actually allows. */
  bulkScanUrls: number;
  /** Active API keys the caller's plan allows, resolved live the same way as
   *  bulkScanUrls (admin edits, gifts, the staff floor), -1 meaning
   *  unlimited (billing disabled). What POST /keys enforces. */
  apiKeys: number;
  /** Shortest interval, in hours, the plan lets a schedule run at (168
   *  weekly .. 1 hourly), resolved live like bulkScanUrls. */
  scheduleMinIntervalHours: number;
  /** Set only in the notice period before the 4.0 plan changes apply. */
  planChangeNotice: {
    effectiveDate: string;
    historyRetentionDays: number;
  } | null;
  subscriptionStatus: string | null;
  giftedSubscription: {
    plan: string;
    expiresAt: string;
  } | null;
  badges: Array<{
    id: number;
    name: string;
    display_name: string;
    color: string | null;
    awarded_at: string;
  }>;
}

interface AuthContextType {
  me: MeResponse | null;
  isLoading: boolean;
  /** /auth/me has answered. False while it is out and after it failed, when a
   *  null `me` does not mean signed out. */
  settled: boolean;
  // Permission helpers
  isStaff: boolean;
  canAccessAdmin: boolean;
  canAccessStaffPage: boolean;
  hasPermission: (permission: StaffPermission) => boolean;
  permissions: StaffPermission[];
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * Reads /auth/me. Only a 401 means "nobody is signed in" and becomes null.
 * Every other non-2xx (a 429, a 502, the maintenance 503, an HTML error page)
 * is a failed read, not an answer about the session, so it throws and SWR
 * keeps the last good `me`. Parsing those bodies as a user instead handed the
 * effect below an object with no userId, which it reads as signed out: it
 * dropped vr_auth_cache and the data-vr-auth attributes, so a rate limit or a
 * deploy blip showed a signed-in person the logged-out shell. A session that
 * really ended still answers 401 on the next read that reaches the server.
 */
export async function authFetcher(url: string): Promise<MeResponse | null> {
  const res = await fetch(url);
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`auth/me answered ${res.status}`);
  return res.json();
}

/**
 * How long SWR treats an /auth/me response as fresh, so the ten-odd
 * components reading useAuth() across one page load share a single request.
 * Named because three separate places (refreshAuthCache below,
 * clearAuthCache below it, and the login flow's comment) describe it in
 * prose as "5 minutes"; as a bare 300000 in one file, changing it here left
 * all three of those descriptions silently wrong.
 */
const AUTH_CACHE_DEDUPE_MS = 5 * 60 * 1000;

/**
 * errorRetryCount bounds the retries a failed read gets. SWR's default retries
 * forever with backoff, which against a 429 or a maintenance 503 is a loop of
 * requests from every open tab for as long as the problem lasts.
 */
export const AUTH_SWR_OPTIONS = {
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
  dedupingInterval: AUTH_CACHE_DEDUPE_MS,
  keepPreviousData: true,
  errorRetryCount: 3,
} as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const {
    data: me,
    error,
    isLoading: requesting,
  } = useSWR<MeResponse | null>(API.AUTH.ME, authFetcher, AUTH_SWR_OPTIONS);
  // SWR reports loading again on every retry of a failed first read, because
  // there is still no data. Consumers that already settled on "no answer"
  // would flip back to their skeletons up to errorRetryCount times, so a
  // failure stays settled until a retry brings an answer.
  const isLoading = requesting && error === undefined;

  // Compute permissions based on role
  const userRole = me?.role || null;
  const authHelpers = useMemo(
    () => ({
      isStaff: isStaffRole(userRole),
      canAccessAdmin: canAccessAdmin(userRole),
      canAccessStaffPage: canAccessStaffPage(userRole),
      hasPermission: (permission: StaffPermission) =>
        hasStaffPermission(userRole, permission),
      permissions: getStaffPermissions(userRole),
    }),
    [userRole],
  );

  // Keep localStorage + the injected <style> in sync so the blocking script
  // in layout.tsx shows the right elements before React loads. Runs on EVERY
  // resolved /me result, signed in or out: a logged-out result must actively
  // tear the cache + CSS down, or a session revoked elsewhere ("Sign out
  // everywhere", an admin force-logout, another device, or plain expiry)
  // leaves this browser reading a stale vr_auth_cache on the next visit and
  // showing a logged-in shell for an account that is no longer signed in.
  useEffect(() => {
    // Only a real answer moves the cache: a user, or null for a 401. A first
    // read still in flight, or one that failed with a 429, a 502 or a
    // maintenance 503, leaves `me` undefined, and clearing on that signed a
    // signed-in visitor's shell out until the next good read.
    if (!authPresenceSettled(me, isLoading)) return;

    const { cache, auth, staff } = computeAuthPresence(me);
    try {
      if (cache === null) localStorage.removeItem("vr_auth_cache");
      else localStorage.setItem("vr_auth_cache", cache);
    } catch {
      // storage blocked or full: the cache only speeds up the first paint,
      // the /me result above is still what the app trusts
    }

    // The same two attributes the pre-hydration script in app/layout.tsx
    // stamps, now corrected against the real /auth/me answer rather than the
    // cached guess. Toggling an attribute here replaces managing a <style>
    // element, which could not be done without appending to document.head.
    const el = document.documentElement;
    if (auth) el.setAttribute("data-vr-auth", "1");
    else el.removeAttribute("data-vr-auth");
    if (staff) el.setAttribute("data-vr-staff", "1");
    else el.removeAttribute("data-vr-staff");
  }, [me, isLoading]);

  return (
    <AuthContext.Provider
      value={{
        me: me ?? null,
        isLoading,
        settled: authPresenceSettled(me, isLoading),
        ...authHelpers,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}

/**
 * Mirror of clearAuthCache below, for the opposite direction: call right
 * after a successful login so components reading useAuth() (the AI chat
 * widget, nav, etc.) see the signed-in state immediately instead of
 * whatever /auth/me returned before login, cached for up to
 * AUTH_CACHE_DEDUPE_MS since AuthProvider lives in the root layout and
 * survives the client-side navigation a login redirect performs.
 */
export function refreshAuthCache() {
  swrMutate(API.AUTH.ME);
}

export function clearAuthCache() {
  // Immediately set SWR's in-memory cache to null so any still-mounted
  // components (AuthProvider lives in root layout, so it persists across
  // navigations) see no user data before the page reload completes.
  swrMutate(API.AUTH.ME, null, { revalidate: false });

  try {
    localStorage.removeItem("vr_auth_cache");
    // Wipe all app-namespaced keys so no user data leaks after sign-out
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith("vulnradar_")) toRemove.push(k);
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // storage blocked: this page could not have written anything there to
    // wipe, and the SWR cache above is already cleared
  }
  document.documentElement.removeAttribute("data-vr-auth");
  document.documentElement.removeAttribute("data-vr-staff");
}
