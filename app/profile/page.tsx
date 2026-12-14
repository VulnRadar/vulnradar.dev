"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useLocale, useTranslations } from "next-intl";
import { tourAnchor } from "@/lib/tour/anchors";
import { API } from "@/lib/config/client-constants";
import { refreshAuthCache } from "@/components/providers/auth-provider";
import {
  useQueryParam,
  getQueryParam,
  setQueryParams,
} from "@/lib/ui/url-state";

const ImageCropDialog = dynamic(
  () =>
    import("@/components/modals/image-crop-dialog").then((m) => ({
      default: m.ImageCropDialog,
    })),
  { ssr: false },
);
import type {
  ProfileUser,
  ApiKey,
  BillingInfo,
  DataRequestInfo,
  NotificationPrefs,
  ProfileTab,
  PendingChanges,
} from "@/components/profile/types";
import { countPendingChanges } from "@/components/profile/types";
import {
  PROFILE_REFERRALS_SECTION,
  PROFILE_SECTION_GROUPS,
  resolveProfileTab,
} from "@/components/profile/profile-sections";
import { useReferralStatus } from "@/components/referrals/use-referral-status";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { profileTabEnabled } from "@/lib/config/feature-surfaces";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { ProfileDataSkeleton } from "@/components/profile/profile-skeleton";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FloatingSaveBar } from "@/components/shared/floating-save-bar";
import { SectionPicker } from "@/components/shared/section-picker";
import { useConfirm } from "@/components/shared/use-confirm";
import { scrollBehavior } from "@/lib/ui/scroll-behavior";

// Every tab is code-split. All eight were static imports (~9,500 lines once the
// Developer tab's three sections are counted, plus the QR-code library behind
// Security and the react-icons set behind Billing), so one visit to /profile
// downloaded and parsed all of it to render the General tab. Only one tab
// renders at a time behind its `activeProfileTabSafe === ...` guard, and the
// rest are fetched on demand, the way app/admin/page.tsx does its panels.
// ssr:false because the page is a client component that renders a skeleton
// until the account has loaded: there is never a tab to server-render.
//
// The fallback is the same ProfileDataSkeleton the page already shows while the
// account loads, so the panel does not change shape between "waiting for the
// account" and "waiting for the tab's code".
//
// The chunk loaders are kept apart from the components so a tab can also be
// requested ahead of being rendered (prefetchTab below).
const tabChunks = {
  general: () => import("@/components/profile/tabs/profile-general-tab"),
  security: () => import("@/components/profile/tabs/profile-security-tab"),
  social: () => import("@/components/profile/tabs/profile-social-tab"),
  billing: () => import("@/components/profile/tabs/profile-billing-tab"),
  referrals: () => import("@/components/profile/tabs/profile-referrals-tab"),
  developer: () => import("@/components/profile/tabs/profile-developer-tab"),
  notifications: () =>
    import("@/components/profile/tabs/profile-notifications-tab"),
  privacy: () => import("@/components/profile/tabs/profile-privacy-tab"),
  ai: () => import("@/components/profile/tabs/profile-ai-settings-tab"),
  data: () => import("@/components/profile/tabs/profile-data-tab"),
} satisfies Record<ProfileTab, () => Promise<unknown>>;

const tabLoading = () => <ProfileDataSkeleton />;

const ProfileGeneralTab = dynamic(
  () => tabChunks.general().then((m) => ({ default: m.ProfileGeneralTab })),
  { ssr: false, loading: tabLoading },
);
const ProfileSecurityTab = dynamic(
  () => tabChunks.security().then((m) => ({ default: m.ProfileSecurityTab })),
  { ssr: false, loading: tabLoading },
);
const ProfileSocialTab = dynamic(
  () => tabChunks.social().then((m) => ({ default: m.ProfileSocialTab })),
  { ssr: false, loading: tabLoading },
);
const ProfileBillingTab = dynamic(
  () => tabChunks.billing().then((m) => ({ default: m.ProfileBillingTab })),
  { ssr: false, loading: tabLoading },
);
const ProfileReferralsTab = dynamic(
  () => tabChunks.referrals().then((m) => ({ default: m.ProfileReferralsTab })),
  { ssr: false, loading: tabLoading },
);
const ProfileDeveloperTab = dynamic(
  () => tabChunks.developer().then((m) => ({ default: m.ProfileDeveloperTab })),
  { ssr: false, loading: tabLoading },
);
const ProfileNotificationsTab = dynamic(
  () =>
    tabChunks
      .notifications()
      .then((m) => ({ default: m.ProfileNotificationsTab })),
  { ssr: false, loading: tabLoading },
);
const ProfilePrivacyTab = dynamic(
  () => tabChunks.privacy().then((m) => ({ default: m.ProfilePrivacyTab })),
  { ssr: false, loading: tabLoading },
);
const ProfileAiSettingsTab = dynamic(
  () => tabChunks.ai().then((m) => ({ default: m.ProfileAiSettingsTab })),
  { ssr: false, loading: tabLoading },
);
const ProfileDataTab = dynamic(
  () => tabChunks.data().then((m) => ({ default: m.ProfileDataTab })),
  { ssr: false, loading: tabLoading },
);

