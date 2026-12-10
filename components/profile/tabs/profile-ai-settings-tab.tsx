"use client";

import { useState, useEffect, useRef, type Ref, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { clearAiInfoCache } from "@/components/shared/ai-info";
import { EditDialog } from "@/components/shared/edit-dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/ui/utils";
import { API, APP_NAME } from "@/lib/config/client-constants";
import { AI_MODEL_CATALOG, getModelSpec } from "@/lib/ai/model-catalog";
import {
  Loader2,
  Eye,
  EyeOff,
  RotateCcw,
  Power,
  AlertTriangle,
  Pencil,
} from "lucide-react";
import { AiSettingsTabSkeleton } from "./ai-settings-tab-skeleton";
import type { ProfileTabProps } from "../types";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { InlineAlert } from "@/components/shared/inline-alert";
import { UNREADABLE_AI_KEY_MESSAGE } from "@/lib/ai/unreadable-key";

function formatTokens(n: number): string {
  if (n >= 1_000_000)
    return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export interface AiConfig {
  useVulnradarAi: boolean;
  aiDisabled: boolean;
  provider: string | null;
  modelId: string | null;
  apiKeyLast4: string | null;
  baseUrl: string | null;
  /** The saved key no longer decrypts, so every AI call is refused until it is saved again. */
  keyUnreadable?: boolean;
}

/**
 * What AiProviderDialog holds while it is open. The typed API key lives here
 * and nowhere else, so it is gone the moment the dialog unmounts.
 */
export interface AiProviderDraft {
  provider: string;
  model: string;
  apiKey: string;
}

export function aiProviderDraftFrom(config: AiConfig): AiProviderDraft {
  return {
    provider: config.provider ?? "",
    model: config.modelId ?? "",
    apiKey: "",
  };
}

/** A model belongs to one provider, so picking another provider clears it. */
export function withDraftProvider(
  draft: AiProviderDraft,
  provider: string,
): AiProviderDraft {
  return { ...draft, provider, model: "" };
}

/**
 * A stored key only counts for the provider it was saved under. Without the
 * provider match, switching provider kept the save gate satisfied and a
 * keyless save stored the new provider carrying the OLD provider's key: the
 * route keeps whatever key is stored when none is sent.
 */
export function aiProviderHasExistingKey(
  draft: AiProviderDraft,
  config: AiConfig,
): boolean {
  return !!config.apiKeyLast4 && draft.provider === config.provider;
}

/**
 * Trimmed exactly as aiProviderRequestBody trims it. The old gate read the
 * key untrimmed, so a key of only spaces passed it and was then dropped from
 * the body, which is the keyless save above by another route.
 */
export function aiProviderCanSave(
  draft: AiProviderDraft,
  config: AiConfig,
): boolean {
  if (!draft.provider || !draft.model) return false;
  return draft.apiKey.trim() !== "" || aiProviderHasExistingKey(draft, config);
}

export function aiProviderDirty(
  draft: AiProviderDraft,
  config: AiConfig,
): boolean {
  return (
    draft.provider !== (config.provider ?? "") ||
    draft.model !== (config.modelId ?? "") ||
    draft.apiKey !== ""
  );
}

/** The key is sent only when one was typed, and only in this body. */
export function aiProviderRequestBody(
  draft: AiProviderDraft,
): Record<string, unknown> {
  const providerDef = AI_MODEL_CATALOG.find((p) => p.id === draft.provider);
  const body: Record<string, unknown> = {
    useVulnradarAi: false,
    provider: draft.provider,
    modelId: draft.model,
    baseUrl: providerDef?.baseUrl ?? null,
  };
  const key = draft.apiKey.trim();
  if (key) body.apiKey = key;
  return body;
}

export type AiProviderSaveResult =
  { ok: true; config: AiConfig } | { ok: false; error: string };

export async function saveAiProvider(
  draft: AiProviderDraft,
  config: AiConfig,
): Promise<AiProviderSaveResult> {
  const body = aiProviderRequestBody(draft);
  try {
    const res = await fetch(API.ACCOUNT_AI_CONFIG, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: unknown;
    };
    if (!res.ok) {
      return {
        ok: false,
        error:
          typeof data.error === "string" && data.error
            ? data.error
            : "Failed to save AI config.",
      };
    }
  } catch {
    return { ok: false, error: "Failed to save AI config." };
  }
  const key = typeof body.apiKey === "string" ? body.apiKey : "";
  return {
    ok: true,
    config: {
      useVulnradarAi: false,
      aiDisabled: config.aiDisabled,
      provider: draft.provider,
      modelId: draft.model,
      apiKeyLast4: key ? key.slice(-4) : config.apiKeyLast4,
      baseUrl: (body.baseUrl as string | null) ?? null,
    },
  };
}

/**
 * The config after "Reset to built-in AI". The provider is gone; the on/off
 * switch is whatever the server says it kept, and only falls back to what the
 * tab already showed when an older server sends nothing for it.
 */
export function resetAiConfig(
  prev: AiConfig | null,
  serverAiDisabled: unknown,
): AiConfig {
  return {
    useVulnradarAi: true,
    aiDisabled:
      typeof serverAiDisabled === "boolean"
        ? serverAiDisabled
        : (prev?.aiDisabled ?? false),
    provider: null,
    modelId: null,
    apiKeyLast4: null,
    baseUrl: null,
  };
}

/**
 * The own-provider block of the tab: what is saved, with the trigger that
 * opens AiProviderDialog. Nothing here is editable in place.
 *
 * `triggerRef` goes on whichever trigger is showing. The first save swaps Set
 * up provider for Edit provider, so the button that opened the dialog is gone
 * by the time it closes, and focus would otherwise drop to the page body.
 */
export function AiProviderSummary({
  config,
  onEdit,
  onReset,
  resetting,
  triggerRef,
}: {
  config: AiConfig;
  onEdit: () => void;
  onReset: () => void;
  resetting: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
}) {
  if (config.useVulnradarAi) {
    return (
      <Card className="border-border/50 bg-card/50">
        <CardContent className="pt-5 pb-5 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
          <p className="text-sm text-muted-foreground">
            No provider saved yet. Scans keep using {APP_NAME}'s AI until you
            add a provider, a model and an API key.
          </p>
          <Button
            ref={triggerRef}
            type="button"
            size="sm"
            className="h-11 sm:h-7 text-xs gap-1.5 shrink-0"
            data-qa="edit-ai-provider"
            data-primary-action
            onClick={onEdit}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            Set up provider
          </Button>
        </CardContent>
      </Card>
    );
  }

  const providerDef = AI_MODEL_CATALOG.find((p) => p.id === config.provider);
  const model = providerDef?.models.find((m) => m.id === config.modelId);
  return (
    <Card className="border-border/50 bg-card/50">
      <CardContent className="pt-5 pb-5 flex flex-col gap-4">
        {config.keyUnreadable && (
          // Already true when the tab opens, so not announced as an event.
          <InlineAlert tone="warning" live="off">
            {UNREADABLE_AI_KEY_MESSAGE}
          </InlineAlert>
        )}
        <div className="flex items-start justify-between gap-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm min-w-0">
            <dt className="text-muted-foreground">Provider</dt>
            <dd className="text-foreground font-medium truncate">
              {providerDef?.name ?? config.provider}
            </dd>
            <dt className="text-muted-foreground">Model</dt>
            <dd className="text-foreground truncate">
              {model?.label ?? config.modelId}
            </dd>
            <dt className="text-muted-foreground">API key</dt>
            <dd className="text-foreground font-mono">
              {config.apiKeyLast4 ? `••••${config.apiKeyLast4}` : "Not saved"}
            </dd>
          </dl>
          <Button
            ref={triggerRef}
            type="button"
            variant="outline"
            size="sm"
            className="h-11 sm:h-7 text-xs gap-1.5 shrink-0"
            data-qa="edit-ai-provider"
            data-primary-action
            onClick={onEdit}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
            Edit provider
          </Button>
        </div>
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onReset}
            disabled={resetting}
            className="h-7 text-xs gap-1.5 text-muted-foreground hover:text-foreground"
          >
            {resetting ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
            )}
            Reset to {APP_NAME} AI
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const selectClass =
  "w-full h-10 rounded-md border border-border bg-card px-3 py-2 text-base sm:text-sm text-foreground focus:outline-hidden";

/**
 * Mounted only while open, so every opening starts from the saved config and
 * a typed key leaves state with the dialog.
 */
export function AiProviderDialog({
  config,
  onClose,
  onSaved,
  returnFocusRef,
}: {
  config: AiConfig;
  onClose: () => void;
  onSaved: (next: AiConfig) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const [draft, setDraft] = useState(() => aiProviderDraftFrom(config));
  const [showApiKeyText, setShowApiKeyText] = useState(false);
  const providerDef = AI_MODEL_CATALOG.find((p) => p.id === draft.provider);
  const modelSpec = getModelSpec(draft.provider, draft.model);
  const hasExistingKey = aiProviderHasExistingKey(draft, config);
  const hint = [
    modelSpec?.contextWindow &&
      `${formatTokens(modelSpec.contextWindow)} context`,
    modelSpec?.maxOutputTokens &&
      `${formatTokens(modelSpec.maxOutputTokens)} max output`,
    modelSpec?.note,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        config.useVulnradarAi ? "Set up your AI provider" : "Edit AI provider"
      }
      description="The provider, model and API key used to analyze the websites you scan."
      saveLabel="Save provider"
      returnFocusRef={returnFocusRef}
      dirty={aiProviderDirty(draft, config)}
      canSave={aiProviderCanSave(draft, config)}
      onSave={async () => {
        const result = await saveAiProvider(draft, config);
        if (!result.ok) return result.error;
        onSaved(result.config);
        return null;
      }}
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="ai-provider-select">Provider</Label>
          <select
            id="ai-provider-select"
            value={draft.provider}
            onChange={(e) => setDraft(withDraftProvider(draft, e.target.value))}
            className={selectClass}
            autoFocus
          >
            <option value="">Choose a provider</option>
            {AI_MODEL_CATALOG.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        {draft.provider && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="ai-model-select">Model</Label>
            <select
              id="ai-model-select"
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
              className={selectClass}
            >
              <option value="">Choose a model</option>
              {providerDef?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
          </div>
        )}

        {draft.provider && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="ai-api-key-input">API key</Label>
            <div className="relative">
              <Input
                id="ai-api-key-input"
                type={showApiKeyText ? "text" : "password"}
                placeholder={providerDef?.keyPlaceholder ?? "API key"}
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                className="bg-card pr-10"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setShowApiKeyText((v) => !v)}
                className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label={showApiKeyText ? "Hide API key" : "Show API key"}
              >
                {showApiKeyText ? (
                  <EyeOff aria-hidden="true" />
                ) : (
                  <Eye aria-hidden="true" />
                )}
              </Button>
            </div>
            {hasExistingKey && (
              <p className="text-xs text-muted-foreground">
                Leave empty to keep the key ending {config.apiKeyLast4}.
              </p>
            )}
            {providerDef?.keyHint && (
              <p className="text-xs text-muted-foreground">
                {providerDef.keyHint}
              </p>
            )}
          </div>
        )}

        <div className="rounded-lg bg-muted/50 border border-border p-3">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Your API key is encrypted at rest. It is used only when scanning
            websites you submit. {APP_NAME} does not use it for anything else.
          </p>
        </div>
      </div>
    </EditDialog>
  );
}

export function ProfileAiSettingsTab({
  setError,
  setSuccess,
  loading,
}: ProfileTabProps) {
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [fetching, setFetching] = useState(true);
  // Bumped by the retry button below to re-run the load effect.
  const [reloadKey, setReloadKey] = useState(0);

  const [aiDisabled, setAiDisabled] = useState(false);
  const [togglingAi, setTogglingAi] = useState(false);
  const [useOwn, setUseOwn] = useState(false);
  const [editingProvider, setEditingProvider] = useState(false);
  const providerTriggerRef = useRef<HTMLButtonElement>(null);

  // Action state
  const [resetting, setResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // A failed load leaves config null, and every default below it is a
  // statement of fact about someone's account: aiDisabled=false renders "AI
  // is on. Chat widget and scan verification are available." and
  // useOwn=false renders "VulnRadar's built-in AI is active", which is the
  // opposite of the truth for anyone running their own provider key. So a
  // failure has to stay a failure here, not fall through to the defaults.
  useEffect(() => {
    if (loading) return;
    (async () => {
      try {
        const res = await fetch(API.ACCOUNT_AI_CONFIG);
        if (!res.ok) return;
        const data: AiConfig = await res.json();
        setConfig(data);
        setAiDisabled(data.aiDisabled ?? false);
        setUseOwn(!data.useVulnradarAi);
      } catch {
        // Handled by the null-config branch below, which offers a retry.
      } finally {
        setFetching(false);
      }
    })();
  }, [loading, reloadKey]);

  function handleRetryLoad() {
    setFetching(true);
    setReloadKey((k) => k + 1);
  }

  async function handleToggleAi() {
    setTogglingAi(true);
    setError(null);
    try {
      const next = !aiDisabled;
      const res = await fetch(API.ACCOUNT_AI_CONFIG, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aiDisabled: next }),
      });
      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to update AI setting.");
        return;
      }
      setAiDisabled(next);
      // The scan menu and the dashboard share a 10 second copy of /ai/info,
      // opt-out included; drop it so the change shows on the next read.
      clearAiInfoCache();
      setSuccess(next ? "AI features disabled." : "AI features enabled.");
    } catch {
      setError("Failed to update AI setting.");
    } finally {
      setTogglingAi(false);
    }
  }

  function askReset() {
    setResetError(null);
    setConfirmReset(true);
  }

  // Confirmed, because this is the only irreversible action on the page that
  // destroys something the user supplied rather than something we generated:
  // the provider API key is never rendered back (only apiKeyLast4 is stored
  // for display), so once it is deleted the only way to restore it is to go
  // and reissue one with the provider. Both triggers, the outline button and
  // the text button on the saved-provider summary, go through this dialog.
  async function handleReset() {
    setResetting(true);
    setResetError(null);
    try {
      const res = await fetch(API.ACCOUNT_AI_CONFIG, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: unknown;
        aiDisabled?: unknown;
      };
      if (!res.ok) {
        setResetError(
          typeof data.error === "string" && data.error
            ? data.error
            : "Failed to reset AI config.",
        );
        return;
      }
      setConfig((prev) => resetAiConfig(prev, data.aiDisabled));
      if (typeof data.aiDisabled === "boolean") {
        setAiDisabled(data.aiDisabled);
      }
      setUseOwn(false);
      setSuccess(`Reset to ${APP_NAME} AI.`);
      setConfirmReset(false);
    } catch {
      setResetError("Failed to reset AI config.");
    } finally {
      setResetting(false);
    }
  }

  if (loading || fetching) {
    return <AiSettingsTabSkeleton />;
  }

  // Fetching is done and nothing arrived: the request failed. Everything
  // below reads as settled fact, so say what happened instead.
  if (!config) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-border/50 bg-card/50 p-5 sm:p-6 flex flex-col gap-4"
      >
        <div className="flex items-start gap-3">
          <LeadingIcon
            icon={AlertTriangle}
            line="relaxed"
            className="text-destructive"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">
              Your AI settings could not be loaded
            </p>
            <p className="text-sm text-muted-foreground mt-1 max-w-prose leading-relaxed">
              They are not shown at all rather than shown as defaults, because
              the defaults claim AI is on and that {APP_NAME}'s built-in AI is
              the one analyzing your scans, which is wrong for anyone using
              their own provider key.
            </p>
          </div>
        </div>
        <div>
          <Button variant="outline" onClick={handleRetryLoad} className="gap-2">
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {/* AI on/off toggle */}
      <section>
        <Card className="border-border/50 bg-card/50">
          <CardContent className="flex items-center justify-between gap-4 py-5">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={cn(
                  "p-2 rounded-lg shrink-0",
                  aiDisabled ? "bg-muted" : "bg-primary/10",
                )}
              >
                <Power
                  className={cn(
                    "h-4 w-4",
                    aiDisabled ? "text-muted-foreground" : "text-primary",
                  )}
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">
                  AI features
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {aiDisabled
                    ? "AI is off. Chat widget and scan verification are hidden."
                    : "AI is on. Chat widget and scan verification are available."}
                </p>
              </div>
            </div>
            <Switch
              checked={!aiDisabled}
              onCheckedChange={handleToggleAi}
              disabled={togglingAi}
              aria-label="AI features"
            />
          </CardContent>
        </Card>
      </section>

      {/* `inert` keeps this section out of the tab order and the AT tree
          while AI is off, not just visually dimmed, so a keyboard or screen
          reader user can't land on controls that quietly do nothing. */}
      <section
        inert={aiDisabled ? true : undefined}
        className={cn(aiDisabled && "opacity-40 select-none")}
      >
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            AI provider
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Which AI analyzes scanned websites for vulnerabilities on your
            behalf
          </p>
        </div>

        {/* Choice cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
          <button
            type="button"
            onClick={() => setUseOwn(false)}
            aria-pressed={!useOwn}
            className={cn(
              "text-left p-4 rounded-xl border transition-colors",
              !useOwn
                ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                : "border-border bg-card hover:border-border/80 hover:bg-muted/30",
            )}
          >
            <p className="text-sm font-semibold text-foreground">
              {APP_NAME}'s AI
            </p>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              Managed by {APP_NAME}. No setup required.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setUseOwn(true)}
            aria-pressed={useOwn}
            className={cn(
              "text-left p-4 rounded-xl border transition-colors",
              useOwn
                ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                : "border-border bg-card hover:border-border/80 hover:bg-muted/30",
            )}
          >
            <p className="text-sm font-semibold text-foreground">
              My own AI provider
            </p>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              Use your own API key with OpenAI, Claude, Gemini, Groq, or others.
            </p>
          </button>
        </div>

        {/* VulnRadar AI selected state */}
        {!useOwn && (
          <Card className="border-border/50 bg-card/50">
            <CardContent className="pt-5 pb-5">
              {config?.useVulnradarAi === false ? (
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                  <p className="text-sm text-muted-foreground">
                    Switching back to {APP_NAME}'s built-in AI will remove your
                    saved provider config.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={askReset}
                    disabled={resetting}
                    className="shrink-0 gap-2"
                  >
                    {resetting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                    Use {APP_NAME} AI
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {APP_NAME}'s built-in AI is active. Scan results are analyzed
                  without any extra configuration.
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {useOwn && (
          <AiProviderSummary
            config={config}
            onEdit={() => setEditingProvider(true)}
            onReset={askReset}
            resetting={resetting}
            triggerRef={providerTriggerRef}
          />
        )}
      </section>

      {editingProvider && (
        <AiProviderDialog
          config={config}
          returnFocusRef={providerTriggerRef}
          onClose={() => setEditingProvider(false)}
          onSaved={(next) => {
            setConfig(next);
            setError(null);
            setSuccess("AI provider saved.");
          }}
        />
      )}

      <ConfirmDialog
        open={confirmReset}
        danger
        busy={resetting}
        error={resetError}
        title="Remove your AI provider config?"
        description={
          <>
            Your {config?.provider ? `${config.provider} ` : ""}API key and
            model choice are deleted. We never show a saved key back, so you
            will have to paste it again from your provider to set this up once
            more. Scans go back to using {APP_NAME} AI.
          </>
        }
        confirmLabel={`Remove and use ${APP_NAME} AI`}
        cancelLabel="Keep my provider"
        onConfirm={handleReset}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  );
}
