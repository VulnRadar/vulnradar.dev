"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EditDialog } from "@/components/shared/edit-dialog";
import { InlineAlert } from "@/components/shared/inline-alert";
import { API } from "@/lib/config/client-constants";
import { useQueryParam } from "@/lib/ui/url-state";
import { statusReason } from "./failure-reason";
import type { DevTranslator } from "./types";
import { isDiscordHost } from "@/lib/net/discord-webhook";
import {
  detectWebhookType,
  type WebhookType,
} from "@/lib/webhooks/detect-type";
import { SCAN_REGRESSED_EVENT } from "@/lib/webhooks/events";

/**
 * One-click setup for the three chat services. Most people who want alerts in
 * a channel do not know where that service hands out a webhook URL, so each
 * preset says where, takes only that service's URLs, and proves the result
 * with a test message before calling it done.
 *
 * ?preset=slack|discord|teams on /alerts opens
 * that dialog on load, so other pages can link straight to it.
 */

interface WebhookPreset {
  /** The service's own name, the same in every language. */
  label: string;
  type: WebhookType;
  placeholder: string;
}

/**
 * The steps and the wrong-URL line are sentences, so they live in the catalog
 * as `presets.<id>.step1` to `step3` and `presets.<id>.wrongUrl`.
 */
export const WEBHOOK_PRESETS = {
  slack: {
    label: "Slack",
    type: "slack",
    placeholder: "https://hooks.slack.com/services/...",
  },
  discord: {
    label: "Discord",
    type: "discord",
    placeholder: "https://discord.com/api/webhooks/...",
  },
  teams: {
    label: "Microsoft Teams",
    type: "teams",
    placeholder: "https://...logic.azure.com/workflows/...",
  },
} as const satisfies Record<string, WebhookPreset>;

const PRESET_STEPS = [1, 2, 3] as const;

export type WebhookPresetId = keyof typeof WEBHOOK_PRESETS;

const PRESET_IDS = Object.keys(WEBHOOK_PRESETS) as WebhookPresetId[];

/** The preset a ?preset= value names, or null for anything else. */
export function presetFromParam(
  raw: string | null | undefined,
): WebhookPresetId | null {
  return PRESET_IDS.find((id) => id === raw) ?? null;
}

/** Whether a URL belongs to the preset's service, by the same rule delivery uses. */
export function presetAcceptsUrl(id: WebhookPresetId, url: string): boolean {
  const trimmed = url.trim();
  if (detectWebhookType(trimmed) !== WEBHOOK_PRESETS[id].type) return false;
  // Discord's /slack endpoint reads Slack's format but posts into Discord.
  return id !== "slack" || !isDiscordHost(new URL(trimmed).hostname);
}

export function presetDefaultName(
  id: WebhookPresetId,
  t: DevTranslator,
): string {
  return t("presets.defaultName", { service: WEBHOOK_PRESETS[id].label });
}

/** What a channel gets: new critical or high findings, not every scan. */
export const PRESET_EVENTS = [SCAN_REGRESSED_EVENT];

async function sendJson(
  url: string,
  method: string,
  body: unknown,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}

/**
 * Create the webhook, or update the one an earlier attempt created, then send
 * the test message. `id` comes back whenever the webhook exists, even when the
 * test failed, so fixing the URL and saving again updates it rather than
 * adding a second one.
 */
