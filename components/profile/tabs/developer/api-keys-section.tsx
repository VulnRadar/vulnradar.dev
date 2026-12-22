"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/ui/utils";
import {
  Copy,
  Check,
  Eye,
  EyeOff,
  ExternalLink,
  Key,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  ALL_API_KEY_SCOPES,
  API,
  APP_REPO,
  APP_URL,
  APP_VERSION,
  ROUTES,
  resolveApiKeyScopes,
  type ApiKeyScope,
} from "@/lib/config/client-constants";
import type { ApiKey } from "@/components/profile/types";
import type { ConfirmAction, DevTranslator } from "./types";
import { CopiedAnnouncement } from "@/components/shared/copy-feedback";
import { EditDialog } from "@/components/shared/edit-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ActionMenu } from "@/components/shared/action-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  API_KEY_LIFETIME_DAYS,
  type ApiKeyLifetime,
} from "@/lib/api/api-key-lifetime";
import { tourAnchor } from "@/lib/tour/anchors";
import { focus } from "@/lib/ui/animations";

/** Where each scope's name lives in the catalog. */
const SCOPE_KEYS: Record<ApiKeyScope, string> = {
  "scan:write": "keys.scopeWrite",
  "scan:read": "keys.scopeRead",
  "scan:delete": "keys.scopeDelete",
};

/** The repo secret every snippet below reads, the name the CI docs use. */
const CI_SECRET_NAME = "VULNRADAR_TOKEN";

const CI_SNIPPETS = [
  {
    id: "github",
    label: "GitHub Action",
    code: [
      `- uses: ${APP_REPO}/.github/actions/scan-gate@v${APP_VERSION}`,
      "  with:",
      "    url: https://your-staging-url.com",
      `    api-key: \${{ secrets.${CI_SECRET_NAME} }}`,
      "    max-critical: 0",
      "    max-high: 0",
    ].join("\n"),
  },
  {
    id: "gitlab",
    label: "GitLab",
    code: `include:
  - remote: "${APP_URL}/gitlab/vulnradar-scan.gitlab-ci.yml"

vulnradar_scan:
  variables:
    VR_URL: "https://your-staging-url.com"`,
  },
  {
    id: "curl",
    label: "curl",
    code: `curl -X POST "${APP_URL}${API.SCAN}" \\
  -H "Authorization: Bearer $${CI_SECRET_NAME}" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"https://your-staging-url.com"}'`,
  },
] as const;

const INLINE_LINK = `rounded-sm text-primary underline-offset-2 underline ${focus.ring}`;

