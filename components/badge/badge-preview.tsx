"use client";

import { useState } from "react";
import {
  Loader2,
  ImageIcon,
  AlertTriangle,
  ExternalLink,
  Code2,
  Copy,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { API, APP_NAME } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import { EmptyState } from "@/components/shared/empty-state";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { UrlDisplay } from "@/components/shared/url-display";
import type { ScanEntry } from "./badge-types";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";

interface BadgePreviewProps {
  selected: ScanEntry | null;
  token: string | null;
  generating: boolean;
  onScopeChange?: (scope: "user" | "global") => void;
  /** Called after a successful revoke so the page can drop the dead token. */
  onRevoked?: (scanId: number) => void;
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
        setError(data?.error || "Could not turn this badge off. Try again.");
        return;
      }
      setConfirming(false);
      onRevoked?.(scanId);
    } catch {
      setError("Could not turn this badge off. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="min-w-0">
          <p className="m-0 text-sm font-semibold text-foreground">
            Turn this badge off
          </p>
          <p className="m-0 mt-1 text-[13px] leading-relaxed text-muted-foreground">
            The image stops loading anywhere you embedded it and its link stops
            resolving. You can generate a new badge for this site later, with a
            new token.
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
          Turn it off
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title="Turn this badge off?"
        description="The image stops loading anywhere you have embedded it, and the share link it points at stops resolving. You can generate a badge for this site again afterwards, but it gets a new address, so any embed you have already placed stays broken."
        confirmLabel="Turn it off"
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
      setError(
        data?.error || "Could not change this setting. Nothing was changed.",
      );
    } catch {
      setError("Could not reach the server. Nothing was changed.");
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
              Update from anyone&apos;s scan
            </label>
            <InfoHint label="About updating from anyone's scan">
              {isGlobal
                ? "Their notes and identity stay private, only the findings summary shows."
                : "Turn this on if other people also scan it and you want the badge to stay current either way."}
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
          {isGlobal
            ? "On: the badge shows the newest scan of this URL by anyone, not just you."
            : "Off: the badge only updates when you scan this URL yourself."}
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
  return (
    <div className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <span className="flex w-[86px] shrink-0 items-center gap-1.5 pt-1 text-xs font-medium text-muted-foreground">
        <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
        {label}
      </span>
      <pre className="min-w-0 flex-1 overflow-x-auto pt-1">
        <code className="text-xs font-mono text-foreground/80 whitespace-pre-wrap break-all">
          {code}
        </code>
      </pre>
      <Button
        variant="ghost"
        size="sm"
        onClick={onCopy}
        aria-label={`Copy the ${label} snippet`}
        className="h-11 shrink-0 gap-1 px-2 text-xs sm:h-8"
      >
        {copied ? (
          <>
            <Check
              className="h-3 w-3 text-[hsl(var(--success))]"
              aria-hidden="true"
            />
            Copied
          </>
        ) : (
          <>
            <Copy className="h-3 w-3" aria-hidden="true" />
            Copy
          </>
        )}
      </Button>
      <CopiedAnnouncement copied={copied} noun={`${label} snippet`} />
    </div>
  );
}

export function BadgePreview({
  selected,
  token,
  generating,
  onScopeChange,
  onRevoked,
}: BadgePreviewProps) {
  const { copied: copiedField, copy } = useCopyFeedback();

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const badgeUrl = token ? `${origin}${API.BADGE_IMAGE(token)}` : "";
  const shareUrl = token ? `${origin}/shared/${token}` : "";
  const htmlSnippet = token
    ? `<a href="${shareUrl}" target="_blank" rel="noopener noreferrer" style="display: inline-block;"><img src="${badgeUrl}" alt="Secured by ${APP_NAME}" style="border: 0;"/></a>`
    : "";
  const markdownSnippet = token
    ? `[![Secured by ${APP_NAME}](${badgeUrl})](${shareUrl})`
    : "";

  if (!selected) {
    return (
      <PreviewFrame
        title="Badge preview"
        tone="empty"
        bodyClassName={PLACEHOLDER_BODY}
      >
        <ImageIcon
          className="h-7 w-7 text-muted-foreground/50"
          aria-hidden="true"
        />
        <p className="text-sm text-muted-foreground text-center">
          Pick a scan to preview its badge
        </p>
      </PreviewFrame>
    );
  }

  if (generating) {
    return (
      <PreviewFrame
        title="Badge preview"
        bodyClassName={PLACEHOLDER_BODY}
        bodyRole="status"
      >
        <Loader2
          className="h-6 w-6 animate-spin text-primary"
          aria-hidden="true"
        />
        <p className="text-sm text-muted-foreground">Setting up your badge</p>
      </PreviewFrame>
    );
  }

  if (!token) {
    return (
      <EmptyState
        tone="error"
        icon={AlertTriangle}
        title="The badge did not generate"
        description="Pick the scan again to retry."
        className="min-h-[300px] justify-center"
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PreviewFrame title="Badge preview">
        <header className="flex items-center gap-3 border-b border-border px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex-1">
            <UrlDisplay url={selected.url} size="md" />
            <p className="m-0 mt-0.5 text-xs text-muted-foreground">
              Updates on every new scan of this URL.
            </p>
          </div>
        </header>
        {/* The stage: the badge shown at twice its size on a checker, so its
            edges read on any page colour. The image is the endpoint's own, so
            what is shown is what an embed loads. */}
        <div className="flex items-center justify-center bg-[repeating-conic-gradient(hsl(var(--muted)/0.5)_0%_25%,transparent_0%_50%)] bg-[length:16px_16px] px-4 py-10">
          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-sm transition-opacity hover:opacity-90"
          >
            {/* oxlint-disable-next-line @next/next/no-img-element */}
            <img
              src={badgeUrl}
              alt={`Secured by ${APP_NAME}`}
              className="h-10 w-auto max-w-full sm:h-12"
            />
          </a>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border px-4 py-3 sm:px-5">
          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="-my-1.5 inline-flex items-center gap-1.5 rounded-sm py-1.5 text-[13px] text-primary hover:underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            View full scan results
          </a>
          <span className="text-[13px] text-muted-foreground">
            Preview, shown larger. Links to the shared report.
          </span>
        </div>
      </PreviewFrame>

      {/* The snippets are what people came here to copy, so they sit directly
          under the preview. */}
      <section
        data-skeleton-section="embed"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <h2 className="m-0 border-b border-border px-4 py-3 text-base font-semibold tracking-tight text-foreground sm:px-5">
          Embed code
        </h2>
        <div className="divide-y divide-border/50">
          <SnippetRow
            label="Markdown"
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
            label="Image URL"
            icon={ImageIcon}
            code={badgeUrl}
            copied={copiedField === "url"}
            onCopy={() => copy(badgeUrl, "url")}
          />
        </div>
      </section>

      <section
        data-skeleton-section="settings"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <h2 className="m-0 border-b border-border px-4 py-3 text-base font-semibold tracking-tight text-foreground sm:px-5">
          Settings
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
    </div>
  );
}
