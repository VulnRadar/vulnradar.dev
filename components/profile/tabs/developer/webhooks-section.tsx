"use client";

import { SiDiscord } from "react-icons/si";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/ui/utils";
import { formatDateTime } from "@/lib/ui/format-date";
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
} from "lucide-react";
import { useState } from "react";
import type { WebhookItem } from "@/components/profile/types";
import type { ConfirmAction, WebhookDelivery } from "./types";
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
import { WebhookPresets } from "./webhook-presets";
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
  { event: SCAN_COMPLETED_EVENT, label: "Every completed scan" },
  { event: SCAN_REGRESSED_EVENT, label: "Only new critical or high findings" },
] as const;

function eventsSummary(events: string[] | undefined): string {
  const set = new Set(events ?? WEBHOOK_EVENTS);
  if (set.has(SCAN_COMPLETED_EVENT) && set.has(SCAN_REGRESSED_EVENT)) {
    return "Every completed scan, plus new critical or high findings";
  }
  return set.has(SCAN_COMPLETED_EVENT)
    ? "Every completed scan"
    : "New critical or high findings only";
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
  return (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <legend className="mb-1 text-xs font-medium text-muted-foreground">
        Send this webhook
      </legend>
      {EVENT_CHOICES.map(({ event, label }) => (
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
            className="-my-1 py-1 text-sm font-normal"
          >
            {label}
          </Label>
        </div>
      ))}
      {value.length === 0 && (
        <p className="text-xs text-destructive">Pick at least one.</p>
      )}
    </fieldset>
  );
}

interface WebhooksSectionProps {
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
 * Webhooks sub-section of the Developer tab. Purely presentational: the
 * shell owns the form state and API calls so add/test/edit/pause/delete all
 * update the same webhooks list without this section needing its own copy
 * of it.
 */
/**
 * How a delivery attempt reads at a glance. A null status is not a failure
 * code, it is the absence of a response: DNS did not resolve, the connection
 * was refused, or the request timed out. Rendering that as "0" or lumping it
 * in with 500 hides the difference between "your endpoint is wrong" and
 * "your endpoint was not there".
 */
function deliveryTone(status: number | null): {
  label: string;
  className: string;
} {
  if (status === null) {
    return {
      label: "No response",
      className:
        "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20",
    };
  }
  if (status >= 200 && status < 300) {
    return {
      label: String(status),
      className: "bg-primary/10 text-primary border-primary/20",
    };
  }
  return {
    label: String(status),
    className: "bg-destructive/10 text-destructive border-destructive/20",
  };
}

export function WebhooksSection({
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
}: WebhooksSectionProps) {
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
    return teams.all.find((team) => team.id === teamId)?.name ?? "A team";
  }

