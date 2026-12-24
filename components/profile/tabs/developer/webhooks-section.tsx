"use client";

import { SiDiscord } from "react-icons/si";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/ui/utils";
import {
  Plus,
  Send,
  Trash2,
  Globe,
  Loader2,
  Pencil,
  Check,
  KeyRound,
  Copy,
  History,
  RefreshCw,
  Users,
  MessagesSquare,
  MoreHorizontal,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { WebhookItem } from "@/components/profile/types";
import type { ConfirmAction, DevTranslator, WebhookDelivery } from "./types";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { TeamAssignSelect } from "@/components/shared/team-assign-select";
import type { AssignableTeamsResult } from "@/lib/hooks/use-assignable-teams";
import {
  useCopyFeedback,
  CopiedAnnouncement,
} from "@/components/shared/copy-feedback";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { EditDialog } from "@/components/shared/edit-dialog";
import {
  ActionMenu,
  type ActionMenuEntry,
} from "@/components/shared/action-menu";
import { useMediaQuery } from "@/components/shared/use-media-query";
import { WebhookPresets } from "./webhook-presets";
import { WebhookDeliveriesSheet } from "./webhook-deliveries-sheet";
import { maskWebhookDestination } from "./webhook-display";
import { Checkbox } from "@/components/ui/checkbox";
import { deliveryFormat } from "@/lib/webhooks/detect-type";
import {
  eventsForNewWebhook,
  FAILURE_PAUSE_THRESHOLD,
  SCAN_COMPLETED_EVENT,
  SCAN_REGRESSED_EVENT,
  WEBHOOK_EVENTS,
} from "@/lib/webhooks/events";
import { tourAnchor } from "@/lib/tour/anchors";

/**
 * A row of the webhook list as the API returns it. The event filter and the
 * failure streak arrive with every row but are not on the shared WebhookItem
 * yet, so they are declared here and optional: a list from before they existed
 * still renders.
 */
export type WebhookListItem = WebhookItem & {
  events?: string[];
  min_severity?: string | null;
  consecutive_failures?: number;
  last_failure_at?: string | null;
  paused_by_system?: boolean;
};

// Teams' brand purple holds 4.5:1 on the light card and not on the dark one,
// where its lighter brand tint does.
const TEAMS_TEXT = "text-[#5B5FC7] dark:text-[#7B83EB]";

/** What a webhook is sent, in the words the add form and the edit dialog use. */
const EVENT_CHOICES = [
  { event: SCAN_COMPLETED_EVENT, labelKey: "webhooks.eventEvery" },
  { event: SCAN_REGRESSED_EVENT, labelKey: "webhooks.eventRegressed" },
] as const;

function eventsSummary(events: string[] | undefined, t: DevTranslator): string {
  const set = new Set(events ?? WEBHOOK_EVENTS);
  if (set.has(SCAN_COMPLETED_EVENT) && set.has(SCAN_REGRESSED_EVENT)) {
    return t("webhooks.summaryBoth");
  }
  return set.has(SCAN_COMPLETED_EVENT)
    ? t("webhooks.summaryEvery")
    : t("webhooks.summaryRegressed");
}

/** The two scan events as checkboxes. Nothing ticked is not a webhook. */
function WebhookEventChoices({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: string[];
  onChange: (events: string[]) => void;
}) {
  const t = useTranslations("profileDeveloper");
  return (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <legend className="mb-1 text-xs font-medium text-muted-foreground">
        {t("webhooks.sendLegend")}
      </legend>
      {EVENT_CHOICES.map(({ event, labelKey }) => (
        <div key={event} className="flex items-center gap-2">
          <Checkbox
            id={`${idPrefix}-${event}`}
            checked={value.includes(event)}
            onCheckedChange={(checked) =>
              onChange(
                WEBHOOK_EVENTS.filter((e) =>
                  e === event ? checked === true : value.includes(e),
                ),
              )
            }
          />
          <Label
            htmlFor={`${idPrefix}-${event}`}
            className="-my-1.5 py-1.5 text-sm font-normal"
          >
            {t(labelKey)}
          </Label>
        </div>
      ))}
      {value.length === 0 && (
        <p className="text-xs text-destructive">{t("webhooks.pickOne")}</p>
      )}
    </fieldset>
  );
}

export interface WebhooksSectionProps {
  webhooks: WebhookListItem[];
  /** The events ticked in the add form, or null while they have not been
   *  touched and the default for the pasted address applies. */
  webhookEvents: string[] | null;
  onWebhookEventsChange: (events: string[]) => void;
  /** The webhooks request failed. An empty list then means "unknown", so the
   *  list is replaced by this notice and nothing can be added on top of it. */
  loadFailed?: boolean;
  onRetryLoad?: () => void;
  webhookName: string;
  onWebhookNameChange: (value: string) => void;
  webhookUrl: string;
  onWebhookUrlChange: (value: string) => void;
  addingWebhook: boolean;
  onAddWebhook: () => void;
  testingWebhookId: number | null;
  onTestWebhook: (id: number) => void;
  onRequestConfirm: (action: ConfirmAction) => void;
  /** The secret is only ever returned by the create response -- shown once
   *  here, then never displayed again (not even to the owner). */
  newlyCreatedWebhookSecret: string | null;
  onDismissNewWebhookSecret: () => void;
  togglingWebhookId: number | null;
  onToggleWebhookActive: (id: number, nextActive: boolean) => void;
  /** Resolves to null when the webhook was updated, otherwise the reason it
   *  was not, which the edit dialog shows without closing. */
  onSaveWebhookEdit: (
    id: number,
    draft: WebhookEditDraft,
  ) => Promise<string | null>;
  rotatingWebhookId: number | null;
  /** The secret is shown once, in the panel above, exactly as on create. */
  onRotateWebhookSecret: (webhook: WebhookItem) => void;
  openDeliveriesId: number | null;
  onToggleDeliveries: (id: number) => void;
  deliveries: WebhookDelivery[];
  loadingDeliveries: boolean;
  deliveriesError: string | null;
  /** Session user id, or null while /auth/me is in flight. The list mixes the
   *  caller's own webhooks with ones a teammate shared, and only the creator
   *  may change a webhook's team. */
  currentUserId: number | null;
  /** The caller's teams, split into the ones they may assign to and the ones
   *  they merely belong to. Nothing team-shaped is drawn until it is loaded,
   *  so the picker does not appear a beat after the row it belongs to. */
  teams: AssignableTeamsResult;
  assigningTeamWebhookId: number | null;
  onAssignWebhookTeam: (
    id: number,
    teamId: number | null,
  ) => Promise<string | null>;
}

/**
 * The Alerts page's webhooks panel. Purely presentational: useWebhooksManager
 * owns the form state and API calls so add/test/edit/pause/delete all
 * update the same webhooks list without this section needing its own copy
 * of it.
 */
export function WebhooksSection({
  loadingRows,
  webhooks,
  webhookEvents,
  onWebhookEventsChange,
  loadFailed = false,
  onRetryLoad,
  webhookName,
  onWebhookNameChange,
  webhookUrl,
  onWebhookUrlChange,
  addingWebhook,
  onAddWebhook,
  testingWebhookId,
  onTestWebhook,
  onRequestConfirm,
  newlyCreatedWebhookSecret,
  onDismissNewWebhookSecret,
  togglingWebhookId,
  onToggleWebhookActive,
  onSaveWebhookEdit,
  rotatingWebhookId,
  onRotateWebhookSecret,
  openDeliveriesId,
  onToggleDeliveries,
  deliveries,
  loadingDeliveries,
  deliveriesError,
  currentUserId,
  teams,
  assigningTeamWebhookId,
  onAssignWebhookTeam,
}: WebhooksSectionProps & {
  /** The loading picture's rows, drawn where the list goes. */
  loadingRows?: ReactNode;
}) {
  const t = useTranslations("profileDeveloper");
  // From sm up the everyday actions are buttons; the More menu keeps the rest.
  const wide = useMediaQuery("(min-width: 640px)");
  const { copied: copiedSecret, copy: copySecretText } = useCopyFeedback();
  const [copySecretError, setCopySecretError] = useState<string | null>(null);
  const newEvents = eventsForNewWebhook(webhookEvents ?? null, webhookUrl);
  const [editingWebhook, setEditingWebhook] = useState<WebhookItem | null>(
    null,
  );
  // Looked up again on every render, so the dialog shows the saved row and
  // closes by itself if the webhook is deleted or refetched out of the list.
  const editTarget = editingWebhook
    ? (webhooks.find((w) => w.id === editingWebhook.id) ?? null)
    : null;

  function teamLabel(teamId: number) {
    return (
      teams.all.find((team) => team.id === teamId)?.name ?? t("webhooks.aTeam")
    );
  }

  async function handleCopySecret() {
    if (!newlyCreatedWebhookSecret) return;
    const ok = await copySecretText(newlyCreatedWebhookSecret);
    if (ok) {
      setCopySecretError(null);
    } else {
      setCopySecretError(t("webhooks.copyFailed"));
    }
  }

  return (
    <section data-skeleton-section="webhooks" className="flex flex-col gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("webhooks.heading")}
          </h2>
          <InfoHint label={t("webhooks.hintLabel")}>
            <span className="block">{t("webhooks.hintSigned")}</span>
            {teams.assignable.length > 0 && (
              <span className="mt-2 block">{t("webhooks.hintTeam")}</span>
            )}
          </InfoHint>
        </div>
        <p className="text-sm text-muted-foreground mt-0.5">
          {t("webhooks.intro")}
        </p>
      </div>

      {/* The one and only sighting of a new webhook's signing secret. */}
      {newlyCreatedWebhookSecret && (
        <div className="rounded-xl border border-primary/40 bg-primary/5 p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <LeadingIcon
              icon={KeyRound}
              line="relaxed"
              className="text-primary"
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">
                {t("webhooks.secretTitle")}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                {t.rich("webhooks.secretBody", {
                  code: (chunks) => <code className="font-mono">{chunks}</code>,
                })}
              </p>
            </div>
          </div>

          <code className="block w-full rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground overflow-x-auto whitespace-pre">
            {newlyCreatedWebhookSecret}
          </code>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={handleCopySecret}
              className="w-full gap-2 sm:w-auto"
            >
              {copiedSecret ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
              {copiedSecret ? t("webhooks.copied") : t("webhooks.copySecret")}
            </Button>
            <CopiedAnnouncement
              copied={copiedSecret}
              noun={t("webhooks.secretNoun")}
            />
            <Button
              variant="ghost"
              className="ml-auto text-muted-foreground"
              onClick={onDismissNewWebhookSecret}
            >
              {t("webhooks.done")}
            </Button>
          </div>
          {copySecretError && (
            <InlineAlert tone="error">{copySecretError}</InlineAlert>
          )}
        </div>
      )}

      <Card className="border-border/50 bg-card/50">
        <CardContent className="pt-6 space-y-4">
          {/* A preset that creates a webhook refetches the list through the
              same callback the failed-load Retry uses. */}
          <WebhookPresets disabled={loadFailed} onCreated={onRetryLoad} />

          {/* Add webhook form */}
          <div
            {...tourAnchor("webhooksForm")}
            className="flex flex-col gap-3 p-4 rounded-lg border border-border bg-secondary/30"
          >
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="sm:w-44">
                <Label htmlFor="webhook-name" className="sr-only">
                  {t("webhooks.nameLabel")}
                </Label>
                <Input
                  id="webhook-name"
                  placeholder={t("webhooks.namePlaceholder")}
                  value={webhookName}
                  onChange={(e) => onWebhookNameChange(e.target.value)}
                  className="bg-card h-10 w-full"
                />
              </div>
              <div className="flex-1 min-w-0">
                <Label htmlFor="webhook-url" className="sr-only">
                  {t("webhooks.urlLabel")}
                </Label>
                <Input
                  id="webhook-url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="https://discord.com/api/webhooks/..."
                  value={webhookUrl}
                  onChange={(e) => onWebhookUrlChange(e.target.value)}
                  className="bg-card h-10 w-full"
                />
              </div>
              <Button
                disabled={
                  !webhookUrl ||
                  addingWebhook ||
                  loadFailed ||
                  newEvents.length === 0
                }
                onClick={onAddWebhook}
                className="shrink-0"
              >
                {addingWebhook ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                <span className="ml-1.5">{t("webhooks.add")}</span>
              </Button>
            </div>
            <WebhookEventChoices
              idPrefix="new-webhook-event"
              value={newEvents}
              onChange={onWebhookEventsChange}
            />
          </div>

          {/* Webhook list. A failed load is its own state: an empty list reads
              as "nothing is listening", and the person may create a duplicate
              of a webhook that is still there. */}
          {loadingRows ? (
            loadingRows
          ) : loadFailed ? (
            <div className="flex flex-col items-start gap-3">
              <InlineAlert tone="error">{t("webhooks.loadFailed")}</InlineAlert>
              {onRetryLoad && (
                <Button variant="outline" size="sm" onClick={onRetryLoad}>
                  {t("retry")}
                </Button>
              )}
            </div>
          ) : webhooks.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2 max-w-prose leading-relaxed">
              {t("webhooks.empty")}
            </p>
          ) : (
            <ul
              {...tourAnchor("webhooksList")}
              className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border"
            >
              {webhooks.map((wh) => {
                const isToggling = togglingWebhookId === wh.id;

                // Who may do what, mirroring what the server will actually
                // accept. This list mixes the caller's own webhooks with ones
                // a teammate shared into a team, and every write control was
                // drawn on all of them: a viewer-role co-member was offered
                // pause, edit, test, rotate and delete, and got a 403 from
                // each. A button that always fails is worse than no button.
                //
                // isOwner: the creator. isWritable: the creator, or a
                // co-member whose team role grants manage_scans, which is
                // exactly what getTeamResourceAccess checks for canWrite and
                // what teams.assignable mirrors on the client. Rotate and the
                // team picker stay owner-only, because the rotate route is
                // scoped `AND user_id = $2` and answers 404 to anyone else.
                //
                // Nothing is hidden while teams are still loading: until then
                // only ownership is known, which is the conservative half.
                //
                // A null URL is the server saying the caller cannot write, so
                // it overrides the role: the creator of a webhook being a
                // super admin makes it read-only to every teammate's role.
                const isOwner =
                  currentUserId !== null && wh.user_id === currentUserId;
                const isWritable =
                  wh.url !== null &&
                  (isOwner ||
                    (wh.team_id != null &&
                      teams.assignable.some((t) => t.id === wh.team_id)));

                // What this URL is sent, not the stored type: a row saved as
                // discord on Discord's /slack or /github endpoint keeps that
                // type but receives Slack blocks or plain JSON.
                const format = deliveryFormat(wh.type, wh.url ?? "");
                const pausedByFailures = wh.paused_by_system && !wh.active;
                const testing = testingWebhookId === wh.id;

                // One More menu per card. From sm up the three everyday
                // actions are buttons beside it, so the menu keeps only what
                // is rare or destructive; below sm they all live in it, which
                // is what keeps a 320px card to one row of controls.
                const menuItems: ActionMenuEntry[] = [
                  {
                    key: "edit",
                    label: t("webhooks.edit"),
                    icon: Pencil,
                    onSelect: () => setEditingWebhook(wh),
                    hidden: !isWritable || wide,
                  },
                  {
                    key: "test",
                    label: testing
                      ? t("webhooks.sendingTest")
                      : t("webhooks.sendTest"),
                    icon: Send,
                    onSelect: () => onTestWebhook(wh.id),
                    disabled: testing,
                    hidden: !isWritable || wide,
                  },
                  {
                    key: "deliveries",
                    label: t("webhooks.deliveries"),
                    icon: History,
                    onSelect: () => onToggleDeliveries(wh.id),
                    hidden: wide,
                  },
                  {
                    key: "rotate",
                    label: t("webhooks.rotateSecret"),
                    icon: RefreshCw,
                    onSelect: () => onRotateWebhookSecret(wh),
                    disabled: rotatingWebhookId === wh.id,
                    hidden: !isOwner,
                  },
                  { separator: true },
                  {
                    key: "delete",
                    label: t("webhooks.delete"),
                    icon: Trash2,
                    danger: true,
                    onSelect: () =>
                      onRequestConfirm({
                        kind: "delete-webhook",
                        id: wh.id,
                        label: wh.name,
                      }),
                    hidden: !isWritable,
                  },
                ];

                return (
                  <li
                    key={wh.id}
                    data-webhook-card={wh.id}
                    className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-muted/30 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4"
                  >
                    <div
                      className={cn(
                        "flex min-w-0 flex-col gap-1.5",
                        !wh.active && "opacity-70",
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {format === "discord" ? (
                          <SiDiscord
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0 text-[#5865F2]"
                          />
                        ) : format === "slack" ? (
                          <svg
                            width="1em"
                            height="1em"
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0 text-[#E01E5A]"
                            viewBox="0 0 24 24"
                            fill="currentColor"
                          >
                            <path d="M5.042 15.165a2.528 2.528 0 01-2.52 2.523A2.528 2.528 0 010 15.165a2.527 2.527 0 012.522-2.52h2.52v2.52zm1.271 0a2.527 2.527 0 012.521-2.52 2.527 2.527 0 012.521 2.52v6.313A2.528 2.528 0 018.834 24a2.528 2.528 0 01-2.521-2.522v-6.313zM8.834 5.042a2.528 2.528 0 01-2.521-2.52A2.528 2.528 0 018.834 0a2.528 2.528 0 012.521 2.522v2.52H8.834zm0 1.271a2.528 2.528 0 012.521 2.521 2.528 2.528 0 01-2.521 2.521H2.522A2.528 2.528 0 010 8.834a2.528 2.528 0 012.522-2.521h6.312zm10.122 2.521a2.528 2.528 0 012.522-2.521A2.528 2.528 0 0124 8.834a2.528 2.528 0 01-2.522 2.521h-2.522V8.834zm-1.268 0a2.528 2.528 0 01-2.523 2.521 2.527 2.527 0 01-2.52-2.521V2.522A2.527 2.527 0 0115.165 0a2.528 2.528 0 012.523 2.522v6.312zm-2.523 10.122a2.528 2.528 0 012.523 2.522A2.528 2.528 0 0115.165 24a2.527 2.527 0 01-2.52-2.522v-2.522h2.52zm0-1.268a2.527 2.527 0 01-2.52-2.523 2.526 2.526 0 012.52-2.52h6.313A2.527 2.527 0 0124 15.165a2.528 2.528 0 01-2.522 2.523h-6.313z" />
                          </svg>
                        ) : format === "teams" ? (
                          <MessagesSquare
                            aria-hidden="true"
                            className={cn("h-4 w-4 shrink-0", TEAMS_TEXT)}
                          />
                        ) : (
                          <Globe
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0 text-primary"
                          />
                        )}
                        <p className="min-w-0 truncate text-sm font-medium text-foreground">
                          {wh.name}
                        </p>
                        <span
                          className={cn(
                            "inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
                            format === "discord"
                              ? "border-[#5865F2]/20 bg-[#5865F2]/10 text-[#5865F2]"
                              : format === "slack"
                                ? "border-[#E01E5A]/20 bg-[#E01E5A]/10 text-[#E01E5A]"
                                : format === "teams"
                                  ? cn(
                                      "border-[#5B5FC7]/20 bg-[#5B5FC7]/10",
                                      TEAMS_TEXT,
                                    )
                                  : "border-border bg-muted text-muted-foreground",
                          )}
                        >
                          {format}
                        </span>
                        {/* Whose it is, not just that it is shared: the same
                            list holds webhooks a teammate created, and those
                            carry no controls beyond pause and test. */}
                        {wh.team_id != null && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/20 bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
                            <Users className="h-2.5 w-2.5" aria-hidden="true" />
                            {teamLabel(wh.team_id)}
                          </span>
                        )}
                      </div>
                      {/* Scheme and host only. The path of a Discord or Slack
                          address is the credential, so it is not on the card. */}
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {maskWebhookDestination(wh.url, wh.url_host, t)}
                      </p>
                      <p className="text-sm text-foreground">
                        {eventsSummary(wh.events, t)}
                      </p>
                      {!pausedByFailures &&
                        (wh.consecutive_failures ?? 0) > 0 && (
                          <p className="text-xs text-[hsl(var(--warning))]">
                            {t("webhooks.lastFailed", {
                              count: wh.consecutive_failures ?? 0,
                              threshold: FAILURE_PAUSE_THRESHOLD,
                            })}
                          </p>
                        )}
                    </div>

                    <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-2 sm:w-auto sm:shrink-0 sm:justify-end">
                      {/* Only the creator: PATCH /webhooks/[id] answers 403 to a
                          teammate who sends teamId, even one whose role lets
                          them edit and pause the same webhook. */}
                      {teams.loaded &&
                        currentUserId !== null &&
                        wh.user_id === currentUserId && (
                          <TeamAssignSelect
                            className="mr-1"
                            teams={teams.assignable}
                            value={wh.team_id ?? null}
                            currentTeamName={
                              wh.team_id != null ? teamLabel(wh.team_id) : null
                            }
                            busy={assigningTeamWebhookId === wh.id}
                            label={t("webhooks.teamFor", { name: wh.name })}
                            description={t("webhooks.teamDescription")}
                            onChange={(teamId) =>
                              onAssignWebhookTeam(wh.id, teamId)
                            }
                          />
                        )}
                      {/* A labelled switch: On or Off is written next to it, so
                          the state never rests on a thumb position alone. It
                          applies at once and flips straight back, so it asks
                          nothing. */}
                      {isWritable ? (
                        <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-foreground sm:min-h-8">
                          <Switch
                            checked={wh.active}
                            disabled={isToggling}
                            onCheckedChange={(checked) =>
                              onToggleWebhookActive(wh.id, checked)
                            }
                            aria-label={t(
                              wh.active
                                ? "webhooks.switchOnAria"
                                : "webhooks.switchOffAria",
                              { name: wh.name },
                            )}
                          />
                          <span aria-hidden className="min-w-6">
                            {wh.active ? t("webhooks.on") : t("webhooks.off")}
                          </span>
                        </label>
                      ) : (
                        <span className="text-sm font-medium text-muted-foreground">
                          {wh.active ? t("webhooks.on") : t("webhooks.off")}
                        </span>
                      )}
                      {isWritable && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="hidden sm:inline-flex"
                          disabled={testing}
                          onClick={() => onTestWebhook(wh.id)}
                          aria-label={t("webhooks.sendTestAria", {
                            name: wh.name,
                          })}
                        >
                          {testing ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Send className="h-4 w-4" aria-hidden="true" />
                          )}
                          {t("webhooks.sendTest")}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="hidden sm:inline-flex"
                        onClick={() => onToggleDeliveries(wh.id)}
                        title={t("webhooks.recentDeliveries")}
                        aria-label={t("webhooks.deliveriesAria", {
                          name: wh.name,
                        })}
                      >
                        <History className="h-4 w-4" aria-hidden="true" />
                        {t("webhooks.deliveries")}
                      </Button>
                      {isWritable && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="hidden sm:inline-flex"
                          onClick={() => setEditingWebhook(wh)}
                          aria-label={t("webhooks.editAria", { name: wh.name })}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                          {t("webhooks.edit")}
                        </Button>
                      )}
                      <ActionMenu
                        label={wh.name}
                        items={menuItems}
                        trigger={
                          <Button
                            variant="ghost"
                            size="icon"
                            className="ml-auto h-11 w-11 text-muted-foreground hover:text-foreground sm:ml-0 sm:h-8 sm:w-8"
                            aria-label={t("webhooks.moreActionsFor", {
                              name: wh.name,
                            })}
                          >
                            <MoreHorizontal
                              className="h-4 w-4"
                              aria-hidden="true"
                            />
                          </Button>
                        }
                      />
                    </div>

                    {pausedByFailures && (
                      <InlineAlert
                        tone="warning"
                        title={t("webhooks.pausedTitle", {
                          threshold: FAILURE_PAUSE_THRESHOLD,
                        })}
                        className="sm:w-full"
                      >
                        <span className="block">
                          {t("webhooks.pausedBody", {
                            threshold: FAILURE_PAUSE_THRESHOLD,
                          })}
                        </span>
                        {isWritable && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-2 h-11 w-full bg-transparent sm:h-8 sm:w-auto"
                            disabled={isToggling}
                            onClick={() => onToggleWebhookActive(wh.id, true)}
                          >
                            {t("webhooks.resume")}
                          </Button>
                        )}
                      </InlineAlert>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* One sheet for whichever webhook's log is open. */}
      <WebhookDeliveriesSheet
        open={openDeliveriesId !== null}
        onOpenChange={(open) => {
          if (!open && openDeliveriesId !== null) {
            onToggleDeliveries(openDeliveriesId);
          }
        }}
        webhookName={
          webhooks.find((w) => w.id === openDeliveriesId)?.name ??
          t("webhooks.fallbackName")
        }
        deliveries={deliveries}
        loading={loadingDeliveries}
        error={deliveriesError}
      />

      {editTarget && (
        <WebhookEditDialog
          webhook={editTarget}
          canEditUrl={
            currentUserId !== null && editTarget.user_id === currentUserId
          }
          onSave={onSaveWebhookEdit}
          onClose={() => setEditingWebhook(null)}
        />
      )}
    </section>
  );
}

/**
 * What the edit dialog's Save can do for a draft. Compared after trimming, so
 * a stray space is neither a change nor a reason to ask before discarding.
 */
export function webhookEditState(
  webhook: Pick<WebhookItem, "name" | "url"> & { events?: string[] },
  draft: WebhookEditDraft,
): { dirty: boolean; canSave: boolean } {
  const url = draft.url?.trim();
  const changed =
    draft.name.trim() !== webhook.name ||
    (url !== undefined && url !== webhook.url) ||
    draft.events !== undefined;
  return {
    dirty: changed,
    canSave: changed && url !== "" && draft.events?.length !== 0,
  };
}

/**
 * What the edit dialog hands to its save. `url` is absent for someone who may
 * not change the address, and `events` only when the ticked boxes differ from
 * the saved ones, so a rename sends nothing it did not change.
 */
export interface WebhookEditDraft {
  name: string;
  url?: string;
  events?: string[];
}

function sameEvents(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((e) => b.includes(e));
}

/**
 * Rename a webhook or, for its creator, point it at another address. Mounted
 * only while it is open, so every opening starts from the saved values and a
 * refetch of the list cannot overwrite what is half typed.
 *
 * Without `canEditUrl` the draft has no url key at all, because PATCH refuses
 * a teammate who sends one even unchanged. The creator sees a null URL when
 * the stored address no longer opens under the server's key, and saving the
 * address again is the only way to recover it, so the field is still offered,
 * empty. An empty field over a null URL sends no url key, so a rename alone
 * still saves.
 */
export function WebhookEditDialog({
  webhook,
  canEditUrl,
  onSave,
  onClose,
}: {
  webhook: WebhookListItem;
  canEditUrl: boolean;
  onSave: (id: number, draft: WebhookEditDraft) => Promise<string | null>;
  onClose: () => void;
}) {
  const t = useTranslations("profileDeveloper");
  const [name, setName] = useState(webhook.name);
  const [url, setUrl] = useState(webhook.url ?? "");
  const savedEvents = webhook.events ?? WEBHOOK_EVENTS;
  const [events, setEvents] = useState<string[]>([...savedEvents]);
  const showUrl = canEditUrl;
  const unreadable = webhook.url === null;
  const urlDraft =
    showUrl && !(unreadable && url.trim() === "") ? { url: url.trim() } : {};
  const eventsDraft = sameEvents(events, savedEvents) ? {} : { events };
  const { dirty, canSave } = webhookEditState(webhook, {
    name,
    ...urlDraft,
    ...eventsDraft,
  });

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("webhooks.editTitle")}
      size="md"
      dirty={dirty}
      canSave={canSave}
      onSave={() =>
        onSave(webhook.id, { name: name.trim(), ...urlDraft, ...eventsDraft })
      }
    >
      {/* EditDialog's fieldset adds no spacing of its own, so the two fields
          carry the gap between them. */}
      <div className="grid gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="edit-webhook-name">{t("webhooks.editName")}</Label>
          <Input
            id="edit-webhook-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("webhooks.defaultName")}
            autoFocus
          />
        </div>
        {showUrl ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-webhook-url">{t("webhooks.editUrl")}</Label>
            <Input
              id="edit-webhook-url"
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              aria-describedby="edit-webhook-url-hint"
            />
            <p
              id="edit-webhook-url-hint"
              className="text-xs text-muted-foreground"
            >
              {unreadable
                ? t("webhooks.editUnreadable")
                : t("webhooks.editDetected")}
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("webhooks.editOwnerOnly")}
          </p>
        )}
        <WebhookEventChoices
          idPrefix="edit-webhook-event"
          value={events}
          onChange={setEvents}
        />
      </div>
    </EditDialog>
  );
}
