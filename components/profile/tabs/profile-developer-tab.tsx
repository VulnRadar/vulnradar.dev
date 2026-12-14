"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCopyFeedback } from "@/components/shared/copy-feedback";
import { formatDate as formatAbsoluteDate } from "@/lib/ui/format-date";
import {
  Key,
  Webhook,
  CalendarClock,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";
import {
  API,
  DEFAULT_NEW_KEY_SCOPES,
  ROUTES,
  type ApiKeyScope,
} from "@/lib/config/client-constants";
import { useAuth } from "@/components/providers/auth-provider";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import {
  developerTabEnabled,
  isSurfaceEnabled,
} from "@/lib/config/feature-surfaces";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import type { ProfileTabProps, ApiKey } from "../types";
import type { ConfirmAction } from "./developer/types";
import { getConfirmCopy } from "./developer/confirm-copy";
import { ApiKeysSection } from "./developer/api-keys-section";
import type { ApiKeyLifetime } from "@/lib/api/api-key-lifetime";
import { networkFailure, serverFailure } from "@/lib/ui/failure-copy";
import { DeveloperTabSkeleton } from "./developer/developer-tab-skeleton";

// The cap is per plan, admin-configurable from Settings, and enforced in
// app/api/v3/keys/route.ts through lib/billing/plan-limits.ts. The tab reads
// the number GET /auth/me resolves through that same module (`me.apiKeys`),
// so the hint and the disabled Create button agree with the server after an
// admin edit, a gift or a staff role. It used to read the plan catalog, whose
// numbers are the shipped defaults, and drifted from all three.
const UNLIMITED_API_KEYS = -1;

// Webhooks and scheduled scans were sub-tabs here. They are pages of their own
// now (/alerts and /schedules), and this tab keeps one row linking to each,
// with how many there are, so the way to them is still where people look. An
// old ?dtab=webhooks or ?dtab=schedules link is sent on to the page by
// app/profile/page.tsx before this tab ever mounts.

type MovedFeature = "webhooks" | "schedules";

// The label, the note and the count line are alsoIn.<feature>Label, Note and
// Count in profileDeveloper.json.
const PAGE_LINKS: Array<{
  href: string;
  icon: LucideIcon;
  feature: MovedFeature;
  /** Where the list lives and the key it sits under. */
  list: { url: string; key: string };
}> = [
  {
    href: ROUTES.ALERTS,
    icon: Webhook,
    feature: "webhooks",
    list: { url: API.WEBHOOKS, key: "webhooks" },
  },
  {
    href: ROUTES.SCHEDULES,
    icon: CalendarClock,
    feature: "schedules",
    list: { url: API.SCHEDULES, key: "schedules" },
  },
];

type MovedCount = { total: number; paused: number };

/** How many of a list's rows are on it and how many of those are paused. */
export function countMoved(rows: Array<{ active?: boolean }>): MovedCount {
  return {
    total: rows.length,
    paused: rows.filter((r) => r.active === false).length,
  };
}

/** "2 webhooks, 1 paused", in the reader's language. */
export function describeMovedCount(
  { total, paused }: MovedCount,
  feature: MovedFeature,
  t: (key: string, values: { count: number; paused: number }) => string,
): string {
  return t(
    paused > 0 && total > 0
      ? `alsoIn.${feature}CountPaused`
      : `alsoIn.${feature}Count`,
    { count: total, paused },
  );
}

export function ProfileDeveloperTab({
  setError,
  setSuccess,
  loading,
  preloadedApiKeys,
  setApiKeys: parentSetApiKeys,
  apiKeysLoadFailed,
  onRetryApiKeys,
}: ProfileTabProps & {
  apiKeysLoadFailed?: boolean;
  onRetryApiKeys?: () => void;
}) {
  const { me, isLoading: authLoading } = useAuth();
  // `me?.plan` is a guess while /auth/me is still in flight, and every
  // consumer below would spend it as fact: a paying account saw "1/1 active"
  // in a red pill with Create disabled and "You are using all 1 key slots".
  // The section takes null for "not known yet" and simply does not gate on it.
  const planKnown = !authLoading && !!me;
  // Unknown until /auth/me answers. Only read where planKnown gates it.
  const apiKeyLimit = me?.apiKeys ?? UNLIMITED_API_KEYS;

  // Use preloaded data from parent, with local state as fallback
  const [localApiKeys, setLocalApiKeys] = useState<ApiKey[]>([]);
  const apiKeys = preloadedApiKeys ?? localApiKeys;
  const setApiKeys = parentSetApiKeys ?? setLocalApiKeys;

  // Waiting on the feature flags too, not just the account data: every part
  // below is behind one, so drawing it first would mean drawing a section this
  // deployment may have turned off and then taking it away.
  const flags = useClientConfig();
  const configLoaded = flags.loaded;
  const keysEnabled = isSurfaceEnabled("apiKeys", flags);
  const pageLinks = PAGE_LINKS.filter((l) =>
    isSurfaceEnabled(l.feature, flags),
  );

  // How many webhooks and schedules there are, for the rows that link to
  // their pages. Read-only, and only for a feature that is on. A failed read
  // drops the count and keeps the row: the link still works.
  const [movedCounts, setMovedCounts] = useState<
    Partial<Record<MovedFeature, MovedCount>>
  >({});
  const linkFeatures = pageLinks.map((l) => l.feature).join(",");
  useEffect(() => {
    if (!configLoaded) return;
    let cancelled = false;
    for (const link of PAGE_LINKS) {
      if (!linkFeatures.split(",").includes(link.feature)) continue;
      fetch(link.list.url)
        .then((res) => (res.ok ? res.json() : Promise.reject()))
        .then((data: unknown) => {
          const rows = Array.isArray(data)
            ? data
            : (data as Record<string, unknown> | null)?.[link.list.key];
          if (cancelled || !Array.isArray(rows)) return;
          setMovedCounts((prev) => ({
            ...prev,
            [link.feature]: countMoved(rows),
          }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [configLoaded, linkFeatures]);

  const [newKeyName, setNewKeyName] = useState("");
  // scoping: defaults to scan:write + scan:read (not scan:delete) -- the
  // same non-destructive default the server falls back to when scopes are
  // omitted entirely, kept in sync here so the checkboxes' starting state
  // matches what a user who ignores them would actually get.
  const [newKeyScopes, setNewKeyScopes] = useState<ApiKeyScope[]>(
    DEFAULT_NEW_KEY_SCOPES,
  );
  const [generatingKey, setGeneratingKey] = useState(false);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  // Shown in full, as the reveal dialog is mocked; Hide is one press away.
  const [showKey, setShowKey] = useState(true);
  const { copied: copiedKey, copy: copyKeyText } = useCopyFeedback();
  const [keyActionPending, setKeyActionPending] = useState<{
    id: number;
    kind: "rotate" | "revoke";
  } | null>(null);
  const [newKeyLifetime, setNewKeyLifetime] = useState<ApiKeyLifetime>("never");

  // Confirmation gate for rotate and revoke.
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(
    null,
  );
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const devT = useTranslations("profileDeveloper");
  const confirmCopy = confirmAction
    ? getConfirmCopy(confirmAction, devT)
    : null;

  /** Opens the shared confirm dialog for a new action, clearing any error
   *  left over from the last one it guarded. */
  function requestConfirm(action: ConfirmAction) {
    setConfirmError(null);
    setConfirmAction(action);
  }

  // Filter with null safety - ensure k exists and has expected properties
  const activeKeys = apiKeys.filter(
    (k) => k && typeof k === "object" && !k.revoked_at,
  );
  // Not "at the limit" until the limit is actually known: the server checks
  // this too, so letting a create through on an unknown plan costs a clear
  // error at worst, where blocking it on a guess costs a paying user a key
  // they are entitled to.
  const atKeyLimit =
    planKnown &&
    apiKeyLimit !== UNLIMITED_API_KEYS &&
    activeKeys.length >= apiKeyLimit;

  // API Key handlers
  function handleToggleNewKeyScope(scope: ApiKeyScope) {
    setNewKeyScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  /** Resolves to null when the key was made, otherwise why not. The Create key
   *  dialog shows the reason and stays open with what was typed. */
  async function handleGenerateKey(): Promise<string | null> {
    if (atKeyLimit) {
      return `Your plan allows up to ${apiKeyLimit} active keys. Rotate one, or revoke it first.`;
    }
    if (newKeyScopes.length === 0) {
      return "Select at least one scope for the new key.";
    }
    setGeneratingKey(true);
    setError(null);
    try {
      const body = {
        name: newKeyName || "Default",
        scopes: newKeyScopes,
        expiresInDays: newKeyLifetime,
      };

      const res = await fetch(API.KEYS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await res.json();

      if (!res.ok) {
        return data.error || "Failed to generate key.";
      }
      // API returns { key: { id, key_prefix, name, daily_limit, created_at, scopes, raw_key } }
      const keyRecord = data.key;

      setNewlyCreatedKey(keyRecord.raw_key);
      setNewKeyScopes(DEFAULT_NEW_KEY_SCOPES);
      setApiKeys((prev) => [keyRecord, ...prev]);
      setNewKeyName("");
      setSuccess("API key generated successfully!");
      return null;
    } catch {
      return "Failed to generate key.";
    } finally {
      setGeneratingKey(false);
    }
  }

  /** Returns whether the rotation succeeded, so the shared confirm dialog
   *  (handleConfirmDestructive below) knows whether it may close. */
  async function handleRotateKey(keyId: number): Promise<boolean> {
    setKeyActionPending({ id: keyId, kind: "rotate" });
    try {
      const rotateUrl = API.KEY_ROTATE(keyId);
      const res = await fetch(rotateUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (!res.ok) {
        setConfirmError(data.error || "Failed to rotate key.");
        return false;
      }
      const newKey = data.key;
      setNewlyCreatedKey(newKey.raw_key);
      // Put the replacement where the old key was (front of the list), same
      // as a freshly generated key, so rotating doesn't reshuffle the list
      // out from under whoever is scanning it for a name.
      setApiKeys((prev) => [newKey, ...prev.filter((k) => k.id !== keyId)]);
      setSuccess(
        "Key rotated. The old key stopped working, copy the new one now.",
      );
      return true;
    } catch {
      setConfirmError("Failed to rotate key.");
      return false;
    } finally {
      setKeyActionPending(null);
    }
  }

  /** See handleRotateKey above for why this reports success/failure. */
  async function handleRevokeKey(
    keyId: number,
    keyName: string,
  ): Promise<boolean> {
    setKeyActionPending({ id: keyId, kind: "revoke" });
    try {
      const res = await fetch(API.KEY_REVOKE(keyId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setConfirmError(serverFailure("your key was not revoked", data.error));
        return false;
      }
      setApiKeys((prev) => prev.filter((k) => k.id !== keyId));
      setSuccess(
        `"${keyName}" revoked. It stopped authenticating immediately.`,
      );
      return true;
    } catch {
      setConfirmError(networkFailure("your key was not revoked"));
      return false;
    } finally {
      setKeyActionPending(null);
    }
  }

  async function handleConfirmDestructive() {
    if (!confirmAction) return;
    setConfirmBusy(true);
    setConfirmError(null);
    let ok = false;
    try {
      switch (confirmAction.kind) {
        case "rotate-key":
          ok = await handleRotateKey(confirmAction.id);
          break;
        case "revoke-key":
          ok = await handleRevokeKey(confirmAction.id, confirmAction.label);
          break;
      }
    } finally {
      setConfirmBusy(false);
    }
    // Stay open on failure: the handler already put the reason in
    // confirmError, and closing unconditionally here (the old behaviour)
    // discarded it before anyone could read it.
    if (ok) setConfirmAction(null);
  }

  async function handleCopyKey() {
    if (!newlyCreatedKey) return;
    const ok = await copyKeyText(newlyCreatedKey);
    if (!ok) {
      setError(devT("alsoIn.copyKeyFailed"));
    }
  }

  // "Never" for a key that has no timestamp yet (never rotated, never used)
  // isn't a date at all, so it stays a local wrapper around the shared
  // formatter rather than something formatDate itself should special-case.
  function formatDate(dateStr: string | null) {
    if (!dateStr) return devT("schedules.never");
    return formatAbsoluteDate(dateStr);
  }

  if (loading || !configLoaded) {
    return <DeveloperTabSkeleton />;
  }

  // Every part turned off. Say what happened instead of an empty panel. The
  // parent hides the whole Developer tab in this case, which makes this the
  // direct-link path (?tab=developer on a deployment that has all three off).
  if (!developerTabEnabled(flags)) {
    return (
      <EmptyState
        icon={Key}
        title={devT("tabOff.title")}
        description={devT("tabOff.body")}
      />
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {keysEnabled && (
        <ApiKeysSection
          apiKeys={apiKeys}
          maxActiveKeys={planKnown ? apiKeyLimit : null}
          newKeyName={newKeyName}
          onNewKeyNameChange={setNewKeyName}
          newKeyScopes={newKeyScopes}
          onToggleScope={handleToggleNewKeyScope}
          generatingKey={generatingKey}
          onGenerateKey={handleGenerateKey}
          newlyCreatedKey={newlyCreatedKey}
          showKey={showKey}
          onToggleShowKey={() => setShowKey((v) => !v)}
          copiedKey={!!copiedKey}
          onCopyKey={handleCopyKey}
          onDismissNewKey={() => {
            setNewlyCreatedKey(null);
            setShowKey(true);
          }}
          keyActionPending={keyActionPending}
          onRequestConfirm={requestConfirm}
          formatDate={formatDate}
          loadFailed={apiKeysLoadFailed}
          onRetryLoad={onRetryApiKeys}
          newKeyLifetime={newKeyLifetime}
          onNewKeyLifetimeChange={setNewKeyLifetime}
        />
      )}

      {pageLinks.length > 0 && (
        <section
          aria-labelledby="also-in-developer"
          data-skeleton-section="also"
          className="flex flex-col gap-3"
        >
          <h2
            id="also-in-developer"
            className="text-base font-semibold tracking-tight text-foreground"
          >
            {devT("alsoInHeading")}
          </h2>
          <ul className="m-0 list-none divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card p-0">
            {pageLinks.map(({ href, icon: Icon, feature }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 text-sm transition-colors hover:bg-muted/30 focus-visible:bg-muted/30 focus-visible:outline-hidden sm:px-[18px]"
                >
                  <Icon
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-foreground">
                      {devT(`alsoIn.${feature}Label`)}
                    </span>
                    <span className="block text-[13px] text-muted-foreground">
                      {movedCounts[feature]
                        ? describeMovedCount(
                            movedCounts[feature],
                            feature,
                            devT,
                          )
                        : devT(`alsoIn.${feature}Note`)}
                    </span>
                  </span>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Every rotate/revoke above opens here instead of firing immediately:
          neither can be undone once the request lands. */}
      <ConfirmDialog
        open={confirmAction !== null}
        danger={confirmCopy?.destructive}
        busy={confirmBusy}
        error={confirmError}
        title={confirmCopy?.title ?? ""}
        description={confirmCopy?.description ?? ""}
        confirmLabel={confirmCopy?.confirmLabel ?? "Confirm"}
        onConfirm={handleConfirmDestructive}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
