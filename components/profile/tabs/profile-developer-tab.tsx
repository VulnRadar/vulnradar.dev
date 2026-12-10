"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCopyFeedback } from "@/components/shared/copy-feedback";
import { formatDate as formatAbsoluteDate } from "@/lib/ui/format-date";
import {
  Key,
  Webhook,
  CalendarClock,
  ShieldCheck,
  ArrowRight,
  type LucideIcon,
} from "lucide-react";
import {
  API,
  DEFAULT_NEW_KEY_SCOPES,
  ROUTES,
  type ApiKeyScope,
} from "@/lib/config/client-constants";
import { useQueryParam } from "@/lib/ui/url-state";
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
// now (/alerts and /schedules), and this tab keeps one line linking to each so
// the way to them is still where people look. A ?dtab=webhooks or
// ?dtab=schedules link written before the move is sent on to the page, with its
// other parameters (?preset=, ?schedule=), instead of landing on API keys.
// ROUTES has no entry for these yet (lib/config/client-constants.ts is not part
// of this change), so the two paths are named once, here.
const ALERTS_PATH = "/alerts";
const SCHEDULES_PATH = "/schedules";

const MOVED_SECTIONS: Record<string, string> = {
  webhooks: ALERTS_PATH,
  schedules: SCHEDULES_PATH,
};

const PAGE_LINKS: Array<{
  href: string;
  label: string;
  note: string;
  icon: LucideIcon;
  feature: "webhooks" | "schedules";
}> = [
  {
    href: ALERTS_PATH,
    label: "Alerts and webhooks",
    note: "Post finished scans to Discord, Slack, Teams or any endpoint.",
    icon: Webhook,
    feature: "webhooks",
  },
  {
    href: SCHEDULES_PATH,
    label: "Scheduled scans",
    note: "Re-scan a URL on a timetable you pick.",
    icon: CalendarClock,
    feature: "schedules",
  },
];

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
  const router = useRouter();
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

  // Kept in the URL, same pattern as the top-level profile `tab` param, so a
  // link to a specific section can be shared or bookmarked.
  const [devSectionRaw] = useQueryParam<string>("dtab", "api-keys");
  const movedTo = MOVED_SECTIONS[devSectionRaw];

  // Waiting on the feature flags too, not just the account data: every part
  // below is behind one, so drawing it first would mean drawing a section this
  // deployment may have turned off and then taking it away.
  const flags = useClientConfig();
  const configLoaded = flags.loaded;
  const keysEnabled = isSurfaceEnabled("apiKeys", flags);
  const pageLinks = PAGE_LINKS.filter((l) =>
    isSurfaceEnabled(l.feature, flags),
  );

  // The redirect keeps whatever else the old link carried, minus the two
  // parameters that named this tab.
  useEffect(() => {
    if (!movedTo || !configLoaded) return;
    const params = new URLSearchParams(window.location.search);
    params.delete("tab");
    params.delete("dtab");
    const query = params.toString();
    router.replace(query ? `${movedTo}?${query}` : movedTo);
  }, [movedTo, configLoaded, router]);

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
  const [showKey, setShowKey] = useState(false);
  const { copied: copiedKey, copy: copyKeyText } = useCopyFeedback();
  const [keyActionPending, setKeyActionPending] = useState<{
    id: number;
    kind: "rotate" | "revoke";
  } | null>(null);
  const newKeyPanelRef = useRef<HTMLDivElement>(null);
  const [newKeyLifetime, setNewKeyLifetime] = useState<ApiKeyLifetime>("never");

  // Confirmation gate for rotate and revoke.
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(
    null,
  );
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const confirmCopy = confirmAction ? getConfirmCopy(confirmAction) : null;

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

  // Pull focus to a freshly issued key: it is shown once, so it must not be
  // possible to scroll past it without noticing.
  useEffect(() => {
    if (newlyCreatedKey) newKeyPanelRef.current?.focus();
  }, [newlyCreatedKey]);

  // API Key handlers
  function handleToggleNewKeyScope(scope: ApiKeyScope) {
    setNewKeyScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  async function handleGenerateKey() {
    if (atKeyLimit) {
      setError(
        `Your plan allows up to ${apiKeyLimit} active keys. Rotate one, or revoke it first.`,
      );
      return;
    }
    if (newKeyScopes.length === 0) {
      setError("Select at least one scope for the new key.");
      return;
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
        setError(data.error || "Failed to generate key.");
        return;
      }
      // API returns { key: { id, key_prefix, name, daily_limit, created_at, scopes, raw_key } }
      const keyRecord = data.key;

      setNewlyCreatedKey(keyRecord.raw_key);
      setNewKeyScopes(DEFAULT_NEW_KEY_SCOPES);
      setApiKeys((prev) => [keyRecord, ...prev]);
      setNewKeyName("");
      setSuccess("API key generated successfully!");
    } catch {
      setError("Failed to generate key.");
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
      setError(
        "Could not copy automatically. Select the key text and copy it manually.",
      );
    }
  }

  // "Never" for a key that has no timestamp yet (never rotated, never used)
  // isn't a date at all, so it stays a local wrapper around the shared
  // formatter rather than something formatDate itself should special-case.
  function formatDate(dateStr: string | null) {
    if (!dateStr) return "Never";
    return formatAbsoluteDate(dateStr);
  }

  if (loading || !configLoaded || movedTo) {
    return <DeveloperTabSkeleton />;
  }

  // Every part turned off. Say what happened instead of an empty panel. The
  // parent hides the whole Developer tab in this case, which makes this the
  // direct-link path (?tab=developer on a deployment that has all three off).
  if (!developerTabEnabled(flags)) {
    return (
      <EmptyState
        icon={Key}
        title="Developer features are turned off"
        description="API keys, webhooks and scheduled scans are all disabled on this deployment, so there is nothing to configure here."
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {keysEnabled && devSectionRaw !== "domains" && (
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
            setShowKey(false);
          }}
          newKeyPanelRef={newKeyPanelRef}
          keyActionPending={keyActionPending}
          onRequestConfirm={requestConfirm}
          formatDate={formatDate}
          loadFailed={apiKeysLoadFailed}
          onRetryLoad={onRetryApiKeys}
          newKeyLifetime={newKeyLifetime}
          onNewKeyLifetimeChange={setNewKeyLifetime}
        />
      )}

      {/* "domains" is deliberately not a section of this tab. Verified domains
          moved to /attack-surface, so an old ?dtab=domains bookmark lands on a
          pointer instead of silently falling back to API keys. */}
      {devSectionRaw === "domains" && (
        <div className="rounded-lg border border-border/60 bg-card p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="rounded-lg border border-primary/20 bg-primary/10 p-2 text-primary">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-foreground">
                Domain verification moved to Attack Surface
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                Verified domains now live in one place: the Attack Surface page,
                where they double as your scanned-domain portfolio. Add, verify,
                and remove domains there.
              </p>
              <Link
                href={ROUTES.ATTACK_SURFACE}
                className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline underline-offset-4"
              >
                Go to Attack Surface
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      )}

      {pageLinks.length > 0 && (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border bg-card">
          {pageLinks.map(({ href, label, note, icon: Icon }) => (
            <li key={href}>
              <Link
                href={href}
                className="flex items-center gap-3 px-4 py-3 text-sm transition-colors hover:bg-muted/30 focus-visible:bg-muted/30 focus-visible:outline-hidden"
              >
                <Icon
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-foreground">{label}</span>
                  <span className="hidden text-muted-foreground sm:inline">
                    {" "}
                    {note}
                  </span>
                </span>
                <ArrowRight
                  className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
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
