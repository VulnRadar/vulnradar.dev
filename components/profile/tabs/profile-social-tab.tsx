"use client";

import { useState, useEffect } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { AvatarPicture } from "@/components/shared/avatar-picture";
import { FaGithub } from "react-icons/fa";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useConfirm } from "@/components/shared/use-confirm";
import {
  Check,
  RefreshCw,
  Unlink,
  Users,
  FolderGit2,
  ArrowRight,
} from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { useFormatters } from "@/lib/i18n/hooks";
import { API, APP_NAME, ROUTES } from "@/lib/config/client-constants";
import { useOAuthProviders } from "@/lib/hooks/use-oauth-providers";
import { refreshAuthCache } from "@/components/providers/auth-provider";
import { getQueryParam, setQueryParams } from "@/lib/ui/url-state";
import { markGithubLinkStarted } from "@/components/modals/github-link-marker";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { EmailStepUp, stepUpCanSave } from "@/components/shared/email-step-up";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import {
  ProviderReauthDialog,
  providerStartError,
  requestProviderStart,
} from "./provider-reauth-dialog";
import { socialErrorKey } from "./social-error-copy";
import {
  CommunityCard,
  DiscordIcon,
  DiscordRoleRow,
} from "@/components/profile/community-card";
import { useAccountShape } from "@/components/profile/account-shape";
import { SkeletonBlock, SkeletonText } from "@/components/shared/skeleton";
import type { ProfileTabProps } from "../types";

/**
 * Linking a provider adds a permanent way into the account. An account with a
 * password confirms it in ProviderReauthDialog; one without used to go
 * straight to the provider on its session alone, so a stolen session could
 * attach the attacker's own GitHub or Discord and keep access after the owner
 * signed out everywhere. It now passes the mailed step-up first.
 */
