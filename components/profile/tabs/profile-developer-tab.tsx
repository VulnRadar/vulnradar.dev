"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { cn } from "@/lib/ui/utils";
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
import {
  getQueryParam,
  setQueryParams,
  useQueryParam,
  useQuerySeededState,
} from "@/lib/ui/url-state";
import { useAuth } from "@/components/providers/auth-provider";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { useAssignableTeams } from "@/lib/hooks/use-assignable-teams";
import {
  resolveDeveloperSection,
  visibleSurfaces,
  type FeatureSurface,
} from "@/lib/config/feature-surfaces";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import type {
  ProfileTabProps,
  ApiKey,
  WebhookItem,
  ScheduleItem,
} from "../types";
import type {
  ConfirmAction,
  DeveloperSection,
  WebhookDelivery,
} from "./developer/types";
import { ApiKeysSection } from "./developer/api-keys-section";
import type { ApiKeyLifetime } from "@/lib/api/api-key-lifetime";
import { networkFailure, serverFailure } from "@/lib/ui/failure-copy";
import {
  WebhooksSection,
  type WebhookEditDraft,
} from "./developer/webhooks-section";
import { eventsForNewWebhook } from "@/lib/webhooks/events";
import { SchedulesSection } from "./developer/schedules-section";
import type { ScheduleScanOptions } from "./developer/schedule-form-utils";
import { DeveloperTabSkeleton } from "./developer/developer-tab-skeleton";
import {
  localHourToUtc,
  localHourAndDowToUtc,
  localHourAndDomToUtc,
} from "./developer/schedule-time-utils";

// The cap is per plan, admin-configurable from Settings, and enforced in
// app/api/v3/keys/route.ts through lib/billing/plan-limits.ts. The tab reads
// the number GET /auth/me resolves through that same module (`me.apiKeys`),
// so the hint and the disabled Create button agree with the server after an
// admin edit, a gift or a staff role. It used to read the plan catalog, whose
// numbers are the shipped defaults, and drifted from all three.
const UNLIMITED_API_KEYS = -1;

// The Developer tab used to be one long scroll of API keys, webhooks, and
// scheduled scans. It's now sub-tabs so each is independently scannable.
// This is a client-side sub-tab (like the top-level profile tabs), not
// separate routes, because /profile has no per-tab routing to plug into:
// the whole page is one client component keyed off a `tab` query param.
//
// GitHub repo scanning used to be a fourth sub-tab here. It's now its own
// page (app/repos, "Repos" in the main nav) with repo access granted from
// the Social tab's GitHub card instead of a "Connect" button in this tab
// -- see components/profile/tabs/profile-social-tab.tsx's
// GithubRepoAccessSection and app/profile/page.tsx's handling of the
// OAuth callback's dtab=github landing.
//
// `feature` is the client feature flag the sub-tab depends on. Each of these
// three has a server-side kill switch on its own API (app/api/v3/keys,
// webhooks, schedules), and until this was wired the switch was invisible
// here: the form rendered, took input, and failed with a 403 on submit.
const DEVELOPER_SECTIONS: Array<{
  id: DeveloperSection;
  label: string;
  icon: LucideIcon;
  feature: FeatureSurface;
}> = [
  { id: "api-keys", label: "API Keys", icon: Key, feature: "apiKeys" },
  { id: "webhooks", label: "Webhooks", icon: Webhook, feature: "webhooks" },
  {
    id: "schedules",
    label: "Scheduled Scans",
    icon: CalendarClock,
    feature: "schedules",
  },
];

// "domains" is deliberately not in the strip above. Verified domains moved to
// /attack-surface, and a sub-tab that looks like the three real ones but only
// ever renders a "this moved" card costs a click and teaches nothing. The
// section itself is still reachable, so an existing ?dtab=domains bookmark or
// link lands on the pointer instead of silently falling back to API Keys.
const REDIRECTED_SECTIONS = ["domains"] as const;

