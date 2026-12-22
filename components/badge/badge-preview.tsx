"use client";

import { useEffect, useState } from "react";
import {
  Loader2,
  ImageIcon,
  AlertTriangle,
  ExternalLink,
  Code2,
  Copy,
  Check,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { API, APP_NAME } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { BADGE_MAX_AGE_CAP_SECONDS } from "@/lib/badge/options";
import { badgeHeight } from "@/lib/badge/svg";
import { SCORE_VERSION } from "@/lib/scanner/score-findings";
import { FloatingSaveBar } from "@/components/shared/floating-save-bar";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import { EmptyState } from "@/components/shared/empty-state";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { UrlDisplay } from "@/components/shared/url-display";
import { getHostname, type ScanEntry } from "./badge-types";
import {
  BadgeBuilderControls,
  badgeAltText,
  previewImages,
  svgDataUrl,
  svgTitle,
  useBadgeBuilder,
} from "./badge-builder";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";

interface BadgePreviewProps {
  selected: ScanEntry | null;
  token: string | null;
  generating: boolean;
  onScopeChange?: (scope: "user" | "global") => void;
  /** Called after a successful revoke so the page can drop the dead token. */
  onRevoked?: (scanId: number) => void;
  /** Whether the builder holds unsaved changes, so switching scans can ask first. */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * Turning a placed badge off.
 *
 * DELETE /api/v3/badge/site has existed since the badge shipped and had no
 * control anywhere, so the only way to stop a badge you had embedded on a
 * site you no longer own was to ask us. It is behind a confirmation because
 * regenerating afterwards issues a NEW token: the old embed does not come
 * back, it stays broken, which is the point but is not obvious from a button.
 */
function RevokeBadge({
  scanId,
  onRevoked,
}: {
  scanId: number;
  onRevoked?: (scanId: number) => void;
}) {
  const t = useTranslations("badge");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function revoke() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API.BADGE_SITE}?scanId=${scanId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error || t("revokeFailed"));
        return;
      }
      setConfirming(false);
      onRevoked?.(scanId);
    } catch {
      setError(t("revokeFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="min-w-0">
          <p className="m-0 text-sm font-semibold text-foreground">
            {t("revokeTitle")}
          </p>
          <p className="m-0 mt-1 text-[13px] leading-relaxed text-muted-foreground">
            {t("revokeBody")}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-primary-action
          onClick={() => {
            setError(null);
            setConfirming(true);
          }}
          className="h-11 shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive sm:h-8"
        >
          {t("revokeButton")}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={t("revokeConfirmTitle")}
        description={t("revokeConfirmBody")}
        confirmLabel={t("revokeButton")}
        danger
        busy={busy}
        error={error}
        onConfirm={revoke}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}

function ScopeToggle({
  url,
  scope,
  onScopeChange,
}: {
  url: string;
  scope: "user" | "global";
  onScopeChange?: (scope: "user" | "global") => void;
}) {
  const t = useTranslations("badge");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isGlobal = scope === "global";

  async function toggle(checked: boolean) {
    const next = checked ? "global" : "user";
    setPending(true);
    setError(null);
    try {
      const res = await fetch(API.BADGE_SITE, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, scope: next }),
      });
      if (res.ok) {
        onScopeChange?.(next);
        return;
      }
      const data = await res.json().catch(() => null);
      setError(data?.error || t("scopeFailed"));
    } catch {
      setError(t("scopeOffline"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="px-4 py-4 sm:px-5">
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="badge-scope-toggle"
              className="text-sm font-semibold text-foreground"
            >
              {t("scopeTitle")}
            </label>
            <InfoHint label={t("scopeAbout")}>
              {isGlobal ? t("scopeHintOn") : t("scopeHintOff")}
            </InfoHint>
          </div>
          <Switch
            id="badge-scope-toggle"
            checked={isGlobal}
            disabled={pending}
            onCheckedChange={toggle}
          />
        </div>
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
          {isGlobal ? t("scopeOn") : t("scopeOff")}
        </p>
        {error && (
          <InlineAlert tone="error" className="mt-2">
            {error}
          </InlineAlert>
        )}
      </div>
    </div>
  );
}

/**
 * One frame for every state of the main column. The empty, generating, failed
 * and loaded states each used to carry their own copy of the heading and the
 * box classes, four copies that had already drifted: the failure looked
 * exactly like the spinner apart from the glyph. The tone here is what tells
 * them apart.
 */
function PreviewFrame({
  title,
  tone = "default",
  bodyClassName,
  bodyRole,
  children,
}: {
  title: string;
  tone?: "default" | "empty";
  bodyClassName?: string;
  bodyRole?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={title}
      data-skeleton-section="preview"
      className={cn(
        "overflow-hidden rounded-xl border",
        tone === "empty" && "border-dashed border-border bg-card/50",
        tone === "default" && "border-border bg-card",
      )}
    >
      <div role={bodyRole} className={bodyClassName}>
        {children}
      </div>
    </section>
  );
}

const PLACEHOLDER_BODY =
  "p-12 flex flex-col items-center justify-center gap-3 min-h-[300px]";

/** A row inside the embed panel. Not a card of its own: three free-standing
 *  cards with identical chrome was the same snippet drawn three times. */
function SnippetRow({
  label,
  icon: Icon,
  code,
  copied,
  onCopy,
}: {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  code: string;
  copied: boolean;
  onCopy: () => void;
}) {
  const t = useTranslations("badge");
  return (
    <div className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <span className="flex w-[86px] shrink-0 items-center gap-1.5 pt-1 text-xs font-medium text-muted-foreground">
        <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
        {label}
      </span>
      <pre className="min-w-0 flex-1 overflow-x-auto pt-1">
        <code className="text-xs font-mono text-foreground/80 whitespace-pre-wrap wrap-anywhere">
          {code}
        </code>
      </pre>
      <Button
        variant="ghost"
        size="sm"
        onClick={onCopy}
        aria-label={t("snippetCopyLabel", { label })}
        className="h-11 shrink-0 gap-1 px-2 text-xs sm:h-8"
      >
        {copied ? (
          <>
            <Check
              className="h-3 w-3 text-[hsl(var(--success))]"
              aria-hidden="true"
            />
            {t("copied")}
          </>
        ) : (
          <>
            <Copy className="h-3 w-3" aria-hidden="true" />
            {t("copy")}
          </>
        )}
      </Button>
      <CopiedAnnouncement copied={copied} noun={t("snippetNoun", { label })} />
    </div>
  );
}

export function BadgePreview({
  selected,
  token,
  generating,
  onScopeChange,
  onRevoked,
  onDirtyChange,
}: BadgePreviewProps) {
  const t = useTranslations("badge");
  if (!selected) {
    return (
      <PreviewFrame
        title={t("previewTitle")}
        tone="empty"
        bodyClassName={PLACEHOLDER_BODY}
      >
        <ImageIcon
          className="h-7 w-7 text-muted-foreground/50"
          aria-hidden="true"
        />
        <p className="text-sm text-muted-foreground text-center">
          {t("pickScan")}
        </p>
      </PreviewFrame>
    );
  }

  if (generating) {
    return (
      <PreviewFrame
        title={t("previewTitle")}
        bodyClassName={PLACEHOLDER_BODY}
        bodyRole="status"
      >
        <Loader2
          className="h-6 w-6 animate-spin text-primary"
          aria-hidden="true"
        />
        <p className="text-sm text-muted-foreground">{t("settingUp")}</p>
      </PreviewFrame>
    );
  }

  if (!token) {
    return (
      <EmptyState
        tone="error"
        icon={AlertTriangle}
        title={t("notGenerated")}
        description={t("notGeneratedBody")}
        className="min-h-[300px] justify-center"
      />
    );
  }

  // Keyed, so another scan or a reissued token starts from its own saved
  // options instead of the previous badge's draft.
  return (
    <BadgeWorkspace
      key={`${selected.url}|${token}`}
      selected={selected}
      token={token}
      onScopeChange={onScopeChange}
      onRevoked={onRevoked}
      onDirtyChange={onDirtyChange}
    />
  );
}

/** The stage height per badge height: twice the size, a little less on a phone. */
const STAGE_HEIGHT: Record<number, string> = {
  20: "h-8 sm:h-10",
  24: "h-10 sm:h-12",
  32: "h-12 sm:h-16",
};

function BadgeWorkspace({
  selected,
  token,
  onScopeChange,
  onRevoked,
  onDirtyChange,
}: Omit<BadgePreviewProps, "generating" | "selected" | "token"> & {
  selected: ScanEntry;
  token: string;
}) {
  const t = useTranslations("badge");
  const builder = useBadgeBuilder(selected.url);
  const { copied: copiedField, copy } = useCopyFeedback();
  const dirty = builder.changes > 0;
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const { loaded, draft } = builder;
  const preview = loaded?.preview ?? null;
  const host = preview?.data.host ?? getHostname(selected.url);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  // The image URL never changes: the options live with the badge.
  const badgeUrl = `${origin}${API.BADGE_IMAGE(token)}`;
  const shareUrl = `${origin}/shared/${token}`;
  const alt = badgeAltText(draft, host);
  const height = badgeHeight(draft);
  const htmlSnippet = `<a href="${shareUrl}" target="_blank" rel="noopener noreferrer" style="display: inline-block;"><img src="${badgeUrl}" alt="${alt}" height="${height}" style="border: 0;"/></a>`;
  const markdownSnippet = `[![${alt}](${badgeUrl})](${shareUrl})`;
  const images = loaded ? previewImages(draft, preview) : [];
  const stageHeight = STAGE_HEIGHT[preview ? height : 24];
  const minutes = BADGE_MAX_AGE_CAP_SECONDS / 60;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PreviewFrame title={t("previewTitle")}>
        <header className="flex items-center gap-3 border-b border-border px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex-1">
            <UrlDisplay url={selected.url} size="md" />
            <p className="m-0 mt-0.5 text-xs text-muted-foreground">
              {t("updatesOnScan")}
            </p>
          </div>
        </header>
        {(builder.failed ||
          builder.justSaved ||
          (loaded &&
            (!preview || (preview.scoreVersion ?? 0) < SCORE_VERSION))) && (
          <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:px-5">
            {builder.failed && (
              <InlineAlert
                tone="error"
                actions={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void builder.reload()}
                  >
                    {t("tryAgain")}
                  </Button>
                }
              >
                {t("builderLoadFailed")}
              </InlineAlert>
            )}
            {loaded && !preview && (
              <InlineAlert tone="warning" live="off">
                {t("noPublicScan")}
              </InlineAlert>
            )}
            {preview && (preview.scoreVersion ?? 0) < SCORE_VERSION && (
              <InlineAlert tone="info" live="off">
                {t("earlierScale")}
              </InlineAlert>
            )}
            {builder.justSaved && (
              <InlineAlert tone="success">
                {t("savedNote", { minutes })}
              </InlineAlert>
            )}
          </div>
        )}
        {/* The stage: the badge shown at twice its size on a checker, so its
            edges read on any page colour. Drawn by the image route's own
            renderers from the scan it resolves to, so it is the embed. */}
        <div className="flex flex-wrap items-end justify-center gap-6 bg-[repeating-conic-gradient(hsl(var(--muted)/0.5)_0%_25%,transparent_0%_50%)] bg-[length:16px_16px] px-4 py-10">
          {!loaded && !builder.failed ? (
            <span
              role="status"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t("loadingBadge")}
            </span>
          ) : builder.failed ? (
            /* oxlint-disable-next-line @next/next/no-img-element */
            <img
              src={badgeUrl}
              alt={t("badgeAlt", { app: APP_NAME })}
              className="h-10 w-auto max-w-full sm:h-12"
            />
          ) : (
            images.map(({ svg, captionKey }) => (
              <figure
                key={captionKey ?? "badge"}
                className="m-0 flex min-w-0 max-w-full flex-col items-center gap-2"
              >
                <a
                  href={shareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="max-w-full rounded-sm transition-opacity hover:opacity-90"
                >
                  {/* oxlint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={svgDataUrl(svg)}
                    alt={svgTitle(svg)}
                    data-badge-preview=""
                    className={cn(
                      "w-auto max-w-full object-contain",
                      stageHeight,
                    )}
                  />
                </a>
                {captionKey && (
                  <figcaption className="text-xs text-muted-foreground">
                    {t(captionKey)}
                  </figcaption>
                )}
              </figure>
            ))
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border px-4 py-3 sm:px-5">
          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="-my-1.5 inline-flex items-center gap-1.5 rounded-sm py-1.5 text-[13px] text-primary hover:underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            {t("viewFull")}
          </a>
          <span className="text-[13px] text-muted-foreground">
            {t("previewShown")}
          </span>
        </div>
        {loaded && <BadgeBuilderControls builder={builder} host={host} />}
      </PreviewFrame>

      {/* The snippets are what people came here to copy, so they sit directly
          under the preview. */}
      <section
        data-skeleton-section="embed"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <h2 className="m-0 border-b border-border px-4 py-3 text-base font-semibold tracking-tight text-foreground sm:px-5">
          {t("embedHeading")}
        </h2>
        <div className="divide-y divide-border/50">
          <SnippetRow
            label={t("snippetMarkdown")}
            icon={Code2}
            code={markdownSnippet}
            copied={copiedField === "md"}
            onCopy={() => copy(markdownSnippet, "md")}
          />
          <SnippetRow
            label="HTML"
            icon={Code2}
            code={htmlSnippet}
            copied={copiedField === "html"}
            onCopy={() => copy(htmlSnippet, "html")}
          />
          <SnippetRow
            label={t("snippetImageUrl")}
            icon={ImageIcon}
            code={badgeUrl}
            copied={copiedField === "url"}
            onCopy={() => copy(badgeUrl, "url")}
          />
        </div>
        <p className="m-0 border-t border-border/50 px-4 py-3 text-xs text-muted-foreground sm:px-5">
          {t("embedNote")}
        </p>
      </section>

      <section
        data-skeleton-section="settings"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <h2 className="m-0 border-b border-border px-4 py-3 text-base font-semibold tracking-tight text-foreground sm:px-5">
          {t("settingsHeading")}
        </h2>
        <div className="divide-y divide-border/50">
          <ScopeToggle
            url={selected.url}
            scope={selected.site_badge_scope ?? "user"}
            onScopeChange={onScopeChange}
          />
          <RevokeBadge scanId={selected.id} onRevoked={onRevoked} />
        </div>
      </section>

      {/* A settings page with a save bar, not an edit dialog (CLAUDE.md). */}
      <FloatingSaveBar
        count={builder.changes}
        onDiscard={builder.discard}
        onSave={builder.save}
      />
    </div>
  );
}