// Starts a tab's download without rendering it. Run for the tab in the URL as
// the page mounts, so its code arrives while the account is still loading
// instead of after it, and for a section entry on hover or focus, so the click
// finds the chunk already there. A failure is dropped on purpose: dynamic()
// asks for the chunk again when the tab actually renders, and that is the
// attempt whose failure matters.
const prefetchTab = (id: ProfileTab) => {
  tabChunks[id]().catch(() => {});
};

// The section picker draws its own entries, so the page finds which one the
// pointer or focus is on from the entry's text: the desktop entry reads just
// the label, a sheet row the label and then its description, and no label is
// the start of another. The labels are the reader's language's, so the caller
// passes them in.
const ALL_SECTIONS = [
  ...PROFILE_SECTION_GROUPS.flatMap((g) => g.sections),
  PROFILE_REFERRALS_SECTION,
];
function sectionUnder(
  target: EventTarget | null,
  labelOf: (id: ProfileTab) => string,
): ProfileTab | null {
  if (!(target instanceof Element)) return null;
  const entry = target.closest("button, a");
  const text = entry?.textContent?.trim() ?? "";
  return ALL_SECTIONS.find((s) => text.startsWith(labelOf(s.id)))?.id ?? null;
}

// Keyed by the ?github_error= the OAuth callback sends back. A Map, not an
// object literal: the code comes from the URL, and ?github_error=constructor
// read Object.prototype.constructor off a plain object and handed setError a
// function instead of a sentence.
// The values are keys of the profile namespace, not sentences.
const GITHUB_CONNECT_ERRORS = new Map<string, string>([
  ["denied", "githubConnect.denied"],
  ["invalid", "githubConnect.invalid"],
  ["invalid_state", "githubConnect.invalidState"],
  ["expired", "githubConnect.expired"],
  ["session_expired", "githubConnect.sessionExpired"],
  ["not_configured", "githubConnect.notConfigured"],
  ["already_linked", "githubConnect.alreadyLinked"],
  ["impersonation_blocked", "githubConnect.impersonationBlocked"],
  ["failed", "githubConnect.failed"],
]);

// The one list the Developer tab loads here: where its GET lives and the key
// the list sits under in the answer. Webhooks and schedules load on /alerts
// and /schedules.
const API_KEYS_LIST = { url: API.KEYS, key: "keys" };

function listFrom<T>(data: unknown, key: string): T[] {
  if (Array.isArray(data)) return data as T[];
  const list = (data as Record<string, unknown> | null)?.[key];
  return Array.isArray(list) ? (list as T[]) : [];
}

export default function ProfilePage() {
  return <ProfileContent />;
}