/** Where a key goes next: the same gate in three CI shapes. */
function CiNextStep() {
  const t = useTranslations("profileDeveloper");
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/50 p-4">
      <Tabs defaultValue={CI_SNIPPETS[0].id} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-foreground">
            {t("keys.ciTitle")}
          </p>
          <TabsList>
            {CI_SNIPPETS.map((s) => (
              <TabsTrigger key={s.id} value={s.id}>
                {s.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {CI_SNIPPETS.map((s) => (
          <TabsContent key={s.id} value={s.id} className="mt-0">
            <pre
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container has to take focus to be scrolled from the keyboard
              tabIndex={0}
              className={cn(
                "overflow-x-auto rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground",
                focus.ring,
              )}
            >
              <code>{s.code}</code>
            </pre>
          </TabsContent>
        ))}
      </Tabs>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t.rich("keys.ciHelp", {
          name: CI_SECRET_NAME,
          code: (chunks) => (
            <code className="font-mono text-foreground">{chunks}</code>
          ),
          guide: (chunks) => (
            <a href={ROUTES.DOCS_CI} className={INLINE_LINK}>
              {chunks}
            </a>
          ),
          sarif: (chunks) => (
            <a href={`${ROUTES.DOCS_CI}#sarif`} className={INLINE_LINK}>
              {chunks}
            </a>
          ),
        })}
      </p>
    </div>
  );
}

function lifetimeLabel(choice: ApiKeyLifetime, t: DevTranslator): string {
  if (choice === "never") return t("keys.lifetimeNever");
  if (choice === 365) return t("keys.lifetimeYear");
  return t("keys.lifetimeDays", { count: choice });
}
const LIFETIME_CHOICES: ApiKeyLifetime[] = [...API_KEY_LIFETIME_DAYS, "never"];

/** The new key's lifetime, beside the scope checkboxes it is chosen with. */
function LifetimePicker({
  value,
  onChange,
}: {
  value: ApiKeyLifetime;
  onChange: (value: ApiKeyLifetime) => void;
}) {
  const t = useTranslations("profileDeveloper");
  const expires = value !== "never";
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="new-key-lifetime">{t("keys.expiresAfter")}</Label>
      <select
        id="new-key-lifetime"
        value={String(value)}
        onChange={(e) =>
          onChange(
            e.target.value === "never"
              ? "never"
              : (Number(e.target.value) as ApiKeyLifetime),
          )
        }
        className="h-10 rounded-md border border-border bg-card px-3 text-base text-foreground focus-visible:border-foreground/35 focus-visible:outline-hidden sm:text-sm"
      >
        {LIFETIME_CHOICES.map((choice) => (
          <option key={choice} value={String(choice)}>
            {lifetimeLabel(choice, t)}
          </option>
        ))}
      </select>
      {expires && (
        <span className="text-xs text-muted-foreground">
          {t("keys.expiryEmail")}
        </span>
      )}
    </div>
  );
}

// A key near its daily budget, and one near its expiry, say so on the card.
const NEAR_LIMIT = 0.9;
const EXPIRY_WARNING_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

interface ApiKeysSectionProps {
  apiKeys: ApiKey[];
  /** The page's keys request failed. The list is not drawn and nothing can
   *  be created until a retry works, because an empty list reads as "my keys
   *  were revoked" and invites a duplicate. */
  loadFailed?: boolean;
  onRetryLoad?: () => void;
  /** The new key's lifetime. The picker is only drawn once the shell holds
   *  the choice and sends it with the create request. */
  newKeyLifetime?: ApiKeyLifetime;
  onNewKeyLifetimeChange?: (value: ApiKeyLifetime) => void;
  /** Active keys the plan allows, -1 for unlimited, or null while the
   *  caller does not know the plan yet (/auth/me still in flight). Null is
   *  never treated as a limit: it renders the count without a ceiling and
   *  gates nothing. */
  maxActiveKeys: number | null;
  newKeyName: string;
  onNewKeyNameChange: (value: string) => void;
  newKeyScopes: ApiKeyScope[];
  onToggleScope: (scope: ApiKeyScope) => void;
  generatingKey: boolean;
  /** Creates the key. Resolves to null when it worked, otherwise the reason,
   *  which the create dialog shows while it stays open. */
  onGenerateKey: () => Promise<string | null>;
  newlyCreatedKey: string | null;
  showKey: boolean;
  onToggleShowKey: () => void;
  copiedKey: boolean;
  onCopyKey: () => void;
  onDismissNewKey: () => void;
  keyActionPending: { id: number; kind: "rotate" | "revoke" } | null;
  onRequestConfirm: (action: ConfirmAction) => void;
  formatDate: (dateStr: string | null) => string;
}

/** "expires in 12 days", "expires today" or "expired", for the card's meta line. */
function expiryText(
  expiresAt: string,
  t: DevTranslator,
  now: number = Date.now(),
): string {
  const left = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(left) || left <= 0) return t("keys.expiredShort");
  const days = Math.floor(left / DAY_MS);
  return days === 0
    ? t("keys.expiresToday")
    : t("keys.expiresIn", { count: days });
}

/** Whether a key has run out, or will within the warning window. */
export function expiryState(
  expiresAt: string | null | undefined,
  now: number = Date.now(),
): { expired: boolean; expiringSoon: boolean } {
  if (!expiresAt) return { expired: false, expiringSoon: false };
  const msLeft = new Date(expiresAt).getTime() - now;
  return {
    expired: msLeft <= 0,
    expiringSoon: msLeft > 0 && msLeft <= EXPIRY_WARNING_DAYS * DAY_MS,
  };
}

/** Checkbox row for one scope, used by the Create key dialog below. */
function ScopeCheckbox({
  scope,
  checked,
  onToggle,
}: {
  scope: ApiKeyScope;
  checked: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("profileDeveloper");
  const id = `new-key-scope-${scope}`;
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer select-none items-start gap-2.5 py-1"
    >
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={onToggle}
        className="mt-0.5"
      />
      <span className="text-sm leading-snug text-foreground">
        {t(SCOPE_KEYS[scope])}
        <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">
          {scope}
        </span>
      </span>
    </label>
  );
}