export function ProviderStepUpDialog({
  label,
  startUrl,
  onStarted,
  onClose,
}: {
  label: string;
  startUrl: string;
  onStarted?: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("profile.reauth");
  const { emailConfigured } = useClientConfig();
  const [stepUpDone, setStepUpDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = stepUpCanSave(emailConfigured, stepUpDone);

  const handleContinue = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    const result = await requestProviderStart(startUrl, false, "");
    if ("error" in result) {
      setError(providerStartError(result, t));
      setBusy(false);
      return;
    }
    onStarted?.();
    // A full document navigation on purpose, and busy stays on until it
    // happens: this is the provider's consent page, not an app route.
    window.location.href = result.url;
  };

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen && !busy) onClose();
      }}
    >
      <DialogContent variant="shell" size="sm">
        <DialogHeader>
          <DialogTitle>{t("title", { label })}</DialogTitle>
          <DialogDescription>
            {t("descriptionStepUp", { label })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-4">
            <EmailStepUp
              idPrefix="provider-step-up"
              emailConfigured={emailConfigured}
              onReady={() => setStepUpDone(true)}
            />
            {error && <InlineAlert tone="error">{error}</InlineAlert>}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={busy}
          >
            {t("cancel")}
          </Button>
          <Button
            type="button"
            onClick={() => void handleContinue()}
            disabled={busy || !ready}
          >
            {t("continue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The password check for an account with one, the mailed step-up otherwise. */
function ProviderConfirmDialog({
  hasPassword,
  ...props
}: {
  label: string;
  startUrl: string;
  hasPassword: boolean;
  onStarted?: () => void;
  onClose: () => void;
}) {
  return hasPassword ? (
    <ProviderReauthDialog {...props} hasPassword />
  ) : (
    <ProviderStepUpDialog {...props} />
  );
}

/**
 * A stored avatar URL, but only if it really is one of Discord's CDN hosts.
 * The value is written by our own OAuth callback, so this is a guard against
 * a future writer rather than a live threat, and it costs one URL parse.
 */
function discordCdnUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (url.hostname !== "cdn.discordapp.com") return null;
    return url.toString();
  } catch {
    return null;
  }
}

type DiscordConnection = {
  guildJoined: boolean;
  /** False on a deployment with no bot, where "Join server" could do nothing. */
  canJoin: boolean;
  connectedAt: string | null;
  /** Discord refused the stored refresh token, so the link is dead until the
   *  user reconnects. Distinct from "not in server", which is a state that
   *  can still fix itself on the next check. */
  reauthRequired: boolean;
};

/** Badges shown as roles in the Discord server. Null where the deployment has
 *  no bot, or no role named after a badge. */
type RoleSync = { on: boolean; badges: string[] } | null;

/** Shared identity for the Connections list's account-linking rows below --
 *  everything comes straight off the /api/v3/auth/me payload (no extra
 *  fetch needed, unlike Discord's discord_connections join). */
type OAuthIdentity = {
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
  // GitHub's @handle (login), linkable to github.com/<login>. Only GitHub
  // populates this.
  login?: string | null;
};

/**
 * The GitHub connection card: same connect/disconnect/reconnect shape as the
 * Discord card above, but one row on `users`, no tokens and no per-provider
 * quirks like Discord's guild-join.
 */
function OAuthIdentityCard({
  provider,
  label,
  icon,
  buttonIcon,
  connectButtonClassName,
  description,
  identity,
  hasPassword,
  setError,
  setSuccess,
  onDisconnected,
  extra,
}: {
  provider: "github";
  label: string;
  /** Rendered in the card header's plate, a neutral bg-muted surface in both
   *  themes (see the h-9 w-9 div below). Use text-foreground for a
   *  single-colour mark so it follows the theme. */
  icon: React.ReactNode;
  /** Rendered inside the "Continue with X" button, whose background is
   *  connectButtonClassName's own brand color, not white. Defaults to
   *  `icon`; GitHub passes a distinct white-on-dark version here since its
   *  header badge and its button use opposite background colors. */
  buttonIcon?: React.ReactNode;
  connectButtonClassName: string;
  description: string;
  identity: OAuthIdentity | null;
  /** Whether the re-authentication dialog asks for a password. */
  hasPassword: boolean;
  setError: (error: string | null) => void;
  setSuccess: (success: string | null) => void;
  /** Clears this provider off the page's `user` once the DELETE succeeds,
   *  so the card can drop back to its connect state without a page reload. */
  onDisconnected: () => void;
  /** Extra content rendered below the identity block, independent of
   *  whether `identity` is connected -- GitHub uses this for the repo-access
   *  grant/revoke row (see GithubRepoAccessSection), which is a separate
   *  concern from signing in with this identity. */
  extra?: React.ReactNode;
}) {
  const t = useTranslations("profile.social");
  const [showReauth, setShowReauth] = useState(false);
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);

  const connected = Boolean(identity);
  const displayName = identity?.name || identity?.email || t("connected");

  const startLink = () => setShowReauth(true);

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setDisconnectError(null);
    try {
      const res = await fetch(API.ACCOUNT_OAUTH_DISCONNECT(provider), {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        // This used to setSuccess() and then immediately reload the
        // document, which destroyed the banner it had just written: the
        // user got a full page refresh and no confirmation that the
        // disconnect had worked at all. Patch the page's own user state
        // instead and refresh the cached /auth/me the header reads, which
        // is everything the reload was actually there for.
        setSuccess(t("accountDisconnected", { label }));
        onDisconnected();
        refreshAuthCache();
        setShowDisconnectConfirm(false);
      } else {
        setDisconnectError(data.error || t("disconnectFailed", { label }));
      }
    } catch {
      setDisconnectError(t("networkError"));
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <section>
      <Card className="overflow-hidden border-border/50 bg-card/50">
        {/* The house card header. These cards used to open with a full-bleed
            vendor gradient and white type, which made "you can sign in with
            GitHub" the loudest thing on a page whose real content (2FA, API
            keys, billing) is quieter, and made the Social tab read as a
            different design system dropped into a slot. The vendor colour
            still appears, once per card, on the connect button, which is the
            one element that should read as the vendor's. */}
        <div className="border-b border-border/60 px-5 py-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {/* Neutral surface, not bg-white. A hard white plate on the
                  near-black card read as a broken image in dark mode, and it
                  also contradicted the icon it holds: GitHub's mark is
                  text-foreground, which is near-white in dark mode and so was
                  invisible on white. bg-muted works in both themes and lets
                  every provider mark use the foreground token. */}
              <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center ring-1 ring-border shrink-0">
                {icon}
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  {label}
                </h2>
                {/* Only the connected branch truncates. The other branch is a
                    sentence we wrote, and clipping that is pure loss. */}
                <p
                  className={cn(
                    "text-xs text-muted-foreground",
                    connected && "truncate",
                  )}
                >
                  {connected ? displayName : t("signInNoPassword")}
                </p>
              </div>
            </div>
            {connected && (
              <Badge className="bg-[hsl(var(--success))]/15 text-[hsl(var(--success))] border-[hsl(var(--success))]/30 shrink-0">
                <Check className="h-3 w-3 mr-1" /> {t("connected")}
              </Badge>
            )}
          </div>
        </div>

        <CardContent className="p-6 space-y-4">
          {identity ? (
            <>
              <div className="rounded-lg border border-border/60 bg-muted/30 p-4 flex items-center gap-4">
                <AvatarPicture
                  src={identity.avatarUrl}
                  alt={t("avatarAlt", { label })}
                  width={52}
                  height={52}
                  unoptimized
                  className="h-13 w-13 rounded-full ring-2 ring-primary/30 shrink-0"
                  fallback={
                    <div className="h-13 w-13 rounded-full bg-primary/20 flex items-center justify-center text-primary text-lg font-semibold ring-2 ring-primary/30 shrink-0">
                      {displayName[0]?.toUpperCase() || "?"}
                    </div>
                  }
                />
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-foreground truncate">
                    {identity.name || t("unknown")}
                  </p>
                  {identity.login && (
                    <a
                      href={`https://github.com/${identity.login}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-xs text-primary hover:underline truncate mt-0.5"
                    >
                      @{identity.login}
                    </a>
                  )}
                  {identity.email && (
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {identity.email}
                    </p>
                  )}
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => {
                    setDisconnectError(null);
                    setShowDisconnectConfirm(true);
                  }}
                  aria-label={t("disconnectAria", { label })}
                  className="text-muted-foreground hover:text-destructive shrink-0"
                >
                  <Unlink className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>

              <Button variant="outline" className="w-full" onClick={startLink}>
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("reconnect")}
              </Button>
            </>
          ) : (
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  {t("linkTitle", { label })}
                </h3>
                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
                  {description}
                </p>
              </div>
              <Button className={connectButtonClassName} onClick={startLink}>
                {buttonIcon ?? icon}
                <span className="ml-2">{t("continueWith", { label })}</span>
              </Button>
            </div>
          )}

          {extra}
        </CardContent>
      </Card>

      {showReauth && (
        <ProviderConfirmDialog
          label={label}
          startUrl={`${API.AUTH.OAUTH_START(provider)}?action=link`}
          hasPassword={hasPassword}
          onStarted={provider === "github" ? markGithubLinkStarted : undefined}
          onClose={() => setShowReauth(false)}
        />
      )}

      <ConfirmDialog
        open={showDisconnectConfirm}
        danger
        busy={disconnecting}
        error={disconnectError}
        title={t("disconnectTitle", { label })}
        description={t("disconnectDescription", { name: displayName })}
        confirmLabel={t("disconnect")}
        onConfirm={handleDisconnect}
        onCancel={() => setShowDisconnectConfirm(false)}
      />
    </section>
  );
}

type GithubRepoAccessStatus = {
  connected: boolean;
  githubUsername?: string;
  selectedRepos?: string[];
};

/**
 * The "grant repo access" row inside the GitHub OAuthIdentityCard. Separate
 * from the sign-in identity above it: granting repo access
 * (GET /api/v3/account/github/connect) needs only a session, not a linked
 * GitHub sign-in identity, and revoking it (DELETE /api/v3/account/github)
 * never touches users.github_id. This used to be its own "Connect GitHub"
 * button in the Developer tab -- now the Social tab's GitHub card is the
 * one place this happens, and app/repos (Repos nav link) just checks this
 * same status and links back here when it's not granted yet.
 */
function GithubRepoAccessSection({
  setError,
  setSuccess,
}: {
  setError: (error: string | null) => void;
  setSuccess: (success: string | null) => void;
}) {
  const t = useTranslations("profile.social");
  const [status, setStatus] = useState<GithubRepoAccessStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [granting, setGranting] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  // Both failure paths used to land on connected:false, which renders the
  // "Grant repo access" pitch: the catch set it explicitly, and a 5xx whose
  // body is a JSON error object parsed cleanly into a status with no
  // `connected` key, so it never reached the catch at all. Someone who had
  // already granted the scope was told to grant it again. Status stays null
  // on a failure now, and null renders as "we could not check".
  useEffect(() => {
    fetch(API.ACCOUNT_GITHUB)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: GithubRepoAccessStatus | null) =>
        setStatus(d && typeof d.connected === "boolean" ? d : null),
      )
      .catch(() => setStatus(null))
      .finally(() => setLoading(false));
  }, []);

  const handleRevoke = async () => {
    setRevoking(true);
    setRevokeError(null);
    try {
      const res = await fetch(API.ACCOUNT_GITHUB, { method: "DELETE" });
      if (res.ok) {
        setSuccess(t("repoRevoked"));
        setStatus({ connected: false });
        setShowRevokeConfirm(false);
      } else {
        const data = await res.json().catch(() => ({}) as { error?: string });
        setRevokeError(data.error || t("repoRevokeFailed"));
      }
    } catch {
      setRevokeError(t("networkError"));
    } finally {
      setRevoking(false);
    }
  };

  if (loading) return null;

  // The check itself failed, so whether the scope was granted is unknown.
  // The alternative here is the "not granted" pitch with its Grant button,
  // which for an already-granted account is a pointless round trip through
  // GitHub's consent screen.
  if (!status) {
    return (
      <div className="pt-4 mt-1 border-t border-border/50">
        <div className="flex items-center gap-2 mb-2">
          <FolderGit2
            className="h-4 w-4 text-muted-foreground shrink-0"
            aria-hidden="true"
          />
          <h3 className="text-sm font-semibold text-foreground">
            {t("repoScanning")}
          </h3>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          {t("repoCheckFailed")}
        </p>
      </div>
    );
  }

  const connected = Boolean(status.connected);
  const repoCount = status.selectedRepos?.length ?? 0;

  return (
    <div className="pt-4 mt-1 border-t border-border/50">
      <div className="flex items-center gap-2 mb-2">
        <FolderGit2
          className="h-4 w-4 text-muted-foreground shrink-0"
          aria-hidden="true"
        />
        <h3 className="text-sm font-semibold text-foreground">
          {t("repoScanning")}
        </h3>
        {!connected && (
          <InfoHint label={t("repoHintLabel")} size="lg">
            {t("repoHint")}
          </InfoHint>
        )}
        {connected && (
          <Badge
            variant="secondary"
            className="gap-1 bg-[hsl(var(--success))]/15 text-[hsl(var(--success))] border-[hsl(var(--success))]/30"
          >
            <Check className="h-3 w-3" aria-hidden="true" /> {t("granted")}
          </Badge>
        )}
      </div>

      {connected ? (
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <p className="text-xs text-muted-foreground">
            {repoCount > 0
              ? t("repoConnectedWithRepos", {
                  username: status?.githubUsername ?? "",
                  count: repoCount,
                })
              : t("repoConnectedNoRepos", {
                  username: status?.githubUsername ?? "",
                })}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="sm" variant="outline" className="gap-1.5" asChild>
              <Link href={ROUTES.REPOS}>
                {t("manageRepos")}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => {
                setRevokeError(null);
                setShowRevokeConfirm(true);
              }}
              aria-label={t("revokeAria")}
              className="text-muted-foreground hover:text-destructive shrink-0"
            >
              <Unlink className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className="text-xs text-muted-foreground leading-relaxed">
            {t("repoNotGranted")}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="gap-2"
            onClick={() => {
              setGranting(true);
              window.location.href = API.ACCOUNT_GITHUB_CONNECT;
            }}
            disabled={granting}
          >
            <FaGithub className="h-4 w-4" aria-hidden="true" />
            {granting ? t("redirecting") : t("grantRepo")}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={showRevokeConfirm}
        danger
        busy={revoking}
        error={revokeError}
        title={t("revokeTitle")}
        description={t.rich("revokeDescription", {
          repos: (chunks) => (
            <Link href={ROUTES.REPOS} className="underline">
              {chunks}
            </Link>
          ),
        })}
        confirmLabel={t("revokeConfirm")}
        onConfirm={handleRevoke}
        onCancel={() => setShowRevokeConfirm(false)}
      />
    </div>
  );
}

export function ProfileSocialTab({
  user,
  loading: _loading,
  error: _error,
  success: _success,
  setError,
  setSuccess,
  onUserPatch,
}: ProfileTabProps) {
  const t = useTranslations("profile.social");
  const tRoot = useTranslations();
  const fmt = useFormatters();
  const locale = useLocale();
  const accountShape = useAccountShape();
  const providers = useOAuthProviders();
  const hasPassword = user?.hasPassword !== false;

  const [showDiscordReauth, setShowDiscordReauth] = useState(false);
  const [joiningServer, setJoiningServer] = useState(false);
  const [discordData, setDiscordData] = useState<DiscordConnection | null>(
    null,
  );
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [discordAsked, setDiscordAsked] = useState(false);
  const [roleSync, setRoleSync] = useState<RoleSync>(null);
  const [savingRoleSync, setSavingRoleSync] = useState(false);
  const { confirm, confirmDialog } = useConfirm();

  // Load extended Discord connection details when account is linked
  useEffect(() => {
    if (!user?.discordId) return;
    fetch(API.ACCOUNT_DISCORD)
      .then((r) => r.json())
      .then((d) => {
        setRoleSync(d.roleSync ?? null);
        if (d.connected) {
          // Discord had a newer name or picture than this page loaded with.
          if (d.profileChanged) refreshAuthCache();
          setDiscordData({
            guildJoined: !!d.guildJoined,
            canJoin: !!d.canJoin,
            connectedAt: d.connectedAt ?? null,
            reauthRequired: !!d.reauthRequired,
          });
        }
      })
      .catch(() => {})
      .finally(() => setDiscordAsked(true));
  }, [user?.discordId]);

  // A failed link lands back here as a full page redirect
  // (app/api/auth/oauth/[provider]/callback/route.ts's handleOAuthLink)
  // with an `error` code in the URL.
  // Surface it as the same toast every other profile action uses (see the
  // "Toast messages" block in app/profile/page.tsx), then strip the params
  // so a refresh doesn't re-show it. Reads window.location directly via
  // lib/ui/url-state.ts rather than next/navigation's useSearchParams,
  // matching the rest of this page (see useQueryParam in
  // app/profile/page.tsx) and sidestepping its Suspense-boundary
  // requirement, since this component isn't wrapped in one.
  //
  // GitHub's success is deliberately NOT handled here: GithubProfileModal
  // (mounted globally in app/layout.tsx, matching DiscordProfileModal) now
  // owns github_connected/github_username/github_avatar entirely, showing
  // its own richer sync modal instead of a plain toast. Both this effect's
  // history.replaceState call and GithubProfileModal's next/navigation
  // router were racing to react to the same params on the same mount --
  // the modal would flash open and then immediately get torn down by a
  // refresh. Only one owner per param set, same as Discord already had.
  useEffect(() => {
    const error = getQueryParam("error");
    if (!error) return;

    setError(tRoot(socialErrorKey(error), { app: APP_NAME }));
    setQueryParams({ error: null }, { replace: true });
    // Runs once on mount to consume the redirect's query params -- setError/
    // setSuccess are stable setters from the parent's useState.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Null when it is saved, otherwise the reason it is not. */
  const saveRoleSync = async (on: boolean): Promise<string | null> => {
    setSavingRoleSync(true);
    try {
      const res = await fetch(API.ACCOUNT_DISCORD, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roleSync: on }),
      });
      const data = await res.json().catch(() => ({}) as { error?: string });
      if (!res.ok) return data.error || t("roleSyncFailed");
      setRoleSync((current) => current && { ...current, on });
      if (data.leftServer) {
        setDiscordData(
          (current) => current && { ...current, guildJoined: false },
        );
      }
      return null;
    } catch {
      return t("networkError");
    } finally {
      setSavingRoleSync(false);
    }
  };

  const joinWithRoles = async () => {
    const res = await fetch(API.ACCOUNT_DISCORD, { method: "POST" });
    const data = await res.json().catch(() => ({}) as { error?: string });
    if (!res.ok || !data.guildJoined) {
      if (data.reauthRequired) {
        setDiscordData(
          (current) => current && { ...current, reauthRequired: true },
        );
      }
      throw new Error(
        data.reauthRequired
          ? t("discordReauth")
          : data.error || t("joinFailed"),
      );
    }
    setDiscordData((current) => current && { ...current, guildJoined: true });
    const failed = await saveRoleSync(true);
    if (failed) throw new Error(failed);
  };

  const handleRoleSync = async (on: boolean) => {
    // Roles only exist inside the server, and nobody is added to it unasked.
    if (on && !discordData?.guildJoined) {
      confirm({
        title: t("roleSyncJoinTitle"),
        description: t("roleSyncJoinDescription"),
        confirmLabel: t("roleSyncJoinConfirm"),
        onConfirm: joinWithRoles,
      });
      return;
    }
    const failed = await saveRoleSync(on);
    if (failed) setError(failed);
  };

  const handleJoinServer = async () => {
    setJoiningServer(true);
    try {
      const res = await fetch(API.ACCOUNT_DISCORD, { method: "POST" });
      const data = await res.json().catch(() => ({}) as { error?: string });
      if (res.ok) {
        setDiscordData((current) =>
          current
            ? {
                ...current,
                guildJoined: !!data.guildJoined,
                reauthRequired: !!data.reauthRequired,
              }
            : current,
        );
        if (data.guildJoined) setSuccess(t("joinedServer"));
      } else {
        setError(data.error || t("joinFailed"));
      }
    } catch {
      setError(t("networkError"));
    } finally {
      setJoiningServer(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setDisconnectError(null);
    try {
      const res = await fetch(API.ACCOUNT_DISCORD, { method: "DELETE" });
      const data = await res.json().catch(() => ({}) as { error?: string });
      if (res.ok) {
        // Same as the GitHub card below: the old reload wiped the
        // success banner it had just set.
        setSuccess(t("discordDisconnected"));
        setDiscordData(null);
        onUserPatch?.({ discordId: null });
        refreshAuthCache();
        setShowDisconnectConfirm(false);
      } else {
        // The server says why (still in the Discord server, a stale link, a
        // password-less account that would be locked out); this threw that
        // away for a fixed "Try again" that answers none of them.
        setDisconnectError(data.error || t("discordDisconnectFailed"));
      }
    } catch {
      setDisconnectError(t("networkError"));
    } finally {
      setDisconnecting(false);
    }
  };

  const connectedAt = discordData?.connectedAt
    ? fmt.date(discordData.connectedAt)
    : null;

  // Two Discord flows, two places the avatar can live: the connection row
  // stores a CDN hash, the users row (Discord sign-in) stores a whole URL.
  // The hash wins because it is the fresher of the two, and the stored URL
  // is checked to be a Discord CDN URL before it is used as an image src.
  const discordAvatarSrc = user?.discordAvatar
    ? `https://cdn.discordapp.com/avatars/${user.discordId}/${user.discordAvatar}.png?size=128`
    : discordCdnUrl(user?.discordAvatarUrl);

  const githubIdentity: OAuthIdentity | null = user?.githubId
    ? {
        name: user.githubName ?? null,
        email: user.githubEmail ?? null,
        avatarUrl: user.githubAvatarUrl ?? null,
        login: user.githubLogin ?? null,
      }
    : null;

  return (
    <div className="flex flex-col gap-8">
      {/* Discord Integration */}
      <section data-skeleton-section="discord">
        <Card className="overflow-hidden border-border/50 bg-card/50">
          {/* Same header as the GitHub card below. It used to be a
              full-bleed Discord gradient with a translucent white plate and a
              white/20 badge: four nested branded surfaces to say "you can sign
              in with Discord". The brand colour is kept as one element, the
              plate behind the glyph. */}
          <div className="border-b border-border/60 px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 rounded-lg bg-[#5865F2] flex items-center justify-center shrink-0">
                  <DiscordIcon />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    Discord
                  </h2>
                  {/* Same split as the OAuth card above: the username clips,
                      our own copy does not. */}
                  <p
                    className={cn(
                      "text-xs text-muted-foreground",
                      user?.discordId && "truncate",
                    )}
                  >
                    {user?.discordId
                      ? user.discordUsername || t("connected")
                      : t("discordSubtitle")}
                  </p>
                </div>
              </div>
              {user?.discordId && (
                <Badge className="bg-[hsl(var(--success))]/15 text-[hsl(var(--success))] border-[hsl(var(--success))]/30 shrink-0">
                  <Check className="h-3 w-3 mr-1" /> {t("connected")}
                </Badge>
              )}
            </div>
          </div>

          <CardContent className="p-6 space-y-4">
            {user?.discordId ? (
              <>
                {/* Connected account card */}
                <div className="rounded-lg border border-border/60 bg-muted/30 p-4 flex items-center gap-4">
                  <AvatarPicture
                    src={discordAvatarSrc}
                    alt={t("discordAvatarAlt")}
                    width={52}
                    height={52}
                    unoptimized
                    className="h-13 w-13 rounded-full ring-2 ring-[#5865F2]/30 shrink-0"
                    fallback={
                      <div className="h-13 w-13 rounded-full bg-[#5865F2] flex items-center justify-center text-white text-lg font-semibold ring-2 ring-[#5865F2]/30 shrink-0">
                        {user.discordUsername?.[0]?.toUpperCase() || "?"}
                      </div>
                    }
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-foreground truncate">
                      {user.discordUsername || t("unknownUser")}
                    </p>
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      <p className="text-xs text-muted-foreground font-mono">
                        {user.discordId}
                      </p>
                      {discordData && (
                        <>
                          <span className="text-muted-foreground/40 text-xs">
                            ·
                          </span>
                          <span
                            className={`text-xs flex items-center gap-1 ${discordData.guildJoined ? "text-[hsl(var(--success))]" : "text-muted-foreground"}`}
                          >
                            <Users className="h-3 w-3" aria-hidden="true" />
                            {discordData.guildJoined
                              ? t("serverMember")
                              : t("notInServer")}
                          </span>
                        </>
                      )}
                    </div>
                    {/* A revoked or expired Discord authorization used to show
                        up as a permanent, unexplained "Not in server". It is a
                        terminal state with exactly one fix, so it says so. */}
                    {discordData?.reauthRequired && (
                      <p className="text-xs text-[hsl(var(--warning))] mt-1">
                        {t("discordReauth")}
                      </p>
                    )}
                    {/* The date's line, held: arriving late it grew the card. */}
                    {!discordAsked && (
                      <p aria-hidden className="mt-0.5 text-xs">
                        &nbsp;
                      </p>
                    )}
                    {connectedAt && (
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {t("connectedAt", { date: connectedAt })}
                      </p>
                    )}
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => {
                      setDisconnectError(null);
                      setShowDisconnectConfirm(true);
                    }}
                    aria-label={t("disconnectDiscordAria")}
                    className="text-muted-foreground hover:text-destructive shrink-0"
                  >
                    <Unlink className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>

                {/* Its place, held: arriving late it pushed the rest down. */}
                {!discordAsked && accountShape?.discordBot && (
                  <DiscordRoleRow hint={<SkeletonText width={180} />}>
                    <SkeletonBlock
                      width={44}
                      height={24}
                      className="rounded-full"
                    />
                  </DiscordRoleRow>
                )}
                {roleSync && discordData && (
                  <DiscordRoleRow
                    hint={
                      roleSync.badges.length > 0
                        ? t("roleSyncBadges", {
                            badges: new Intl.ListFormat(locale).format(
                              roleSync.badges,
                            ),
                          })
                        : t("roleSyncNoBadges")
                    }
                  >
                    <Switch
                      checked={roleSync.on}
                      onCheckedChange={handleRoleSync}
                      disabled={savingRoleSync}
                      aria-labelledby="discord-role-sync"
                    />
                  </DiscordRoleRow>
                )}
                {/* Signed up with Discord: there is no connection to hang the
                    choice on until the account is connected once. */}
                {roleSync && !discordData && (
                  <p className="text-xs text-muted-foreground">
                    {t("roleSyncReconnect")}
                  </p>
                )}

                {/* Only ever on request: this page used to rejoin anyone who
                    had left the server just by being opened. */}
                {discordData?.canJoin &&
                  !discordData.guildJoined &&
                  !discordData.reauthRequired && (
                    <Button
                      variant="outline"
                      className="w-full"
                      onClick={handleJoinServer}
                      disabled={joiningServer}
                    >
                      <Users className="mr-2 h-4 w-4" aria-hidden="true" />
                      {joiningServer ? t("joining") : t("joinServer")}
                    </Button>
                  )}

                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => setShowDiscordReauth(true)}
                >
                  <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t("reconnect")}
                </Button>
              </>
            ) : (
              <>
                {/* Not connected: left-aligned layout, no icon grid */}
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        {t("discordLinkTitle")}
                      </h3>
                      <InfoHint label={t("discordHintLabel")}>
                        {t("discordHint")}
                      </InfoHint>
                    </div>
                    <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
                      {t("discordSignInBlurb")}
                    </p>
                  </div>
                  <Button
                    className="bg-[#5865F2] hover:bg-[#4752C4] text-white shadow-xs"
                    onClick={() => setShowDiscordReauth(true)}
                  >
                    <DiscordIcon />
                    <span className="ml-2">
                      {t("continueWith", { label: "Discord" })}
                    </span>
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </section>

      {/* GitHub Integration -- the identity block above (sign in without a
          password) and the "Repo scanning" row below (extra prop, see
          GithubRepoAccessSection) are independent grants: one is identity
          only, the other requests read access to repo source for
          app/repos. Both live on this one card instead of two separate
          "connect GitHub" entry points across two tabs. */}
      {providers.github && (
        <OAuthIdentityCard
          provider="github"
          label="GitHub"
          icon={
            // text-foreground, not GitHub's #181717: the mark sits on the card
            // background, which is near-black in dark mode, so the literal
            // brand black rendered an invisible logo there. GitHub's own
            // guidance is black or white depending on the ground, which is
            // what the foreground token already resolves to per theme. The
            // connect button below keeps the brand fill, because that tile
            // provides its own dark ground in both themes.
            <FaGithub className="h-5 w-5 text-foreground" aria-hidden="true" />
          }
          buttonIcon={
            <FaGithub className="h-5 w-5 text-white" aria-hidden="true" />
          }
          connectButtonClassName="bg-[#181717] hover:bg-[#2b3137] text-white"
          description={t("githubDescription")}
          identity={githubIdentity}
          hasPassword={hasPassword}
          setError={setError}
          setSuccess={setSuccess}
          onDisconnected={() =>
            onUserPatch?.({
              githubId: null,
              githubName: null,
              githubEmail: null,
              githubAvatarUrl: null,
              githubLogin: null,
            })
          }
          extra={
            <GithubRepoAccessSection
              setError={setError}
              setSuccess={setSuccess}
            />
          }
        />
      )}

      {/* Community link */}
      <CommunityCard />

      {showDiscordReauth && (
        <ProviderConfirmDialog
          label="Discord"
          startUrl={API.AUTH.DISCORD_CONNECT}
          hasPassword={hasPassword}
          onClose={() => setShowDiscordReauth(false)}
        />
      )}

      {/* Disconnecting is reversible but changes how this account signs in,
          so it names the account before it acts. */}
      <ConfirmDialog
        open={showDisconnectConfirm}
        danger
        busy={disconnecting}
        error={disconnectError}
        title={t("disconnectDiscordTitle")}
        description={t("disconnectDiscordDescription", {
          name: user?.discordUsername || t("thisDiscordAccount"),
        })}
        confirmLabel={t("disconnect")}
        onConfirm={handleDisconnect}
        onCancel={() => setShowDisconnectConfirm(false)}
      />
      {confirmDialog}
    </div>
  );
}