function ProfileContent() {
  const t = useTranslations("profile");
  const locale = useLocale();
  const router = useRouter();
  const [activeProfileTab, setActiveProfileTabRaw] = useQueryParam<string>(
    "tab",
    "general",
  );
  const [devSection] = useQueryParam<string>("dtab", "");
  // An old ?tab= lands on the section that holds it now, or on the page its
  // content moved to (webhooks, schedules, verified domains).
  const target = resolveProfileTab(activeProfileTab, devSection);
  // Developer is entirely one feature group: API keys + webhooks + scheduled
  // scans, so it survives while any one of the three is on. Each flag stands
  // in at its compiled build-time default until the live config lands, which
  // is the value the deployment was built with, so the nav does not reflow
  // after paint.
  const clientConfig = useClientConfig();
  // Referrals exists only while the program is on, which only the route can
  // say. It is listed once it has answered yes. A link straight to it holds
  // the page on it while the answer is on its way, and drops to General if
  // the answer is no, so a shared ?tab=referrals never shows a dead panel.
  const referral = useReferralStatus();
  const referralsLinked =
    target.kind === "section" && target.id === "referrals";
  const tabEnabled = (tab: ProfileTab): boolean =>
    tab === "referrals"
      ? referral.status.kind === "ready" ||
        (referralsLinked && referral.status.kind !== "off")
      : profileTabEnabled(tab, clientConfig);
  // A ?tab= pointing at a disabled tab lands on General rather than on a panel
  // the nav no longer offers a way back from.
  const activeProfileTabSafe: ProfileTab =
    target.kind === "section" && tabEnabled(target.id) ? target.id : "general";
  const movedTo = target.kind === "page" ? target.href : null;
  const onTab = (id: ProfileTab) => activeProfileTabSafe === id;

  // The redirect keeps whatever else the old link carried (?preset=,
  // ?schedule=), minus the two parameters that named this page's section.
  useEffect(() => {
    if (!movedTo) return;
    const params = new URLSearchParams(window.location.search);
    params.delete("tab");
    params.delete("dtab");
    const query = params.toString();
    router.replace(query ? `${movedTo}?${query}` : movedTo);
  }, [movedTo, router]);

  // admin: always reflect the current tab in the URL, even on first
  // load when no tab has been clicked. Otherwise the URL is
  // /profile with no ?tab= which is ambiguous (the default could
  // change in the future).
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.location.search.includes("tab=")) {
      setActiveProfileTabRaw(activeProfileTabSafe);
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reads the URL rather than activeProfileTabSafe: on this first commit the
  // state still holds the server-matching fallback ("general"), and the real
  // ?tab= is only applied by a layout effect that runs after this closure was
  // made. A deep link to ?tab=security would otherwise prefetch the wrong tab.
  useEffect(() => {
    const fromUrl = getQueryParam("tab");
    const landing = resolveProfileTab(fromUrl, getQueryParam("dtab"));
    prefetchTab(landing.kind === "section" ? landing.id : "general");
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Freshly issued 2FA backup codes are shown exactly once, and the Security
  // tab that renders them unmounts (losing its local state) on every
  // profile-tab switch. This tracks whether an unsaved set is currently
  // showing there, so handleProfileTabChange below can confirm before
  // letting a switch destroy it. Stable ref, same pattern as patchUser.
  const [hasUnsavedBackupCodes, setHasUnsavedBackupCodes] = useState(false);
  const handleUnsavedBackupCodesChange = useCallback(
    (hasUnsaved: boolean) => setHasUnsavedBackupCodes(hasUnsaved),
    [],
  );

  // The tab a confirmed "leave anyway" will switch to, or null. Native
  // window.confirm was the first version of this and it is the one thing the
  // app has one dialog for: it cannot be styled, it blocks the tab, and it
  // reads as a browser warning rather than as part of the page.
  const [pendingTabSwitch, setPendingTabSwitch] = useState<ProfileTab | null>(
    null,
  );
  const { confirm, confirmDialog } = useConfirm();

  // Change tab: just update the query param, no page reload
  const handleProfileTabChange = (tab: ProfileTab) => {
    // Leaving the Security tab right now would unmount it and destroy the
    // one-time backup codes it is holding with no way back. Smaller than
    // lifting the codes themselves up here: it keeps the plaintext codes out
    // of a second, longer-lived component instead of duplicating them.
    if (hasUnsavedBackupCodes && tab !== "security") {
      setPendingTabSwitch(tab);
      return;
    }
    // Clear any pending changes when switching tabs
    if (Object.keys(pendingChanges).length > 0) {
      setPendingChanges({});
    }
    // dtab is a sub-tab that only means something within whichever tab set
    // it (the GitHub-connect redirect's "github", Developer's old sub-tabs).
    // Switching the top-level tab without clearing it left it stuck in the
    // URL. setQueryParams updates both atomically and emits change events for
    // both keys, which the useQueryParam hooks above already listen for.
    setQueryParams({ tab, dtab: null });
  };
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [loading, setLoading] = useState(true);
  // A 401/403 sends the user to /login, and the redirect is not instant, so
  // this keeps the skeleton up in the meantime rather than flashing the
  // "could not be loaded" screen at someone who is simply signed out.
  const [redirectingToLogin, setRedirectingToLogin] = useState(false);
  // Separate from `error` because `error` auto-clears after 8 seconds. This
  // one describes a page that never loaded at all, so it has to persist.
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Stable patcher so a tab (e.g. Security's 2FA toggle) can keep this local
  // `user` current; without it a tab's change reverts on the next tab switch.
  const patchUser = useCallback(
    (patch: Partial<ProfileUser>) =>
      setUser((u) => (u ? { ...u, ...patch } : u)),
    [],
  );

  // Unified pending changes system
  const [pendingChanges, setPendingChanges] = useState<PendingChanges>({});
  const [discardKey, setDiscardKey] = useState(0); // Incremented to trigger child component resets
  const [saveKey, setSaveKey] = useState(0); // Incremented after save to update original values

  // Avatar state
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [cropDialogOpen, setCropDialogOpen] = useState(false);
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  async function handleCroppedAvatar(croppedDataUrl: string) {
    setUploadingAvatar(true);
    setError(null);
    try {
      const res = await fetch(API.AUTH.UPDATE, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatarUrl: croppedDataUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        // Fallback string, matching every other save path in this file. A
        // non-2xx body without an `error` key set this to undefined, which
        // made the banner condition below falsy, so the upload failed with
        // no message at all and the crop dialog stayed open as if nothing
        // had happened.
        setError(data.error || t("page.avatarFailed"));
      } else {
        setUser((prev) =>
          prev ? { ...prev, avatarUrl: data.avatarUrl } : prev,
        );
        // Same staleness fix as saveAllPendingChanges below: this only
        // updates this page's own local `user` state, not the app-wide
        // useAuth() cache the nav avatar and everywhere else reads from.
        refreshAuthCache();
        setSuccess(t("page.avatarUpdated"));
        setCropDialogOpen(false);
        setCropImageSrc(null);
      }
    } catch {
      setError(t("page.avatarFailed"));
    } finally {
      setUploadingAvatar(false);
    }
  }

  // Pre-loaded data for tabs
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  // Whether the API keys list failed to load. Kept apart from `error`, which
  // clears itself after 8 seconds: once the banner went, a failed list looked
  // exactly like an empty one with creation enabled, which reads as "my keys
  // were revoked" and invites a duplicate. This only clears on a load that
  // works.
  const [apiKeysLoadFailed, setApiKeysLoadFailed] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs | null>(null);
  const [billingInfo, setBillingInfo] = useState<BillingInfo | null>(null);
  const [dataReqInfo, setDataReqInfo] = useState<DataRequestInfo | null>(null);
  const [scansPrivateByDefault, setScansPrivateByDefault] = useState<
    boolean | null
  >(null);
  const [sharePubliclyListedByDefault, setSharePubliclyListedByDefault] =
    useState<boolean | null>(null);
  const [digestEmailEnabled, setDigestEmailEnabled] = useState<boolean | null>(
    null,
  );

  // app/api/v3/auth/oauth/[provider]/callback/route.ts's handleGithubConnect
  // (the "grant repo access" flow, kicked off from the Social tab's GitHub
  // card) redirects to /profile?tab=developer&dtab=github with either
  // github_connected=true or github_error=<reason> -- a fixed target this
  // page cannot change (that callback route belongs to a different part of
  // the OAuth system). Repo access now lives on the Social tab, not
  // Developer, so catch that specific landing here (mounted regardless of
  // which tab is active) and redirect the user to where the outcome is
  // actually visible instead of leaving them on Developer's now-unrelated
  // "github" dtab value.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (getQueryParam("dtab") !== "github") return;

    const connected = getQueryParam("github_connected") === "true";
    const errorCode = getQueryParam("github_error");
    if (!connected && !errorCode) return;

    if (connected) {
      // oxlint-disable-next-line react/set-state-in-effect -- reads the OAuth redirect's URL query params (an external system) to seed a one-time success message
      setSuccess(t("githubConnect.granted"));
    } else if (errorCode) {
      setError(
        t(GITHUB_CONNECT_ERRORS.get(errorCode) ?? "githubConnect.unknown"),
      );
    }

    // One replaceState covering both the tab switch and the param
    // cleanup -- setQueryParams emits a change event for "tab" too, which
    // the useQueryParam hook driving activeProfileTab already listens for,
    // so this doesn't need a separate setActiveProfileTabRaw call (that
    // would pushState a second history entry on top of this one).
    setQueryParams(
      {
        tab: "social",
        dtab: null,
        github_connected: null,
        github_error: null,
      },
      { replace: true },
    );
    // Consumes the redirect's query params. They are stripped above, so a later
    // run (the language changed, so `t` did) finds nothing and returns.
  }, [t]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => setPendingChanges({});
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const fetchData = useCallback(async () => {
    try {
      // Fetch all data in parallel for instant loading
      const [
        userRes,
        keysRes,
        notifsRes,
        billingRes,
        dataReqRes,
        privacyRes,
        sharePrivacyRes,
        postureDigestRes,
      ] = await Promise.all([
        fetch(API.AUTH.ME),
        fetch(API.KEYS),
        fetch(API.ACCOUNT_NOTIFICATIONS),
        fetch(API.BILLING),
        fetch(API.DATA_REQUEST),
        fetch(API.ACCOUNT_PRIVACY),
        fetch(API.ACCOUNT_SHARE_PRIVACY),
        fetch(API.ACCOUNT_POSTURE_DIGEST),
      ]);

      // Only an actual auth failure means "you are signed out". A 500 or a
      // gateway error on /auth/me used to bounce a perfectly valid session to
      // the login screen, which reads as the session having been dropped;
      // anything that is not 401/403 gets an error state instead.
      if (!userRes.ok) {
        if (userRes.status === 401 || userRes.status === 403) {
          setRedirectingToLogin(true);
          router.push("/login");
          return;
        }
        setLoadFailed(t("page.serverNoAccount"));
        return;
      }

      const userData = await userRes.json();
      setUser(userData);

      // Parse developer tab data.
      //
      // Each of these substitutes an empty collection when its request fails,
      // which renders identically to genuinely having none. On this page that
      // is actively misleading: a user whose keys request failed sees "no API
      // keys" and may reasonably conclude theirs were revoked, or create a
      // duplicate. Empty and failed have to look different, so track which
      // ones failed and say so.
      const failedSections: string[] = [];
      if (!keysRes.ok) failedSections.push(t("page.failedKeys"));
      // The two privacy defaults matter more than the rest: their fallbacks
      // render as "scans are public by default", so a failed request could
      // tell someone their scans are public when they are not, or the
      // reverse. A privacy control must never display a guess.
      if (!privacyRes.ok) failedSections.push(t("page.failedScanPrivacy"));
      if (!sharePrivacyRes.ok) failedSections.push(t("page.failedListing"));
      // The same rule for the three below, each of which used to fail
      // silently into something that reads as a settled answer: the twenty
      // notification switches fell back to every category ON (so someone who
      // had unsubscribed from product email was shown as subscribed), the
      // posture-digest opt-in fell back to OFF, and Billing fell back to a
      // skeleton that never resolves on the tab that charges people money.
      // The tabs now render those as unknown; this is what announces why.
      if (!notifsRes.ok) {
        failedSections.push(t("page.failedNotifications"));
      }
      if (!postureDigestRes.ok) failedSections.push(t("page.failedDigest"));
      if (!billingRes.ok) failedSections.push(t("page.failedBilling"));
      if (failedSections.length > 0) {
        setError(
          t("page.partialLoad", {
            sections: new Intl.ListFormat(locale, {
              type: "conjunction",
            }).format(failedSections),
          }),
        );
      }

      setApiKeysLoadFailed(!keysRes.ok);
      setApiKeys(
        keysRes.ok
          ? listFrom<ApiKey>(await keysRes.json(), API_KEYS_LIST.key)
          : [],
      );

      // Parse notifications data
      if (notifsRes.ok) {
        const notifsData = await notifsRes.json();
        setNotifPrefs(notifsData);
      }

      // Parse billing data
      if (billingRes.ok) {
        const billingData = await billingRes.json();
        setBillingInfo(billingData);
      }

      // Parse data request info
      if (dataReqRes.ok) {
        const dataReqData = await dataReqRes.json();
        setDataReqInfo(dataReqData);
      }

      // Parse the account-level scan privacy default
      if (privacyRes.ok) {
        const privacyData = await privacyRes.json();
        setScansPrivateByDefault(Boolean(privacyData.scansPrivateByDefault));
      }

      // Parse the account-level Public Scans directory listing default
      if (sharePrivacyRes.ok) {
        const sharePrivacyData = await sharePrivacyRes.json();
        setSharePubliclyListedByDefault(
          sharePrivacyData.sharePubliclyListedByDefault ?? true,
        );
      }

      // Parse the account-level posture-digest opt-in
      if (postureDigestRes.ok) {
        const postureDigestData = await postureDigestRes.json();
        setDigestEmailEnabled(Boolean(postureDigestData.digestEmailEnabled));
      }
    } catch {
      setLoadFailed(t("page.unreachable"));
    } finally {
      setLoading(false);
    }
  }, [router, setError, setApiKeys, setLoadFailed, setLoading, t, locale]);

  // Mount only. fetchData changes identity with the language (it reads `t`), and
  // a language switch refreshes the route, which must not reload the account
  // underneath a tab with unsaved changes.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the request resolves, not synchronously in this effect
    fetchData();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Retry for the failed API keys list, without reloading the rest of the
  // page (which would reset every other tab's unsaved state).
  async function retryApiKeys() {
    const { url, key } = API_KEYS_LIST;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setApiKeys(listFrom<ApiKey>(await res.json(), key));
      setApiKeysLoadFailed(false);
    } catch {
      setError(t("page.keysRetryFailed"));
    }
  }

  // Clear messages after 5 seconds
  useEffect(() => {
    if (success) {
      const timer = setTimeout(() => setSuccess(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [success]);

  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => setError(null), 8000);
      return () => clearTimeout(timer);
    }
  }, [error]);

  // Sticky keeps the banner on screen once it has been scrolled past, but a
  // failure raised while the user is far below it still needs the page to
  // come back to it. "nearest" is deliberate: if it is already visible this
  // is a no-op.
  const statusBannerRef = React.useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!error) return;
    statusBannerRef.current?.scrollIntoView({
      block: "nearest",
      behavior: scrollBehavior(),
    });
  }, [error]);

  // The save bar's Save. Each setting goes in its own request, in this order,
  // and the first one refused stops the rest. A failure is returned rather
  // than put in the page banner: the bar stays up with the message under it
  // and keeps everything that was changed, so saying it twice would only
  // repeat itself.
  async function saveAllPendingChanges(): Promise<{
    ok: boolean;
    error?: string;
  }> {
    setError(null);

    try {
      // Save notification preferences if changed
      if (pendingChanges.notifications) {
        const res = await fetch(API.ACCOUNT_NOTIFICATIONS, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pendingChanges.notifications),
        });
        if (!res.ok) {
          return { ok: false, error: t("page.saveNotifications") };
        }
        // The tab seeds its switches from notifPrefs every time it mounts, so
        // without this a saved switch flipped back after leaving the tab and
        // returning. The saved keys include the email_posture_digest mirror
        // the Posture Digest switch writes alongside digestEmailEnabled.
        const saved = pendingChanges.notifications;
        setNotifPrefs((prev) => (prev ? { ...prev, ...saved } : prev));
      }

      // Save the account-level scan privacy default if changed
      if (pendingChanges.scansPrivateByDefault !== undefined) {
        const res = await fetch(API.ACCOUNT_PRIVACY, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scansPrivateByDefault: pendingChanges.scansPrivateByDefault,
          }),
        });
        if (!res.ok) {
          return { ok: false, error: t("page.savePrivacy") };
        }
        const data = await res.json();
        setScansPrivateByDefault(Boolean(data.scansPrivateByDefault));
      }

      // Save the account-level Public Scans directory listing default, if changed
      if (pendingChanges.sharePubliclyListedByDefault !== undefined) {
        const res = await fetch(API.ACCOUNT_SHARE_PRIVACY, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sharePubliclyListedByDefault:
              pendingChanges.sharePubliclyListedByDefault,
          }),
        });
        if (!res.ok) {
          return { ok: false, error: t("page.saveListing") };
        }
        const data = await res.json();
        setSharePubliclyListedByDefault(
          Boolean(data.sharePubliclyListedByDefault),
        );
      }

      // Save the account-level posture-digest opt-in, if changed
      if (pendingChanges.digestEmailEnabled !== undefined) {
        const res = await fetch(API.ACCOUNT_POSTURE_DIGEST, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            digestEmailEnabled: pendingChanges.digestEmailEnabled,
          }),
        });
        if (!res.ok) {
          return { ok: false, error: t("page.saveDigest") };
        }
        const data = await res.json();
        setDigestEmailEnabled(Boolean(data.digestEmailEnabled));
      }

      // Every branch above updates only this page's own local state
      // (setScansPrivateByDefault, ...) -- none of them touch the
      // app-wide useAuth() SWR cache for /api/v3/auth/me, which is what
      // app/dashboard/page.tsx (and the nav, and everything else reading
      // useAuth().me) actually reads from. That cache dedupes for
      // AUTH_CACHE_DEDUPE_MS (components/providers/auth-provider.tsx) and
      // never revalidates on focus, so without this, a just-saved change
      // (e.g. "scans are private by default", which seeds the dashboard
      // scan form's "Keep this scan private" toggle) stayed invisible to
      // every other page for that whole window after saving, reading as
      // "the toggle doesn't even seem to be on."
      refreshAuthCache();

      setPendingChanges({});
      setSaveKey((prev) => prev + 1); // Trigger child components to update their original values
      setSuccess(t("page.saved"));
      return { ok: true };
    } catch {
      return { ok: false, error: t("page.saveSome") };
    }
  }

  const pendingCount = countPendingChanges(pendingChanges);

  // Discard asks first: it throws away every switch flipped on the section,
  // and the bar is the only place they were held.
  function requestDiscard() {
    confirm({
      title: t("page.discardTitle", { count: pendingCount }),
      description: t("page.discardDescription"),
      confirmLabel: t("page.discardConfirm"),
      cancelLabel: t("page.keepEditing"),
      danger: true,
      onConfirm: () => {
        setPendingChanges({});
        setDiscardKey((prev) => prev + 1); // Trigger child components to reset
      },
    });
  }

  // ---- Helpers ----

  // A 401/403 is already on its way to /login, so it keeps the panel greyed
  // rather than flashing the "could not be loaded" screen at someone who is
  // simply signed out. An old link on its way to the page its section moved
  // to keeps it greyed as well.
  const showSkeleton = loading || redirectingToLogin || movedTo !== null;

  // Loading finished but the account never arrived: a 5xx or a network fault
  // on /auth/me. Every tab below reads `user`, so rendering them against null
  // would show a settings page full of blanks. Say what happened instead, and
  // give the one action that can fix it. This one branch does replace the
  // page: with no account there is no section nav worth keeping mounted.
  if (!user && !showSkeleton) {
    return (
      <AppPageShell
        maxWidth="max-w-5xl"
        padding="py-8 sm:py-10"
        className="lg:px-8 flex flex-col items-center justify-center gap-4 text-center"
      >
        <AlertTriangle
          className="h-6 w-6 text-destructive"
          aria-hidden="true"
        />
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
          {t("page.loadFailedTitle")}
        </h1>
        <p className="max-w-md text-sm text-muted-foreground">
          {loadFailed || t("page.loadFailedFallback")}
        </p>
        <Button
          variant="outline"
          className="bg-transparent"
          onClick={() => {
            setLoading(true);
            setLoadFailed(null);
            fetchData();
          }}
        >
          {t("page.tryAgain")}
        </Button>
      </AppPageShell>
    );
  }

  // One list of sections drives the phone picker, its sheet and the desktop
  // sub-nav (components/profile/profile-sections.ts). A group whose every
  // section is turned off goes with them, so the nav never shows a heading
  // with nothing under it.
  const pickerGroups = PROFILE_SECTION_GROUPS.map((group) => ({
    label: t(`groups.${group.key}`),
    items: (group.key === "account"
      ? [...group.sections, PROFILE_REFERRALS_SECTION]
      : group.sections
    )
      .filter((section) => tabEnabled(section.id))
      .map((section) => ({
        id: section.id,
        label: t(`sections.${section.id}.label`),
        description: t(`sections.${section.id}.description`),
        icon: section.icon,
        onSelect: () => handleProfileTabChange(section.id),
      })),
  })).filter((group) => group.items.length > 0);

  const prefetchUnder = (e: React.SyntheticEvent) => {
    const id = sectionUnder(e.target, (tab) => t(`sections.${tab}.label`));
    if (id) prefetchTab(id);
  };

  return (
    <AppPageShell
      maxWidth="max-w-5xl"
      padding="py-8 sm:py-10"
      className="lg:px-8 flex flex-col gap-6"
    >
      {/* Tier B: a panel reached from inside the app. */}
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
          {t("page.title")}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t("page.subtitle")}
        </p>
      </div>

      {/* Status banner. Every tab writes its success/error here, and the
            tabs are long, so a failure near the bottom of one used to set a
            message hundreds of pixels above the viewport and the click read
            as having done nothing. Sticky below the fixed header (which
            itself shifts down by --vr-banner-h and --vr-imp-banner-h when a
            site notice or the impersonation banner is up), plus a
            scroll-into-view on the first render of an error, so the message
            is always where the user is looking. */}
      {(error || success) && (
        <div
          ref={statusBannerRef}
          className="sticky top-[calc(4.5rem+var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] z-30 backdrop-blur-sm transition-[top] duration-300"
        >
          <InlineAlert
            tone={error ? "error" : "success"}
            onDismiss={() => {
              setError(null);
              setSuccess(null);
            }}
          >
            {error || success}
          </InlineAlert>
        </div>
      )}

      {/* One section picker on a phone, a left sub-nav from 640px (ledger
            6k13): never two rows of tabs. The section column is static, so
            only the content column waits for the account. */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[188px_minmax(0,1fr)] sm:gap-10">
        {/* One anchor covering both renderings. The tour resolves an anchor
              to the first copy with a real box, and only one of the phone
              picker and the desktop nav is ever laid out. */}
        <div
          {...tourAnchor("profileTabs")}
          data-qa="profile-sections"
          data-skeleton-section="sections"
          className="min-w-0"
          onMouseOver={prefetchUnder}
          onFocus={prefetchUnder}
        >
          <SectionPicker
            groups={pickerGroups}
            current={activeProfileTabSafe}
            title={t("page.title")}
          />
        </div>

        {/* Main Content Area. `!user` here is unreachable once showSkeleton
              is false (the branch above returns), and is written out so the
              tabs below narrow to a non-null account. */}
        <div {...tourAnchor("profilePanel")} className="min-w-0 max-w-[740px]">
          {showSkeleton || !user ? (
            <ProfileDataSkeleton />
          ) : (
            <>
              {onTab("general") && (
                <ProfileGeneralTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                  discardKey={discardKey}
                  // The name and email are saved by the tab's own dialog, not
                  // the save bar, so it patches this page's `user` directly.
                  onUserPatch={patchUser}
                  onAvatarCrop={handleCroppedAvatar}
                  onSetCropDialog={(open, src) => {
                    setCropDialogOpen(open);
                    setCropImageSrc(src);
                  }}
                />
              )}

              {onTab("social") && (
                <ProfileSocialTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  // Lets a disconnect update this page's `user` in place
                  // instead of reloading the document, which used to throw
                  // away the success banner it had just set.
                  onUserPatch={patchUser}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                />
              )}

              {onTab("billing") && (
                <ProfileBillingTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                  preloadedBillingInfo={billingInfo}
                />
              )}

              {onTab("referrals") && (
                <ProfileReferralsTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                  referral={referral.status}
                  reloadReferral={referral.reload}
                />
              )}

              {onTab("security") && (
                <ProfileSecurityTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                  onUserPatch={patchUser}
                  onUnsavedBackupCodesChange={handleUnsavedBackupCodesChange}
                />
              )}

              {onTab("developer") && (
                <ProfileDeveloperTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                  preloadedApiKeys={apiKeys}
                  setApiKeys={setApiKeys}
                  // The section shows an error with Retry where its list would
                  // be and holds back creation.
                  apiKeysLoadFailed={apiKeysLoadFailed}
                  onRetryApiKeys={() => void retryApiKeys()}
                />
              )}

              {onTab("notifications") && (
                <ProfileNotificationsTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                  discardKey={discardKey}
                  saveKey={saveKey}
                  preloadedNotifPrefs={notifPrefs}
                  preloadedDigestEmailEnabled={digestEmailEnabled}
                />
              )}

              {onTab("privacy") && (
                <ProfilePrivacyTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                  discardKey={discardKey}
                  saveKey={saveKey}
                  preloadedScansPrivateByDefault={scansPrivateByDefault}
                  preloadedSharePubliclyListedByDefault={
                    sharePubliclyListedByDefault
                  }
                />
              )}

              {onTab("data") && (
                <ProfileDataTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                  preloadedDataReqInfo={dataReqInfo}
                />
              )}

              {onTab("ai") && (
                <ProfileAiSettingsTab
                  user={user}
                  loading={loading}
                  error={error}
                  success={success}
                  setError={setError}
                  setSuccess={setSuccess}
                  onTabChange={handleProfileTabChange}
                  pendingChanges={pendingChanges}
                  setPendingChanges={setPendingChanges}
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* The floating save bar (ledger 6k12). Its own spacer is turned off
          because it does not know about the cookie notice: the bar rides up
          by --vr-cookie-h while that notice is showing, so the room kept
          under the last row has to grow by the same amount or the bar sits
          on top of it. */}
      {pendingCount > 0 && (
        <div
          aria-hidden
          className="h-[calc(6rem+var(--vr-cookie-h,0px))] max-sm:h-[calc(170px+var(--vr-cookie-h,0px))]"
        />
      )}
      <FloatingSaveBar
        count={pendingCount}
        spacer={false}
        onDiscard={requestDiscard}
        onSave={saveAllPendingChanges}
      />

      {/* Switching tabs unmounts the Security tab and takes the one-time
          backup codes with it. The same dialog every other "this cannot be
          undone" in the app uses. */}
      <ConfirmDialog
        open={pendingTabSwitch !== null}
        title={t("page.leaveTitle")}
        description={t("page.leaveDescription")}
        confirmLabel={t("page.leaveConfirm")}
        cancelLabel={t("page.stayHere")}
        danger
        onConfirm={() => {
          const tab = pendingTabSwitch;
          setPendingTabSwitch(null);
          setHasUnsavedBackupCodes(false);
          if (tab) handleProfileTabChange(tab);
        }}
        onCancel={() => setPendingTabSwitch(null)}
      />
      {confirmDialog}

      <ImageCropDialog
        open={cropDialogOpen}
        imageSrc={cropImageSrc}
        onClose={() => {
          setCropDialogOpen(false);
          setCropImageSrc(null);
        }}
        onCrop={handleCroppedAvatar}
        saving={uploadingAvatar}
      />
    </AppPageShell>
  );
}