function getConfirmCopy(action: ConfirmAction) {
  switch (action.kind) {
    case "rotate-key":
      return {
        title: `Rotate "${action.label}"?`,
        description:
          "The current secret stops working the moment you confirm. You'll get a new key to copy, so update it anywhere the old one is used.",
        confirmLabel: "Rotate key",
        destructive: false,
      };
    case "revoke-key":
      return {
        title: `Revoke "${action.label}"?`,
        description:
          "This key stops authenticating immediately and there is no replacement. Anything still calling the API with it will start failing.",
        confirmLabel: "Revoke key",
        destructive: true,
      };
    case "delete-webhook":
      return {
        title: `Delete the "${action.label}" webhook?`,
        description:
          "Finished scans stop posting here right away. You can add the same URL again later if you change your mind.",
        confirmLabel: "Delete webhook",
        destructive: true,
      };
    case "rotate-webhook-secret":
      return {
        title: `Rotate the signing secret for "${action.label}"?`,
        description:
          "Every receiver checking signatures starts rejecting deliveries the moment you confirm, until you paste the new secret into it. You will see the new one once, on this page.",
        confirmLabel: "Rotate secret",
        destructive: true,
      };
    case "delete-schedule":
      return {
        title: "Remove this recurring scan?",
        description: `${action.label} will no longer be re-scanned automatically. You can schedule it again any time.`,
        confirmLabel: "Remove schedule",
        destructive: true,
      };
  }
}

// The schedules API returns `next_run_at` / `last_run_at` (see
// app/api/v3/schedules/route.ts and its tests), but the shared ScheduleItem
// type in components/profile/types.ts declares `next_run` / `last_run`.
// Read both spellings so "when does this run" isn't silently blank because
// of a mismatch in a type this component doesn't own.
function scheduleTimestamp(
  sch: ScheduleItem,
  which: "next_run" | "last_run",
): string | null {
  const record = sch as unknown as Record<string, string | null | undefined>;
  return record[which] ?? record[`${which}_at`] ?? null;
}

function isDeveloperSection(value: string): value is DeveloperSection {
  return (
    DEVELOPER_SECTIONS.some((s) => s.id === value) ||
    (REDIRECTED_SECTIONS as readonly string[]).includes(value)
  );
}