  async function handleCopySecret() {
    if (!newlyCreatedWebhookSecret) return;
    const ok = await copySecretText(newlyCreatedWebhookSecret);
    if (ok) {
      setCopySecretError(null);
    } else {
      setCopySecretError(
        "Could not copy automatically. Select the secret text and copy it manually.",
      );
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Where results get posted
          </h2>
          <InfoHint label="About webhooks">
            <span className="block">
              Every delivery is signed so you can verify it actually came from
              us.
            </span>
            {teams.assignable.length > 0 && (
              <span className="mt-2 block">
                Hand one to a team and it fires on their scans too.
              </span>
            )}
          </InfoHint>
        </div>
        <p className="text-sm text-muted-foreground mt-0.5">
          Send finished scans to Discord, Slack, Microsoft Teams, or any
          endpoint that accepts JSON.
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
                Copy this signing secret now
              </p>
              <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                Every delivery to this webhook is signed with it (
                <code className="font-mono">X-VulnRadar-Signature</code>, HMAC
                SHA-256). It is not stored anywhere you can view it again: if
                you lose it, delete this webhook and create a new one.
              </p>
            </div>
          </div>

          <code className="block w-full rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground overflow-x-auto whitespace-pre">
            {newlyCreatedWebhookSecret}
          </code>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={handleCopySecret} className="gap-2">
              {copiedSecret ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
              {copiedSecret ? "Copied to clipboard" : "Copy secret"}
            </Button>
            <CopiedAnnouncement copied={copiedSecret} noun="signing secret" />
            <Button
              variant="ghost"
              className="ml-auto text-muted-foreground"
              onClick={onDismissNewWebhookSecret}
            >
              Done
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
                  Webhook name
                </Label>
                <Input
                  id="webhook-name"
                  placeholder="Name (e.g. Discord Alerts)"
                  value={webhookName}
                  onChange={(e) => onWebhookNameChange(e.target.value)}
                  className="bg-card h-10 w-full"
                />
              </div>
              <div className="flex-1 min-w-0">
                <Label htmlFor="webhook-url" className="sr-only">
                  Webhook URL
                </Label>
                <Input
                  id="webhook-url"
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
                <span className="ml-1.5">Add</span>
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
          {loadFailed ? (
            <div className="flex flex-col items-start gap-3">
              <InlineAlert tone="error">
                Your webhooks could not be loaded, so the list is not shown and
                nothing can be added until it is. They have not been removed.
              </InlineAlert>
              {onRetryLoad && (
                <Button variant="outline" size="sm" onClick={onRetryLoad}>
                  Retry
                </Button>
              )}
            </div>
          ) : webhooks.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2 max-w-prose leading-relaxed">
              Nothing is listening yet. Pick a service above, or paste any
              webhook URL and we detect Discord, Slack and Teams from it. Those
              three start with new critical or high findings only, so a schedule
              does not post every hour; tick the other box for every scan.
            </p>
          ) : (
            <div
              {...tourAnchor("webhooksList")}
              className="rounded-lg border border-border divide-y divide-border/60 overflow-hidden"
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

                const showingDeliveries = openDeliveriesId === wh.id;
                // What this URL is sent, not the stored type: a row saved as
                // discord on Discord's /slack or /github endpoint keeps that
                // type but receives Slack blocks or plain JSON.
                const format = deliveryFormat(wh.type, wh.url ?? "");

                return (
                  <div key={wh.id}>
                    <div
                      className={cn(
                        // The controls take their own line below sm. That
                        // cluster is shrink-0 and runs to about 160px (a switch
                        // plus three buttons), which left roughly 88px on a
                        // 320px screen for the webhook's name and its whole
                        // endpoint URL. w-full on the cluster rather than
                        // flex-col on the row, so the type glyph stays on the
                        // name's line instead of sitting alone above it.
                        "flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-muted/30",
                        !wh.active && "opacity-60",
                      )}
                    >
                      {format === "discord" ? (
                        <SiDiscord
                          aria-hidden="true"
                          className="h-4 w-4 text-[#5865F2] shrink-0"
                        />
                      ) : format === "slack" ? (
                        <svg
                          width="1em"
                          height="1em"
                          aria-hidden="true"
                          className="h-4 w-4 text-[#E01E5A] shrink-0"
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
                        <Globe className="h-4 w-4 text-primary shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="min-w-0 text-sm font-medium text-foreground truncate">
                            {wh.name}
                          </p>
                          <span
                            className={cn(
                              "inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider border shrink-0",
                              format === "discord"
                                ? "bg-[#5865F2]/10 text-[#5865F2] border-[#5865F2]/20"
                                : format === "slack"
                                  ? "bg-[#E01E5A]/10 text-[#E01E5A] border-[#E01E5A]/20"
                                  : format === "teams"
                                    ? cn(
                                        "bg-[#5B5FC7]/10 border-[#5B5FC7]/20",
                                        TEAMS_TEXT,
                                      )
                                    : "bg-muted text-muted-foreground border-border",
                            )}
                          >
                            {format}
                          </span>
                          {!wh.active && (
                            <span className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider border border-border bg-muted text-muted-foreground shrink-0">
                              {wh.paused_by_system
                                ? "Paused: failing"
                                : "Paused"}
                            </span>
                          )}
                          {/* Whose it is, not just that it is shared: the same
                              list holds webhooks a teammate created, and those
                              carry no controls beyond pause/test. */}
                          {wh.team_id != null && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/20 bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
                              <Users
                                className="h-2.5 w-2.5"
                                aria-hidden="true"
                              />
                              {teamLabel(wh.team_id)}
                            </span>
                          )}
                        </div>
                        <p
                          title={
                            wh.url ??
                            "The full address is visible to teammates who can manage this webhook."
                          }
                          className="text-xs text-muted-foreground truncate font-mono"
                        >
                          {wh.url ?? wh.url_host}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {eventsSummary(wh.events)}
                        </p>
                        {wh.paused_by_system && !wh.active ? (
                          <p className="text-xs text-[hsl(var(--warning))]">
                            Paused automatically after the endpoint failed{" "}
                            {FAILURE_PAUSE_THRESHOLD} deliveries in a row.
                            Resume it once the endpoint works again.
                          </p>
                        ) : (wh.consecutive_failures ?? 0) > 0 ? (
                          <p className="text-xs text-[hsl(var(--warning))]">
                            {wh.consecutive_failures === 1
                              ? "The last delivery failed."
                              : `The last ${wh.consecutive_failures} deliveries failed.`}{" "}
                            It pauses itself after {FAILURE_PAUSE_THRESHOLD} in
                            a row.
                          </p>
                        ) : null}
                      </div>
                      <div className="flex w-full flex-wrap items-center gap-1 sm:w-auto sm:shrink-0">
                        {/* Only the creator: PATCH /webhooks/[id] answers 403
                            to a teammate who sends teamId, even one whose role
                            lets them edit and pause the same webhook. */}
                        {teams.loaded &&
                          currentUserId !== null &&
                          wh.user_id === currentUserId && (
                            <TeamAssignSelect
                              className="mr-1"
                              teams={teams.assignable}
                              value={wh.team_id ?? null}
                              currentTeamName={
                                wh.team_id != null
                                  ? teamLabel(wh.team_id)
                                  : null
                              }
                              busy={assigningTeamWebhookId === wh.id}
                              label={`Team for ${wh.name}`}
                              description="Teammates' scans post to it too, and teammates whose role manages scans can pause, edit and test it."
                              onChange={(teamId) =>
                                onAssignWebhookTeam(wh.id, teamId)
                              }
                            />
                          )}
                        {isWritable && (
                          <Switch
                            checked={wh.active}
                            disabled={isToggling}
                            onCheckedChange={(checked) =>
                              onToggleWebhookActive(wh.id, checked)
                            }
                            aria-label={
                              wh.active
                                ? `Pause ${wh.name}`
                                : `Resume ${wh.name}`
                            }
                            title={
                              wh.active ? "Pause webhook" : "Resume webhook"
                            }
                            className="mr-1"
                          />
                        )}
                        {isWritable && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground"
                            onClick={() => setEditingWebhook(wh)}
                            title="Edit webhook"
                            aria-label={`Edit webhook ${wh.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {isWritable && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11 sm:h-7 sm:w-7 text-primary hover:text-primary hover:bg-primary/10"
                            disabled={testingWebhookId === wh.id}
                            onClick={() => onTestWebhook(wh.id)}
                            title="Send test webhook"
                            aria-label={`Send test webhook to ${wh.name}`}
                          >
                            {testingWebhookId === wh.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Send
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            )}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className={cn(
                            "h-11 w-11 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground",
                            showingDeliveries && "bg-muted text-foreground",
                          )}
                          onClick={() => onToggleDeliveries(wh.id)}
                          title="Recent deliveries"
                          aria-expanded={showingDeliveries}
                          aria-label={`${showingDeliveries ? "Hide" : "Show"} recent deliveries for ${wh.name}`}
                        >
                          <History className="h-3.5 w-3.5" />
                        </Button>
                        {isOwner && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground"
                            disabled={rotatingWebhookId === wh.id}
                            onClick={() => onRotateWebhookSecret(wh)}
                            title="Rotate signing secret"
                            aria-label={`Rotate the signing secret for ${wh.name}`}
                          >
                            {rotatingWebhookId === wh.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        )}
                        {isWritable && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11 sm:h-7 sm:w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                            onClick={() =>
                              onRequestConfirm({
                                kind: "delete-webhook",
                                id: wh.id,
                                label: wh.name,
                              })
                            }
                            title="Delete webhook"
                            aria-label={`Delete webhook ${wh.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Mounted for every row, empty until opened: a live region
                        that appears together with its content is often not
                        announced, so the container is there first and the
                        loading, error and result states change inside it. The
                        button that opens it never leaves the row. */}
                    <div
                      aria-live="polite"
                      aria-busy={showingDeliveries && loadingDeliveries}
                    >
                      {showingDeliveries && (
                        <div className="border-t border-border/60 bg-muted/20 px-4 py-3">
                          {loadingDeliveries ? (
                            <p className="flex items-center gap-2 text-sm text-muted-foreground">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Loading recent deliveries
                            </p>
                          ) : deliveriesError ? (
                            <p
                              role="alert"
                              className="text-sm text-destructive"
                            >
                              {deliveriesError}
                            </p>
                          ) : deliveries.length === 0 ? (
                            <p className="text-sm text-muted-foreground max-w-prose leading-relaxed">
                              Nothing has been delivered here yet. Finished
                              scans post automatically, or use the paper-plane
                              button to send a test.
                            </p>
                          ) : (
                            <>
                              <p className="text-xs text-muted-foreground mb-2">
                                Most recent first. We keep the last{" "}
                                {deliveries.length}{" "}
                                {deliveries.length === 1
                                  ? "attempt"
                                  : "attempts"}
                                .
                              </p>
                              {/* Its own scroller: a long log must not make the
                              page scroll sideways on a phone. */}
                              <div className="overflow-x-auto">
                                <ul className="min-w-[22rem] divide-y divide-border/50">
                                  {deliveries.map((d) => {
                                    const tone = deliveryTone(d.http_status);
                                    return (
                                      <li
                                        key={d.id}
                                        className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5"
                                      >
                                        <span
                                          className={cn(
                                            "inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
                                            tone.className,
                                          )}
                                        >
                                          {tone.label}
                                        </span>
                                        <span className="text-sm text-foreground">
                                          {d.event_type}
                                        </span>
                                        <time
                                          dateTime={d.attempted_at}
                                          className="text-xs text-muted-foreground"
                                        >
                                          {formatDateTime(d.attempted_at)}
                                        </time>
                                        {d.response_snippet && (
                                          <span
                                            title={d.response_snippet}
                                            className="w-full truncate font-mono text-xs text-muted-foreground"
                                          >
                                            {d.response_snippet}
                                          </span>
                                        )}
                                      </li>
                                    );
                                  })}
                                </ul>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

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
      title="Edit webhook"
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
          <Label htmlFor="edit-webhook-name">Name</Label>
          <Input
            id="edit-webhook-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Default"
            autoFocus
          />
        </div>
        {showUrl ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-webhook-url">URL</Label>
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
                ? "The saved address can no longer be read, so nothing is delivered. Enter it again to start deliveries."
                : "Discord, Slack and Teams URLs are detected from the address."}
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Only the person who created this webhook can change its address.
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