/** What a key can do, as tags. A key from before scopes has full access. */
function ScopeTags({ scopes }: { scopes: string[] | null | undefined }) {
  const t = useTranslations("profileDeveloper");
  if (scopes == null) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
          {t("keys.legacyBadge")}
        </span>
        <InfoHint label={t("keys.legacyHintLabel")} size="sm">
          {t("keys.legacyHint")}
        </InfoHint>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {resolveApiKeyScopes(scopes).map((scope) => (
        <span
          key={scope}
          className="rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
        >
          {t(SCOPE_KEYS[scope])}
        </span>
      ))}
    </div>
  );
}

/** One key as a compact card (profile-api-keys.html `.keyc`). */
function KeyCard({
  apiKey,
  pending,
  onRequestConfirm,
  formatDate,
}: {
  apiKey: ApiKey;
  pending: { id: number; kind: "rotate" | "revoke" } | null;
  onRequestConfirm: (action: ConfirmAction) => void;
  formatDate: (dateStr: string | null) => string;
}) {
  const t = useTranslations("profileDeveloper");
  // Sent by GET /keys, not yet on the shared ApiKey type.
  const expiresAt = (apiKey as ApiKey & { expires_at?: string | null })
    .expires_at;
  const busy = pending?.id === apiKey.id;
  const usage = apiKey.usage_today;
  const limit = apiKey.daily_limit;
  const pct = limit > 0 ? Math.min(100, (usage / limit) * 100) : 0;
  const { expired, expiringSoon } = expiryState(expiresAt);
  const rotate = () =>
    onRequestConfirm({ kind: "rotate-key", id: apiKey.id, label: apiKey.name });
  const revoke = () =>
    onRequestConfirm({ kind: "revoke-key", id: apiKey.id, label: apiKey.name });

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">
            {apiKey.name}
          </p>
          {/* The prefix only: the rest of the key is never stored. */}
          <p className="truncate font-mono text-xs text-muted-foreground">
            {apiKey.key_prefix}...
          </p>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {t("keys.meta", {
              created: formatDate(apiKey.created_at),
              used: apiKey.last_used_at ? "date" : "never",
              lastUsed: apiKey.last_used_at
                ? formatDate(apiKey.last_used_at)
                : "",
              expiry: expiresAt ? "date" : "never",
              expiryText: expiresAt ? expiryText(expiresAt, t) : "",
            })}
          </p>
        </div>
        <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
          <Button
            variant="outline"
            size="sm"
            onClick={rotate}
            disabled={busy}
            data-qa="rotate-key"
            className="gap-1.5"
            aria-label={t("keys.rotateAria", { name: apiKey.name })}
          >
            <RefreshCw
              className={cn(
                "h-3.5 w-3.5",
                busy && pending?.kind === "rotate" && "animate-spin",
              )}
              aria-hidden="true"
            />
            {t("keys.rotate")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={revoke}
            disabled={busy}
            className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label={t("keys.revokeAria", { name: apiKey.name })}
          >
            {t("keys.revoke")}
          </Button>
        </div>
        <div className="sm:hidden">
          <ActionMenu
            label={t("keys.actionsFor", { name: apiKey.name })}
            trigger={
              <Button
                variant="outline"
                size="icon"
                disabled={busy}
                className="size-11"
                aria-label={t("keys.moreActionsFor", { name: apiKey.name })}
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>
            }
            items={[
              {
                key: "rotate",
                label: t("keys.rotate"),
                icon: RefreshCw,
                onSelect: rotate,
              },
              {
                key: "revoke",
                label: t("keys.revoke"),
                icon: Trash2,
                danger: true,
                onSelect: revoke,
              },
            ]}
          />
        </div>
      </div>

      <ScopeTags scopes={apiKey.scopes} />
      {expiresAt && !expired && !expiringSoon && (
        <p className="text-[13px] text-muted-foreground">
          {t("keys.expiryEmail")}
        </p>
      )}
      {expiringSoon && expiresAt && (
        <InlineAlert tone="warning" live="off">
          {t("keys.expiringSoon", { date: formatDate(expiresAt) })}
        </InlineAlert>
      )}
      {expired && expiresAt && (
        <InlineAlert tone="error" live="off">
          {t("keys.expired", { date: formatDate(expiresAt) })}
        </InlineAlert>
      )}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{t("keys.requestsToday")}</span>
          <span className="tabular-nums">
            {t("keys.requestsOf", {
              used: usage,
              limit,
            })}
          </span>
        </div>
        <Progress
          value={pct}
          aria-label={t("keys.requestsAria", { name: apiKey.name })}
          className="h-1.5"
        />
        {limit > 0 && usage / limit >= NEAR_LIMIT && (
          <InlineAlert tone="warning" live="off" className="mt-1.5">
            {t("keys.nearLimit", {
              used: usage,
              limit,
            })}
          </InlineAlert>
        )}
      </div>
    </li>
  );
}