export async function savePreset(
  preset: WebhookPresetId,
  draft: { name: string; url: string },
  savedId: number | null,
  t: DevTranslator,
): Promise<{ id: number | null; error: string | null }> {
  const fields = {
    url: draft.url.trim(),
    name: draft.name.trim() || presetDefaultName(preset, t),
    type: WEBHOOK_PRESETS[preset].type,
  };
  let id = savedId;
  try {
    const saved =
      id === null
        ? await sendJson(API.WEBHOOKS, "POST", {
            ...fields,
            events: PRESET_EVENTS,
          })
        : await sendJson(API.WEBHOOK(id), "PATCH", fields);
    if (!saved.ok) {
      return {
        id,
        error: statusReason(saved.status, t) ?? t("presets.notSaved"),
      };
    }
    if (id === null && typeof saved.data.id === "number") id = saved.data.id;
  } catch {
    return { id, error: t("presets.unreachable") };
  }
  if (id === null) return { id, error: t("presets.notSaved") };

  try {
    const test = await sendJson(API.WEBHOOKS, "PATCH", { id });
    if (!test.ok || test.data.success !== true) {
      return { id, error: t("presets.testNotDelivered") };
    }
  } catch {
    return { id, error: t("presets.testNotSent") };
  }
  return { id, error: null };
}

function PresetDialog({
  preset,
  onClose,
  onCreated,
  onDelivered,
}: {
  preset: WebhookPresetId;
  onClose: () => void;
  onCreated?: () => void;
  onDelivered: (message: string) => void;
}) {
  const t = useTranslations("profileDeveloper");
  const { label, placeholder } = WEBHOOK_PRESETS[preset];
  const [name, setName] = useState(presetDefaultName(preset, t));
  const [url, setUrl] = useState("");
  const [savedId, setSavedId] = useState<number | null>(null);
  const urlOk = presetAcceptsUrl(preset, url);
  const showWrongUrl = url.trim() !== "" && !urlOk;

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("presets.dialogTitle", { service: label })}
      description={t("presets.dialogBody")}
      saveLabel={t("presets.save")}
      savingLabel={t("presets.saving")}
      // Once the webhook exists, closing throws nothing away.
      dirty={savedId === null && url.trim() !== ""}
      canSave={urlOk}
      onSave={async () => {
        const result = await savePreset(preset, { name, url }, savedId, t);
        // Also after a re-save, which may have changed the URL or name the
        // list shows.
        if (result.id !== null) {
          setSavedId(result.id);
          onCreated?.();
        }
        if (result.error) return result.error;
        onDelivered(t("presets.delivered", { service: label }));
      }}
    >
      <div className="grid gap-4">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          {PRESET_STEPS.map((step) => (
            <li key={step}>{t(`presets.${preset}.step${step}`)}</li>
          ))}
        </ol>
        <div className="flex flex-col gap-2">
          <Label htmlFor="preset-webhook-url">{t("presets.urlLabel")}</Label>
          <Input
            id="preset-webhook-url"
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={placeholder}
            aria-invalid={showWrongUrl}
            aria-describedby={
              showWrongUrl ? "preset-webhook-url-error" : undefined
            }
            autoFocus
          />
          {showWrongUrl && (
            <p
              id="preset-webhook-url-error"
              className="text-xs text-destructive"
            >
              {t(`presets.${preset}.wrongUrl`)}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="preset-webhook-name">{t("presets.nameLabel")}</Label>
          <Input
            id="preset-webhook-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
      </div>
    </EditDialog>
  );
}

export function WebhookPresets({
  disabled = false,
  onCreated,
}: {
  /** The list did not load, so nothing may be added on top of it. */
  disabled?: boolean;
  /** A preset created or changed a webhook, so the list should be fetched again. */
  onCreated?: () => void;
}) {
  const t = useTranslations("profileDeveloper");
  const [presetParam, setPresetParam] = useQueryParam<string>("preset", "");
  const open = disabled ? null : presetFromParam(presetParam);
  const [delivered, setDelivered] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted-foreground">{t("presets.setUp")}</p>
        {PRESET_IDS.map((id) => (
          <Button
            key={id}
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => {
              setDelivered(null);
              setPresetParam(id);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {WEBHOOK_PRESETS[id].label}
          </Button>
        ))}
      </div>
      {delivered && <InlineAlert tone="success">{delivered}</InlineAlert>}
      {open && (
        <PresetDialog
          key={open}
          preset={open}
          onClose={() => setPresetParam(null)}
          onCreated={onCreated}
          onDelivered={setDelivered}
        />
      )}
    </div>
  );
}
