"use client";

import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  Link2,
} from "lucide-react";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import { AdminLink } from "@/components/admin/shared/admin-link";
import { ActorCell } from "@/components/admin/audit/audit-actor";
import { focusRing } from "@/components/admin/audit/audit-row";
import {
  AUDIT_SEVERITY_META,
  AUDIT_SUBSYSTEM_LABELS,
} from "@/components/admin/config";
import {
  auditEventLabel,
  auditSeverityOf,
  formatTimestamp,
  formatUtc,
  getActionSentence,
  getChangeDiff,
} from "@/components/admin/utils";
import type { AuditEntry } from "@/components/admin/types";
import { ROUTES } from "@/lib/config/client-constants";

export interface AuditDrawerState {
  /** The open row's id, or null when the drawer is shut. */
  id: number | null;
}

export type AuditDrawerAction =
  | { type: "open"; id: number }
  | { type: "close" }
  | { type: "prev" | "next"; ids: readonly number[] };

/**
 * Open, close, and step through the rows on the loaded page. Previous is the
 * row above (newer), next is the row below. At either end it stays where it
 * is rather than wrapping, and a row that is not on the page (opened from a
 * link) has no neighbours.
 */
export function auditDrawerReducer(
  state: AuditDrawerState,
  action: AuditDrawerAction,
): AuditDrawerState {
  switch (action.type) {
    case "open":
      return { id: action.id };
    case "close":
      return { id: null };
    case "prev":
    case "next": {
      if (state.id === null) return state;
      const at = action.ids.indexOf(state.id);
      if (at === -1) return state;
      const to = at + (action.type === "next" ? 1 : -1);
      return to < 0 || to >= action.ids.length ? state : { id: action.ids[to] };
    }
  }
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-2.5 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </dt>
      <dd className="min-w-0 break-words text-sm text-foreground">
        {children}
      </dd>
    </div>
  );
}

const linkClass = cn(
  "-my-1 inline-block rounded-sm py-1 text-xs text-primary hover:underline",
  focusRing,
);

function metadataValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function MetadataBlock({
  metadata: stored,
}: {
  metadata: Record<string, unknown>;
}) {
  // A secret setting's values stay hidden here as they do in the diff.
  const metadata =
    stored.secret === true
      ? { ...stored, from: "hidden", to: "hidden" }
      : stored;
  const [raw, setRaw] = useState(false);
  const { copied, copy } = useCopyFeedback();
  const json = JSON.stringify(metadata, null, 2);
  const entries = Object.entries(metadata);
  return (
    <section aria-label="Metadata" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Metadata
        </h3>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs"
            aria-pressed={raw}
            onClick={() => setRaw((v) => !v)}
          >
            {raw ? "Show as table" : "Show raw JSON"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 px-2 text-xs"
            onClick={() => copy(json)}
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            {copied ? "Copied" : "Copy"}
          </Button>
          <CopiedAnnouncement copied={copied} noun="metadata" />
        </div>
      </div>
      {raw ? (
        <pre className="max-h-72 overflow-auto rounded-lg border border-border/50 bg-muted/30 p-3 font-mono text-xs break-words whitespace-pre-wrap">
          {json}
        </pre>
      ) : (
        <dl className="divide-y divide-border/50 rounded-lg border border-border/50 bg-card/50 px-3">
          {entries.map(([key, value]) => (
            <div
              key={key}
              className="grid gap-0.5 py-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-3"
            >
              <dt className="break-words font-mono text-xs text-muted-foreground">
                {key}
              </dt>
              <dd className="min-w-0 break-words font-mono text-xs text-foreground">
                {metadataValue(value) || (
                  <span className="text-muted-foreground">empty</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function ChangeBlock({ log }: { log: AuditEntry }) {
  const diff = getChangeDiff(log);
  if (!diff) return null;
  const show = (v: string) => (diff.secret ? "hidden" : v || "(empty)");
  return (
    <section aria-label="What changed" className="space-y-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        What changed
      </h3>
      <div className="rounded-lg border border-border/50 bg-card/50 p-3">
        <p className="mb-2 break-words text-xs text-muted-foreground">
          {diff.field}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className="max-w-full wrap-anywhere border-destructive/20 bg-destructive/10 font-mono text-xs font-normal text-destructive"
          >
            {show(diff.from)}
          </Badge>
          <ArrowRight
            className="h-3 w-3 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <Badge
            variant="outline"
            className="max-w-full wrap-anywhere border-primary/20 bg-primary/10 font-mono text-xs font-normal text-primary"
          >
            {show(diff.to)}
          </Badge>
        </div>
      </div>
    </section>
  );
}

export interface AuditDrawerProps {
  /** The row to show, or null when the drawer is shut. */
  log: AuditEntry | null;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  canOpenUsers: boolean;
  /** Narrow the log to this IP. Absent: the control is not drawn. */
  onFilterIp?: (ip: string) => void;
  /** Narrow the log to this request id. Absent: the control is not drawn. */
  onFilterRequest?: (requestId: string) => void;
}

/**
 * The content of the drawer, apart from its sheet so a test can render it
 * (a Radix portal draws nothing on the server). Everything the row cannot say
 * in a line lives here, with the way to every related view (the same request,
 * the same IP, the account), so nothing in the log is a dead end.
 */
export function AuditDrawerPanel({
  log,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  canOpenUsers,
  onFilterIp,
  onFilterRequest,
}: AuditDrawerProps & { log: AuditEntry }) {
  const { copied, copy } = useCopyFeedback();
  const severity = auditSeverityOf(log);
  const sentence = getActionSentence(log);
  const hasMetadata = !!log.metadata && Object.keys(log.metadata).length > 0;
  const details = log.details && log.details !== sentence ? log.details : null;

  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "h-2 w-2 shrink-0 rounded-full",
              AUDIT_SEVERITY_META[severity].dot,
            )}
          />
          <SheetTitle>{auditEventLabel(log.action)}</SheetTitle>
          <Badge
            variant="outline"
            className={cn(
              "text-[11px] font-medium",
              AUDIT_SEVERITY_META[severity].cls,
            )}
          >
            {AUDIT_SEVERITY_META[severity].label}
          </Badge>
        </div>
        <SheetDescription className="break-words">{sentence}</SheetDescription>
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            onClick={() =>
              copy(
                `${window.location.origin}${ROUTES.ADMIN}?tab=audit&entry=${log.id}`,
              )
            }
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            {copied ? "Copied" : "Copy link"}
          </Button>
          <CopiedAnnouncement copied={copied} noun="link" />
        </div>
      </SheetHeader>

      <SheetBody className="space-y-5">
        <dl className="divide-y divide-border/50">
          <Fact label="When">
            <span className="block">
              {formatTimestamp(log.created_at, true)}
            </span>
            <span className="block font-mono text-xs text-muted-foreground">
              {formatUtc(log.created_at)}
            </span>
          </Fact>
          <Fact label="Actor">
            <ActorCell log={log} size="md" showEmail />
            <span className="mt-1 block text-xs text-muted-foreground">
              {log.actor_kind ?? "staff"}
            </span>
          </Fact>
          <Fact label="Subject">
            {log.target_email ? (
              log.target_user_id && canOpenUsers ? (
                <AdminLink
                  href={`${ROUTES.ADMIN}?tab=users&user=${log.target_user_id}`}
                  className={cn(
                    "rounded-sm text-primary hover:underline",
                    focusRing,
                  )}
                >
                  {log.target_name || log.target_email}
                </AdminLink>
              ) : (
                <span>{log.target_name || log.target_email}</span>
              )
            ) : log.target_type && log.target_ref ? (
              <span className="wrap-anywhere font-mono text-xs">
                {log.target_type}: {log.target_ref}
              </span>
            ) : (
              <span className="text-muted-foreground">None</span>
            )}
          </Fact>
          {log.subsystem && (
            <Fact label="Area">
              {AUDIT_SUBSYSTEM_LABELS[log.subsystem] ?? log.subsystem}
            </Fact>
          )}
          <Fact label="Severity">{AUDIT_SEVERITY_META[severity].label}</Fact>
          {log.ip_address && (
            <Fact label="IP">
              <span className="wrap-anywhere font-mono text-xs">
                {log.ip_address}
              </span>
              {onFilterIp && (
                <button
                  type="button"
                  className={cn(linkClass, "ml-3")}
                  onClick={() => onFilterIp(log.ip_address as string)}
                >
                  Filter to this IP
                </button>
              )}
            </Fact>
          )}
          {log.request_id && (
            <Fact label="Request">
              <span className="block wrap-anywhere font-mono text-xs">
                {log.request_id}
              </span>
              <span className="mt-1 flex flex-wrap gap-x-4">
                {onFilterRequest && (
                  <button
                    type="button"
                    className={linkClass}
                    onClick={() => onFilterRequest(log.request_id as string)}
                  >
                    Rows with this request id
                  </button>
                )}
                <AdminLink
                  href={`${ROUTES.ADMIN}?tab=error-logs&requestId=${encodeURIComponent(log.request_id)}`}
                  className={linkClass}
                >
                  Error logs for this request
                </AdminLink>
              </span>
            </Fact>
          )}
          <Fact label="Entry">
            <span className="font-mono text-xs">{log.id}</span>
          </Fact>
        </dl>

        <ChangeBlock log={log} />

        {details && (
          <section aria-label="Details" className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Details
            </h3>
            <p className="break-words rounded-lg border border-border/50 bg-card/50 p-3 text-sm leading-relaxed">
              {details}
            </p>
          </section>
        )}

        {hasMetadata ? (
          <MetadataBlock metadata={log.metadata as Record<string, unknown>} />
        ) : (
          <p className="text-xs text-muted-foreground">
            This entry carries no structured details.
          </p>
        )}
      </SheetBody>

      <SheetFooter className="sm:justify-between">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-11 gap-1.5 sm:h-9"
          disabled={!hasPrev}
          onClick={onPrev}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Previous
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-11 gap-1.5 sm:h-9"
          disabled={!hasNext}
          onClick={onNext}
        >
          Next
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </SheetFooter>
    </>
  );
}

/**
 * The detail view of one audit row: a sheet from the right on a desktop and
 * from the bottom on a phone.
 */
export function AuditDrawer(props: AuditDrawerProps) {
  const { log, onClose } = props;
  return (
    <Sheet open={log !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="w-full md:max-w-xl max-sm:inset-x-0 max-sm:inset-y-auto max-sm:bottom-0 max-sm:h-[92dvh] max-sm:rounded-t-xl max-sm:border-l-0 max-sm:border-t"
      >
        {log && <AuditDrawerPanel {...props} log={log} />}
      </SheetContent>
    </Sheet>
  );
}
