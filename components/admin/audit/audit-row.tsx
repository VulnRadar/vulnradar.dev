import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import {
  useActorName,
  useAreaLabel,
  useRelativeTime,
  useActionSentence,
} from "@/components/admin/audit/use-audit-words";
import { TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/ui/utils";
import { ActionBadge } from "@/components/admin/shared/action-badge";
import { AdminLink } from "@/components/admin/shared/admin-link";
import { UserAvatar } from "@/components/admin/shared/user-avatar";
import { ActorCell } from "@/components/admin/audit/audit-actor";
import { AUDIT_SEVERITY_META } from "@/components/admin/config";
import { auditSeverityOf } from "@/components/admin/utils";
import type { AuditEntry } from "@/components/admin/types";
import { ROUTES } from "@/lib/config/client-constants";

export const focusRing =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

export interface AuditRowActions {
  /** Open this row's drawer. */
  onOpen: (id: number) => void;
  /** Narrow the log to one staff member. Absent: the actor is not a button. */
  onFilterAdmin?: (log: AuditEntry) => void;
  /** Narrow the log to one account. Absent: the avatar is not a button. */
  onFilterTarget?: (log: AuditEntry) => void;
  /** Whether this role holds VIEW_USERS, which the account page needs. */
  canOpenUsers: boolean;
}

/** True for a row the app or an outside service wrote rather than a person. */
export function isAutomated(log: AuditEntry): boolean {
  return log.actor_kind === "system" || log.actor_kind === "integration";
}

/**
 * The left edge of a row. A warning or critical row gets a solid rail in its
 * severity token, which is what replaced reading the word "destructive" off a
 * class name. An automated info row gets a dashed neutral rail, so "nobody did
 * this" is visible without a colour. Always drawn, transparent when benign, so
 * a loud row does not shift its neighbours by 2px.
 */
export function rowRail(log: AuditEntry): string {
  const severity = auditSeverityOf(log);
  if (severity !== "info") return AUDIT_SEVERITY_META[severity].rail;
  return isAutomated(log)
    ? "border-l-border border-dashed"
    : AUDIT_SEVERITY_META.info.rail;
}

function SubsystemTag({ log }: { log: AuditEntry }) {
  const areaLabel = useAreaLabel();
  if (!isAutomated(log) || !log.subsystem) return null;
  return (
    <span className="inline-flex shrink-0 items-center rounded-md border border-border/60 px-1.5 py-0.5 text-[11px] leading-none text-muted-foreground">
      {areaLabel(log.subsystem)}
    </span>
  );
}

function SeverityDot({ log }: { log: AuditEntry }) {
  const t = useTranslations();
  const severity = auditSeverityOf(log);
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "h-2 w-2 shrink-0 rounded-full",
          AUDIT_SEVERITY_META[severity].dot,
        )}
      />
      {severity !== "info" && (
        <span className="sr-only">
          {t(`adminActivity.severitySr.${severity}`)}
        </span>
      )}
    </>
  );
}

/** The event: severity dot, badge, area tag and the one-line sentence. */
function EventCell({ log }: { log: AuditEntry }) {
  const actionSentence = useActionSentence();
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityDot log={log} />
        <ActionBadge action={log.action} />
        <SubsystemTag log={log} />
      </div>
      <p className="max-w-[44ch] break-words text-xs text-muted-foreground">
        {actionSentence(log)}
      </p>
    </div>
  );
}