/**
 * The Developer section: API keys only (ledger 6k13). Purely presentational:
 * every request and every confirm lives in the Developer tab shell, so rotate
 * and revoke still share one confirmation dialog.
 *
 * Create key opens a dialog (it adds something, so the form opens rather than
 * sitting in the page), and a minted or rotated key is shown once in its own
 * dialog, wrapping inside a full-width box so a long key never widens it
 * (ledger 6k14).
 */
export function ApiKeysSection({
  apiKeys,
  loadFailed = false,
  onRetryLoad,
  newKeyLifetime = "never",
  onNewKeyLifetimeChange,
  maxActiveKeys,
  newKeyName,
  onNewKeyNameChange,
  newKeyScopes,
  onToggleScope,
  generatingKey,
  onGenerateKey,
  newlyCreatedKey,
  showKey,
  onToggleShowKey,
  copiedKey,
  onCopyKey,
  onDismissNewKey,
  keyActionPending,
  onRequestConfirm,
  formatDate,
}: ApiKeysSectionProps) {
  const t = useTranslations("profileDeveloper");
  const [creating, setCreating] = useState(false);
  const activeKeys = apiKeys.filter(
    (k) => k && typeof k === "object" && !k.revoked_at,
  );
  const limitKnown = maxActiveKeys !== null;
  const unlimitedKeys = maxActiveKeys === -1;
  const atKeyLimit =
    maxActiveKeys !== null &&
    maxActiveKeys !== -1 &&
    activeKeys.length >= maxActiveKeys;
  // "1/1 active" in a red pill was the first thing a paying user saw while
  // their plan was still loading, since the unknown limit resolved to the
  // free plan's single slot. Without a known ceiling the count stands alone.
  const slotLine = !limitKnown
    ? t("keys.slotsUnknown", { used: activeKeys.length })
    : unlimitedKeys
      ? t("keys.slotsUnlimited", { used: activeKeys.length })
      : atKeyLimit
        ? t("keys.slotsFull", { max: maxActiveKeys })
        : t("keys.slotsUsed", { used: activeKeys.length, max: maxActiveKeys });

  const createButton = (wide: boolean) => (
    <Button
      size="sm"
      data-primary-action
      data-qa="create-key"
      {...tourAnchor("apiKeysCreate")}
      onClick={() => setCreating(true)}
      disabled={atKeyLimit}
      className={cn("gap-1.5", wide && "max-sm:h-11 max-sm:w-full")}
    >
      <Plus className="h-4 w-4" aria-hidden="true" />
      {t("keys.createKey")}
    </Button>
  );
  const docsButton = (
    <Button
      variant="ghost"
      size="sm"
      className="gap-1.5 max-sm:h-11 max-sm:w-full"
      asChild
    >
      <a href={ROUTES.DOCS}>
        <ExternalLink className="h-4 w-4" aria-hidden="true" />
        {t("keys.docs")}
      </a>
    </Button>
  );

  return (
    <section data-skeleton-section="keys" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {t("keys.heading")}
            </h2>
            <InfoHint label={t("keys.hintLabel")}>
              {t("keys.hint", { slots: slotLine })}
            </InfoHint>
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {t("keys.intro")}
          </p>
        </div>
        {!loadFailed && (
          <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
            {docsButton}
            {createButton(true)}
          </div>
        )}
      </div>
      <InlineAlert tone="info" live="off">
        {t.rich("keys.apiVersions", {
          b: (chunks) => <span className="font-semibold">{chunks}</span>,
          code: (chunks) => <code className="font-mono">{chunks}</code>,
        })}
      </InlineAlert>

      {atKeyLimit && (
        <InlineAlert tone="warning" live="off">
          {slotLine}
        </InlineAlert>
      )}

      {/* Active keys, or an invitation to make the first one. A failed load
          is neither: it says so, keeps creation away, and offers a retry. */}
      {loadFailed ? (
        <div className="flex flex-col items-start gap-3">
          <InlineAlert tone="error">{t("keys.loadFailed")}</InlineAlert>
          {onRetryLoad && (
            <Button variant="outline" size="sm" onClick={onRetryLoad}>
              {t("retry")}
            </Button>
          )}
        </div>
      ) : activeKeys.length === 0 ? (
        <div className="rounded-xl border border-border bg-card">
          <EmptyState
            icon={Key}
            title={t("keys.emptyTitle")}
            description={t("keys.emptyBody")}
          />
        </div>
      ) : (
        <>
          <ul
            {...tourAnchor("apiKeysList")}
            className="m-0 flex list-none flex-col gap-3 p-0"
          >
            {activeKeys.map((key) => (
              <KeyCard
                key={key.id}
                apiKey={key}
                pending={keyActionPending}
                onRequestConfirm={onRequestConfirm}
                formatDate={formatDate}
              />
            ))}
          </ul>
          <CiNextStep />
        </>
      )}

      <p className="text-sm text-muted-foreground">
        {t.rich("keys.domainsMoved", {
          link: (chunks) => (
            <a href={ROUTES.ATTACK_SURFACE} className={INLINE_LINK}>
              {chunks}
            </a>
          ),
        })}
      </p>

      {creating && (
        <EditDialog
          open
          onOpenChange={(open) => !open && setCreating(false)}
          title={t("keys.createKey")}
          description={t("keys.createDescription")}
          saveLabel={t("keys.createKey")}
          savingLabel={t("keys.creating")}
          dirty={newKeyName !== ""}
          canSave={!generatingKey && !atKeyLimit && newKeyScopes.length > 0}
          onSave={async () => {
            const failure = await onGenerateKey();
            if (failure === null) setCreating(false);
            return failure;
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="key-name">{t("keys.nameLabel")}</Label>
            <Input
              id="key-name"
              placeholder={t("keys.namePlaceholder")}
              value={newKeyName}
              onChange={(e) => onNewKeyNameChange(e.target.value)}
              maxLength={100}
              autoFocus
            />
          </div>
          {onNewKeyLifetimeChange && (
            <LifetimePicker
              value={newKeyLifetime}
              onChange={onNewKeyLifetimeChange}
            />
          )}
          <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
            <legend className="mb-1 text-sm font-medium text-foreground">
              {t("keys.scopesLegend")}
            </legend>
            {ALL_API_KEY_SCOPES.map((scope) => (
              <ScopeCheckbox
                key={scope}
                scope={scope}
                checked={newKeyScopes.includes(scope)}
                onToggle={() => onToggleScope(scope)}
              />
            ))}
            {newKeyScopes.length === 0 && (
              <p className="mt-1 text-xs text-destructive">
                {t("keys.scopesNone")}
              </p>
            )}
          </fieldset>
        </EditDialog>
      )}

      {/* The one and only sighting of a new key. */}
      <Dialog
        open={newlyCreatedKey !== null}
        onOpenChange={(open) => !open && onDismissNewKey()}
      >
        {/* A stray click on the backdrop must not be the last sighting of the
            key: it closes only from a button (the old in-page panel could not
            be dismissed by accident at all). */}
        <DialogContent
          variant="shell"
          size="sm"
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t("keys.revealTitle")}</DialogTitle>
            <DialogDescription>{t("keys.revealBody")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            {/* wrap-anywhere inside a full-width box: a key is one unbreakable
                string, and left alone it set the dialog's width on a phone. */}
            <code className="block w-full wrap-anywhere rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm text-foreground">
              {newlyCreatedKey &&
                (showKey
                  ? newlyCreatedKey
                  : newlyCreatedKey.slice(0, 12) + "..." + "*".repeat(32))}
            </code>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                variant="outline"
                data-primary-action
                onClick={onCopyKey}
                className="h-11 w-full gap-2 sm:h-10 sm:flex-1"
              >
                {copiedKey ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                {copiedKey ? t("keys.copied") : t("keys.copyKey")}
              </Button>
              <Button
                variant="ghost"
                onClick={onToggleShowKey}
                className="h-11 gap-2 sm:h-10"
                aria-pressed={showKey}
              >
                {showKey ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
                {showKey ? t("keys.hide") : t("keys.reveal")}
              </Button>
            </div>
            <CopiedAnnouncement
              copied={copiedKey}
              noun={t("keys.copiedNoun")}
            />
            <InlineAlert tone="warning" live="off">
              {t("keys.revealWarning")}
            </InlineAlert>
          </DialogBody>
          <DialogFooter>
            <Button data-primary-action onClick={onDismissNewKey}>
              {t("keys.revealDone")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