export function ProfileDeveloperTab({
  setError,
  setSuccess,
  loading,
  preloadedApiKeys,
  preloadedWebhooks,
  preloadedSchedules,
  setApiKeys: parentSetApiKeys,
  setWebhooks: parentSetWebhooks,
  setSchedules: parentSetSchedules,
  webhooksLoadFailed,
  onRetryWebhooks,
  apiKeysLoadFailed,
  onRetryApiKeys,
  schedulesLoadFailed,
  onRetrySchedules,
}: ProfileTabProps & {
  /** The page's webhooks request failed. Set by the profile page, which keeps
   *  the failure until a reload succeeds, so it outlives the error banner. */
  webhooksLoadFailed?: boolean;
  onRetryWebhooks?: () => void;
  apiKeysLoadFailed?: boolean;
  onRetryApiKeys?: () => void;
  schedulesLoadFailed?: boolean;
  onRetrySchedules?: () => void;
}) {
  const { me, isStaff, isLoading: authLoading } = useAuth();
  // Staff get every premium limit/feature this tab gates behind a plan,
  // same as the server already does (userMeetsScheduleFrequency and every
  // other plan-tier check bypasses for role=staff/admin/etc.) -- without
  // this, a staff account's own raw `plan` column (usually "free", since
  // staff don't need a paid subscription) would show every plan-gated
  // control here as locked, contradicting what the backend actually allows.
  const effectivePlan = isStaff ? "elite_supporter" : (me?.plan ?? "free");
  // `me?.plan ?? "free"` is a guess while /auth/me is still in flight, and
  // every consumer below spent it as fact: a paying account saw "1/1 active"
  // in a red pill with Create disabled and "You are using all 1 key slots",
  // and saw hourly scans as locked behind an upgrade it had already bought.
  // isStaff is derived from the same response, so an unresolved `me` is the
  // only thing that has to be waited on. Sections take null for "not known
  // yet" and simply do not gate on it.
  const planKnown = !authLoading && !!me;
  // Unknown until /auth/me answers. Only read where planKnown gates it.
  const apiKeyLimit = me?.apiKeys ?? UNLIMITED_API_KEYS;

  // Use preloaded data from parent, with local state as fallback
  const [localApiKeys, setLocalApiKeys] = useState<ApiKey[]>([]);
  const [localWebhooks, setLocalWebhooks] = useState<WebhookItem[]>([]);
  const [localSchedules, setLocalSchedules] = useState<ScheduleItem[]>([]);

  // Use preloaded data if available, otherwise use local state
  const apiKeys = preloadedApiKeys ?? localApiKeys;
  const webhooks = preloadedWebhooks ?? localWebhooks;
  const schedules = preloadedSchedules ?? localSchedules;

  // Use parent setters if available, otherwise use local setters
  const setApiKeys = parentSetApiKeys ?? setLocalApiKeys;
  const setWebhooks = parentSetWebhooks ?? setLocalWebhooks;
  const setSchedules = parentSetSchedules ?? setLocalSchedules;

  // Which sub-tab is showing. Kept in the URL, same pattern as the
  // top-level profile `tab` param, so a link to a specific sub-section
  // (e.g. straight to Webhooks) can be shared or bookmarked.
  const [devSectionRaw, setDevSectionRaw] = useQueryParam<string>(
    "dtab",
    "api-keys",
  );

  // The sub-tabs this deployment actually has, and where a ?dtab= lands once
  // they are applied. `loaded` is free here because everything below already
  // sits behind this tab's own skeleton, so gating on it costs no layout shift
  // and means a disabled section is never drawn even for a frame.
  const flags = useClientConfig();
  const configLoaded = flags.loaded;
  const sections = visibleSurfaces(DEVELOPER_SECTIONS, flags);
  const resolvedSection = resolveDeveloperSection(
    isDeveloperSection(devSectionRaw) ? devSectionRaw : null,
    flags,
  );
  const activeSection = resolvedSection as DeveloperSection | null;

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

  // Confirmation gate for rotate/revoke/delete actions across every
  // sub-tab.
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

  // Webhooks state
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookName, setWebhookName] = useState("");
  // null until a box is touched: the default then follows the pasted address.
  const [webhookEvents, setWebhookEvents] = useState<string[] | null>(null);
  const [addingWebhook, setAddingWebhook] = useState(false);
  const [testingWebhookId, setTestingWebhookId] = useState<number | null>(null);
  // Shown once, right after creation, then discarded -- same "shown once"
  // contract as newlyCreatedKey above; the server never returns it again.
  const [newlyCreatedWebhookSecret, setNewlyCreatedWebhookSecret] = useState<
    string | null
  >(null);
  const [togglingWebhookId, setTogglingWebhookId] = useState<number | null>(
    null,
  );
  const [rotatingWebhookId, setRotatingWebhookId] = useState<number | null>(
    null,
  );
  // Which webhook's delivery log is open, and what it holds. Fetched on
  // demand rather than with the list: most visits to this tab are not about
  // debugging a webhook, and the log is up to 50 rows per webhook.
  const [openDeliveriesId, setOpenDeliveriesId] = useState<number | null>(null);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [deliveriesError, setDeliveriesError] = useState<string | null>(null);
  // Bumped by every open and close, so an answer for a log that is no longer
  // the one on screen is dropped instead of shown under another webhook.
  const deliveriesTicket = useRef(0);

  // Schedules state. Hour/day-of-week/day-of-month are held in the user's
  // own local time (see components/profile/tabs/developer/schedule-time-utils.ts
  // for the UTC conversion, applied once at submit) and default to "now" so
  // a user who never touches these controls gets a schedule anchored to
  // roughly when they created it, the same behavior a plain "now + interval"
  // used to produce implicitly.
  // "Scan this site on a schedule" on a scan result lands here with the URL in
  // ?schedule=, so the form starts filled in. The param is dropped once the
  // schedule is created, so a reload after that does not refill it.
  const [scheduleUrl, setScheduleUrl] = useQuerySeededState(
    () => getQueryParam("schedule") ?? "",
    "",
  );
  const [scheduleFreq, setScheduleFreq] = useState("weekly");
  const [scheduleHourLocal, setScheduleHourLocal] = useState(() =>
    new Date().getHours(),
  );
  const [scheduleDayOfWeekLocal, setScheduleDayOfWeekLocal] = useState(() =>
    new Date().getDay(),
  );
  const [scheduleDayOfMonthLocal, setScheduleDayOfMonthLocal] = useState(() =>
    Math.min(new Date().getDate(), 28),
  );
  const [addingSchedule, setAddingSchedule] = useState(false);
  const [newKeyLifetime, setNewKeyLifetime] = useState<ApiKeyLifetime>("never");
  const [togglingScheduleId, setTogglingScheduleId] = useState<number | null>(
    null,
  );

  // Team sharing for webhooks and schedules. Both PATCH routes take a teamId
  // and both refuse one from anyone but the resource's creator, so the teams
  // are resolved once here and the sections gate the control on ownership.
  const teams = useAssignableTeams();
  const [assigningWebhookTeamId, setAssigningWebhookTeamId] = useState<
    number | null
  >(null);
  const [assigningScheduleTeamId, setAssigningScheduleTeamId] = useState<
    number | null
  >(null);

  function teamName(teamId: number) {
    return teams.all.find((team) => team.id === teamId)?.name ?? "that team";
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

  /** See handleRotateKey above for why this reports success/failure. */
  async function handleDeleteWebhook(
    id: number,
    name: string,
  ): Promise<boolean> {
    try {
      const res = await fetch(API.WEBHOOKS, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}) as { error?: string });
        setConfirmError(data.error || "Failed to delete webhook.");
        return false;
      }
      setWebhooks((prev) => prev.filter((w) => w.id !== id));
      setSuccess(`"${name}" deleted.`);
      return true;
    } catch {
      setConfirmError("Failed to delete webhook.");
      return false;
    }
  }

  /** See handleRotateKey above for why this reports success/failure. */
  async function handleDeleteSchedule(id: number): Promise<boolean> {
    try {
      const res = await fetch(API.SCHEDULES, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}) as { error?: string });
        setConfirmError(data.error || "Failed to remove the schedule.");
        return false;
      }
      setSchedules((prev) => prev.filter((s) => s.id !== id));
      setSuccess("Scheduled scan removed.");
      return true;
    } catch {
      setConfirmError("Failed to remove the schedule.");
      return false;
    }
  }

  async function handleToggleSchedule(id: number, active: boolean) {
    setError(null);
    setTogglingScheduleId(id);
    try {
      const res = await fetch(API.SCHEDULES, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, active }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update the schedule.");
        return;
      }
      setSchedules((prev) => prev.map((s) => (s.id === id ? data : s)));
      setSuccess(active ? "Schedule resumed." : "Schedule paused.");
    } catch {
      setError("Failed to update the schedule.");
    } finally {
      setTogglingScheduleId(null);
    }
  }

  /** Share a recurring scan with a team, or take it back. Owner-only on the
   *  route, same as webhooks, so the row only offers this on the caller's own
   *  schedules. */
  async function handleAssignScheduleTeam(
    id: number,
    teamId: number | null,
  ): Promise<string | null> {
    const label = schedules.find((s) => s.id === id)?.url ?? "That scan";
    setAssigningScheduleTeamId(id);
    try {
      const res = await fetch(API.SCHEDULES, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, teamId }),
      });
      const data = await res.json();
      if (!res.ok) {
        return data.error || "Failed to change the schedule's team.";
      }
      setSchedules((prev) => prev.map((s) => (s.id === id ? data : s)));
      setSuccess(
        teamId === null
          ? `${label} is a personal schedule again.`
          : `${label} is now shared with ${teamName(teamId)}, who can see and pause it.`,
      );
      return null;
    } catch {
      return "Failed to change the schedule's team.";
    } finally {
      setAssigningScheduleTeamId(null);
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
        case "delete-webhook":
          ok = await handleDeleteWebhook(confirmAction.id, confirmAction.label);
          break;
        case "rotate-webhook-secret":
          ok = await handleRotateWebhookSecret(confirmAction.id);
          break;
        case "delete-schedule":
          ok = await handleDeleteSchedule(confirmAction.id);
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

  async function handleAddWebhook() {
    setAddingWebhook(true);
    try {
      const res = await fetch(API.WEBHOOKS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: webhookUrl,
          name: webhookName || "Default",
          type: "auto",
          events: eventsForNewWebhook(webhookEvents, webhookUrl),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        // `secret` is only ever present on this create response -- pulled
        // out here so it never lingers in the webhooks list state, only in
        // the one-time reveal panel.
        const { secret, ...webhookRecord } = data;
        setWebhooks((prev) => [webhookRecord, ...prev]);
        setNewlyCreatedWebhookSecret(secret ?? null);
        setWebhookUrl("");
        setWebhookName("");
        setWebhookEvents(null);
        setSuccess(`Webhook added (detected as ${data.type}).`);
      } else {
        setError(data.error || "Failed to add webhook.");
      }
    } catch {
      setError("Failed to add webhook.");
    }
    setAddingWebhook(false);
  }

  async function handleTestWebhook(id: number) {
    setTestingWebhookId(id);
    try {
      const res = await fetch(API.WEBHOOKS, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (res.ok) {
        setSuccess("Test webhook sent successfully!");
      } else {
        setError(data.error || "Failed to test webhook");
      }
    } catch {
      setError("Failed to test webhook");
    }
    setTestingWebhookId(null);
  }

  async function handleToggleWebhookActive(id: number, nextActive: boolean) {
    setTogglingWebhookId(id);
    setError(null);
    try {
      const res = await fetch(API.WEBHOOK(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: nextActive }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update webhook.");
        return;
      }
      // The same PATCH cleared the failure streak and the system pause mark,
      // so the row takes them from the answer instead of keeping a stale
      // "failing" badge on a webhook that was just switched back on.
      setWebhooks((prev) =>
        prev.map((w) =>
          w.id === id
            ? {
                ...w,
                active: data.active,
                consecutive_failures: data.consecutive_failures ?? 0,
                paused_by_system: data.paused_by_system ?? false,
              }
            : w,
        ),
      );
      setSuccess(nextActive ? "Webhook resumed." : "Webhook paused.");
    } catch {
      setError("Failed to update webhook.");
    } finally {
      setTogglingWebhookId(null);
    }
  }

  /** Hand a webhook to a team, or take it back. `null` unassigns, which is
   *  the one value PATCH accepts without checking the caller's teams. */
  async function handleAssignWebhookTeam(
    id: number,
    teamId: number | null,
  ): Promise<string | null> {
    const label = webhooks.find((w) => w.id === id)?.name ?? "That webhook";
    setAssigningWebhookTeamId(id);
    try {
      const res = await fetch(API.WEBHOOK(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId }),
      });
      const data = await res.json();
      if (!res.ok) {
        return data.error || "Failed to change the webhook's team.";
      }
      setWebhooks((prev) =>
        prev.map((w) =>
          w.id === id ? { ...w, team_id: data.team_id ?? null } : w,
        ),
      );
      setSuccess(
        teamId === null
          ? `"${label}" is personal again. Only scans you run post to it.`
          : `"${label}" now posts for ${teamName(teamId)}, including scans your teammates run.`,
      );
      return null;
    } catch {
      return "Failed to change the webhook's team.";
    } finally {
      setAssigningWebhookTeamId(null);
    }
  }

  /** See handleRotateKey above for why this reports success/failure. */
  async function handleRotateWebhookSecret(id: number): Promise<boolean> {
    setRotatingWebhookId(id);
    try {
      const res = await fetch(API.WEBHOOK_ROTATE_SECRET(id), {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setConfirmError(data.error || "Failed to rotate the signing secret.");
        return false;
      }
      // Same one-time reveal panel the create response uses. The plaintext
      // secret is never stored in the webhooks list: the column holds
      // ciphertext and nothing reads it back.
      setNewlyCreatedWebhookSecret(data.secret ?? null);
      setSuccess(
        "Signing secret rotated. Paste the new one into your receiver before the next scan finishes.",
      );
      return true;
    } catch {
      setConfirmError("Failed to rotate the signing secret.");
      return false;
    } finally {
      setRotatingWebhookId(null);
    }
  }

  async function handleToggleDeliveries(id: number) {
    const ticket = ++deliveriesTicket.current;
    if (openDeliveriesId === id) {
      setOpenDeliveriesId(null);
      setLoadingDeliveries(false);
      return;
    }
    setOpenDeliveriesId(id);
    setDeliveries([]);
    setDeliveriesError(null);
    setLoadingDeliveries(true);
    // Opening A and then B quickly leaves two requests in flight, and the one
    // that answers last wins whatever it was for. Only the newest may write.
    const current = () => ticket === deliveriesTicket.current;
    try {
      const res = await fetch(API.WEBHOOK_DELIVERIES(id));
      const data = await res.json();
      if (!current()) return;
      if (!res.ok) {
        setDeliveriesError(data.error || "Could not load recent deliveries.");
        return;
      }
      setDeliveries(Array.isArray(data.deliveries) ? data.deliveries : []);
    } catch {
      if (current()) {
        setDeliveriesError("Could not load recent deliveries.");
      }
    } finally {
      if (current()) setLoadingDeliveries(false);
    }
  }

  /** The webhook edit dialog's save. Returns the reason on failure so the
   *  dialog can show it where the person is looking; the page banner sits
   *  under the scrim. */
  async function handleSaveWebhookEdit(
    id: number,
    draft: WebhookEditDraft,
  ): Promise<string | null> {
    try {
      const res = await fetch(API.WEBHOOK(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: draft.name || "Default",
          ...(draft.events !== undefined && { events: draft.events }),
          ...(draft.url !== undefined && { url: draft.url, type: "auto" }),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        return data.error || "Failed to update webhook.";
      }
      setWebhooks((prev) =>
        prev.map((w) => (w.id === id ? { ...w, ...data } : w)),
      );
      setSuccess("Webhook updated.");
      return null;
    } catch {
      return "Failed to update webhook.";
    }
  }

  async function handleAddSchedule(options: ScheduleScanOptions) {
    setAddingSchedule(true);
    try {
      // Convert the local-time picker selections to UTC once, here, right
      // before sending -- everything downstream (the API, the worker's
      // next_run_at recomputation) works in UTC only. Day-of-week/
      // day-of-month are converted jointly with the hour since a late-night
      // local selection can land on a different UTC day.
      let preferredHourUtc = localHourToUtc(scheduleHourLocal);
      let preferredDayOfWeek = new Date().getDay();
      let preferredDayOfMonth = Math.min(new Date().getDate(), 28);
      if (scheduleFreq === "weekly") {
        const converted = localHourAndDowToUtc(
          scheduleHourLocal,
          scheduleDayOfWeekLocal,
        );
        preferredHourUtc = converted.hourUtc;
        preferredDayOfWeek = converted.dowUtc;
      } else if (scheduleFreq === "monthly") {
        const converted = localHourAndDomToUtc(
          scheduleHourLocal,
          scheduleDayOfMonthLocal,
        );
        preferredHourUtc = converted.hourUtc;
        preferredDayOfMonth = converted.domUtc;
      }

      const res = await fetch(API.SCHEDULES, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: scheduleUrl,
          frequency: scheduleFreq,
          preferredHourUtc,
          preferredDayOfWeek,
          preferredDayOfMonth,
          isPublic: options.isPublic,
          mode: options.mode,
          scanners: options.scanners,
          portScan: options.portScan,
          captureScreenshot: options.captureScreenshot,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        // 200 { schedule, existing: true } is a site already watched: nothing
        // was made, so no row is added and the picked options were not applied.
        // 201 answers the new row itself.
        if (!data.existing) setSchedules((prev) => [data, ...prev]);
        setScheduleUrl("");
        setQueryParams(
          {
            schedule: null,
            schedulePublic: null,
            scheduleMode: null,
            scheduleScanners: null,
            schedulePorts: null,
            scheduleScreenshot: null,
          },
          { replace: true },
        );
        setSuccess(
          data.existing
            ? "You already have an active schedule for this site. Its settings were not changed."
            : "Schedule created successfully.",
        );
      } else {
        setError(data.error || "Failed to create schedule.");
      }
    } catch {
      setError("Failed to create schedule.");
    }
    setAddingSchedule(false);
  }

  /** Save an edit to a recurring scan. Resolves to nothing when it worked, or
   *  to the message the edit dialog shows. */
  async function handleSaveScheduleEdit(
    id: number,
    patch: Record<string, unknown>,
  ): Promise<string | null> {
    try {
      const res = await fetch(API.SCHEDULES, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || "Failed to update schedule.";
      setSchedules((prev) =>
        prev.map((s) => (s.id === id ? { ...s, ...data } : s)),
      );
      setSuccess("Schedule updated.");
      return null;
    } catch {
      return "Failed to update schedule.";
    }
  }

  // "Never" for a key that has no timestamp yet (never rotated, never used)
  // isn't a date at all, so it stays a local wrapper around the shared
  // formatter rather than something formatDate itself should special-case.
  function formatDate(dateStr: string | null) {
    if (!dateStr) return "Never";
    return formatAbsoluteDate(dateStr);
  }

  // Waiting on the feature flags too, not just the account data. Every sub-tab
  // below is behind one, so drawing the strip first would mean drawing sections
  // this deployment may have turned off and then taking them away.
  if (loading || !configLoaded) {
    return <DeveloperTabSkeleton />;
  }

  const sectionCount = (id: DeveloperSection) => {
    if (id === "api-keys") return activeKeys.length;
    if (id === "webhooks") return webhooks.length;
    if (id === "schedules") return schedules.length;
    return 0;
  };

  // Every sub-tab turned off. The strip and its border would be an empty rule
  // across the panel, so say what happened instead. The parent hides the whole
  // Developer tab in this case, which makes this the direct-link path
  // (?tab=developer on a deployment that has all three off).
  if (sections.length === 0) {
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
      {/* Developer sub-tabs: API Keys / Webhooks / Scheduled Scans, each
          independently scannable instead of one long scroll. Only the ones
          this deployment has enabled: a section whose API answers 403 is a
          form that takes input and then refuses it. */}
      <div className="flex gap-0.5 border-b border-border/80 scroll-x-only scrollbar-hide -mx-1 px-1">
        {sections.map((section) => {
          const count = sectionCount(section.id);
          const isActive = activeSection === section.id;
          return (
            <button
              key={section.id}
              type="button"
              onClick={() => setDevSectionRaw(section.id)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex items-center gap-2 px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap border-b-2 -mb-px",
                isActive
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <section.icon className="h-4 w-4" aria-hidden="true" />
              {section.label}
              {count > 0 && (
                <span
                  className={cn(
                    "inline-flex items-center justify-center min-w-5 h-5 rounded-full px-1 text-[11px] font-medium tabular-nums",
                    isActive
                      ? "bg-primary/10 text-primary"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeSection === "api-keys" && (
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

      {activeSection === "webhooks" && (
        <WebhooksSection
          webhooks={webhooks}
          webhookEvents={webhookEvents}
          onWebhookEventsChange={setWebhookEvents}
          loadFailed={webhooksLoadFailed}
          onRetryLoad={onRetryWebhooks}
          webhookName={webhookName}
          onWebhookNameChange={setWebhookName}
          webhookUrl={webhookUrl}
          onWebhookUrlChange={setWebhookUrl}
          addingWebhook={addingWebhook}
          onAddWebhook={handleAddWebhook}
          testingWebhookId={testingWebhookId}
          onTestWebhook={handleTestWebhook}
          onRequestConfirm={requestConfirm}
          newlyCreatedWebhookSecret={newlyCreatedWebhookSecret}
          onDismissNewWebhookSecret={() => setNewlyCreatedWebhookSecret(null)}
          togglingWebhookId={togglingWebhookId}
          onToggleWebhookActive={handleToggleWebhookActive}
          onSaveWebhookEdit={handleSaveWebhookEdit}
          rotatingWebhookId={rotatingWebhookId}
          onRotateWebhookSecret={(webhook) =>
            requestConfirm({
              kind: "rotate-webhook-secret",
              id: webhook.id,
              label: webhook.name,
            })
          }
          openDeliveriesId={openDeliveriesId}
          onToggleDeliveries={handleToggleDeliveries}
          deliveries={deliveries}
          loadingDeliveries={loadingDeliveries}
          deliveriesError={deliveriesError}
          currentUserId={me?.userId ?? null}
          teams={teams}
          assigningTeamWebhookId={assigningWebhookTeamId}
          onAssignWebhookTeam={handleAssignWebhookTeam}
        />
      )}

      {activeSection === "domains" && (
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

      {activeSection === "schedules" && (
        <SchedulesSection
          schedules={schedules}
          scheduleUrl={scheduleUrl}
          onScheduleUrlChange={setScheduleUrl}
          scheduleFreq={scheduleFreq}
          onScheduleFreqChange={setScheduleFreq}
          scheduleHourLocal={scheduleHourLocal}
          onScheduleHourLocalChange={setScheduleHourLocal}
          scheduleDayOfWeekLocal={scheduleDayOfWeekLocal}
          onScheduleDayOfWeekLocalChange={setScheduleDayOfWeekLocal}
          scheduleDayOfMonthLocal={scheduleDayOfMonthLocal}
          onScheduleDayOfMonthLocalChange={setScheduleDayOfMonthLocal}
          addingSchedule={addingSchedule}
          onAddSchedule={handleAddSchedule}
          onSaveScheduleEdit={handleSaveScheduleEdit}
          loadFailed={schedulesLoadFailed}
          onRetryLoad={onRetrySchedules}
          onRequestConfirm={requestConfirm}
          scheduleTimestamp={scheduleTimestamp}
          userPlan={planKnown ? effectivePlan : null}
          onToggleSchedule={handleToggleSchedule}
          togglingScheduleId={togglingScheduleId}
          currentUserId={me?.userId ?? null}
          teams={teams}
          assigningTeamScheduleId={assigningScheduleTeamId}
          onAssignScheduleTeam={handleAssignScheduleTeam}
        />
      )}

      {/* Every rotate/revoke/delete above opens here instead of firing
          immediately: none of those actions can be undone once the
          request lands. */}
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