/** The thing the row acted on: an account, a named object, or nothing. */
export function AuditSubject({
  log,
  canOpenUsers,
  onFilterTarget,
}: {
  log: AuditEntry;
  canOpenUsers: boolean;
  onFilterTarget?: (log: AuditEntry) => void;
}) {
  const t = useTranslations("adminActivity.row");
  if (log.target_email) {
    const name = log.target_name || log.target_email.split("@")[0];
    return (
      <div className="flex min-w-0 items-center gap-2">
        {onFilterTarget && log.target_user_id !== null ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFilterTarget(log);
            }}
            title={t("filterOn", { email: log.target_email })}
            className={cn("flex items-center rounded-sm", focusRing)}
          >
            <UserAvatar
              name={log.target_name}
              email={log.target_email}
              size="sm"
              avatarUrl={log.target_avatar_url}
            />
          </button>
        ) : (
          <UserAvatar
            name={log.target_name}
            email={log.target_email}
            size="sm"
            avatarUrl={log.target_avatar_url}
          />
        )}
        {log.target_user_id && canOpenUsers ? (
          <AdminLink
            href={`${ROUTES.ADMIN}?tab=users&user=${log.target_user_id}`}
            onClick={(e) => e.stopPropagation()}
            title={t("open", { email: log.target_email })}
            className={cn(
              "max-w-[120px] truncate rounded-sm text-sm text-muted-foreground hover:text-foreground hover:underline",
              focusRing,
            )}
          >
            {name}
          </AdminLink>
        ) : (
          <span className="max-w-[120px] truncate text-sm text-muted-foreground">
            {name}
          </span>
        )}
      </div>
    );
  }
  if (log.target_type && log.target_ref) {
    return (
      <span className="block max-w-[160px] wrap-anywhere font-mono text-xs text-muted-foreground">
        {log.target_type}: {log.target_ref}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">-</span>;
}

function ActorButton({
  log,
  onFilterAdmin,
}: {
  log: AuditEntry;
  onFilterAdmin?: (log: AuditEntry) => void;
}) {
  const t = useTranslations("adminActivity.row");
  const actorName = useActorName();
  if (!onFilterAdmin || log.admin_id === null) {
    return <ActorCell log={log} className="max-w-[160px]" />;
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onFilterAdmin(log);
      }}
      title={t("filterBy", { name: actorName(log) })}
      className={cn(
        "flex max-w-[160px] items-center rounded-sm hover:underline",
        focusRing,
      )}
    >
      <ActorCell log={log} />
    </button>
  );
}

function RelativeTime({ log }: { log: AuditEntry }) {
  const t = useTranslations("adminActivity");
  const fmt = useFormatters();
  const relative = useRelativeTime();
  return (
    <time
      // The loading picture draws it on the server too, some seconds earlier.
      suppressHydrationWarning
      dateTime={log.created_at}
      title={
        fmt.dateTime(log.created_at, { seconds: true }) ?? t("unknownDate")
      }
      className="whitespace-nowrap text-xs text-muted-foreground"
    >
      {relative(log.created_at)}
    </time>
  );
}

/** One row of the desktop table. Five cells: the table head has five columns. */
export function AuditTableRow({
  log,
  selected,
  actions,
}: {
  log: AuditEntry;
  selected: boolean;
  actions: AuditRowActions;
}) {
  const open = () => actions.onOpen(log.id);
  return (
    <TableRow
      tabIndex={0}
      aria-haspopup="dialog"
      data-audit-row={log.id}
      data-actor-kind={log.actor_kind ?? "staff"}
      className={cn(
        "group cursor-pointer border-border/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        isAutomated(log) && "bg-muted/20",
        selected && "bg-muted/40",
      )}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
    >
      <TableCell className={cn("border-l-2 px-5 py-4", rowRail(log))}>
        <EventCell log={log} />
      </TableCell>
      <TableCell className="px-3 py-4">
        <ActorButton log={log} onFilterAdmin={actions.onFilterAdmin} />
      </TableCell>
      <TableCell className="px-3 py-4">
        <AuditSubject
          log={log}
          canOpenUsers={actions.canOpenUsers}
          onFilterTarget={actions.onFilterTarget}
        />
      </TableCell>
      <TableCell className="px-3 py-4">
        <RelativeTime log={log} />
      </TableCell>
      <TableCell className="px-3 py-4">
        <ChevronRight
          className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          aria-hidden="true"
        />
      </TableCell>
    </TableRow>
  );
}

/** One row of the phone list: a card that opens the same drawer. */
export function AuditCard({
  log,
  selected,
  actions,
}: {
  log: AuditEntry;
  selected: boolean;
  actions: AuditRowActions;
}) {
  return (
    <div
      data-audit-row={log.id}
      data-actor-kind={log.actor_kind ?? "staff"}
      className={cn(
        "border-l-2 p-4",
        rowRail(log),
        isAutomated(log) && "bg-muted/20",
        selected && "bg-muted/40",
      )}
    >
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => actions.onOpen(log.id)}
        className={cn(
          "block min-h-11 w-full space-y-3 rounded-sm text-left",
          focusRing,
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <ActorCell log={log} />
          <RelativeTime log={log} />
        </div>
        <EventCell log={log} />
      </button>
      {(log.target_email || (log.target_type && log.target_ref)) && (
        <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <span aria-hidden="true">&rarr;</span>
          <AuditSubject
            log={log}
            canOpenUsers={actions.canOpenUsers}
            onFilterTarget={actions.onFilterTarget}
          />
        </div>
      )}
    </div>
  );
}
