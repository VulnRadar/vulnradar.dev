import { Cpu, Plug, UserX } from "lucide-react";
import { UserAvatar } from "@/components/admin/shared/user-avatar";
import { useActorName } from "@/components/admin/audit/use-audit-words";
import type { AuditEntry } from "@/components/admin/types";
import { cn } from "@/lib/ui/utils";

type ActorFields = Pick<
  AuditEntry,
  | "admin_name"
  | "admin_email"
  | "admin_avatar_url"
  | "actor_kind"
  | "actor_label"
>;

/**
 * The glyph standing in for an avatar when the row has no person to show: the
 * system, an outside service, or a staff account that has since been deleted.
 * Neutral tokens only, so "not a person" reads as different without borrowing
 * a severity colour.
 */
export function ActorGlyph({
  kind,
  size,
}: {
  kind: "system" | "integration" | "gone";
  size: "sm" | "md";
}) {
  const Icon = kind === "system" ? Cpu : kind === "integration" ? Plug : UserX;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
        size === "sm" ? "h-7 w-7" : "h-9 w-9",
      )}
    >
      <Icon className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} />
    </span>
  );
}

/**
 * Who a row says acted: an avatar and a name for a person, a glyph and a
 * label for everyone else. The one place every fallback lives ("System", an
 * integration's name, "Former staff member", "Unknown"), so no
 * caller dereferences admin_email and no row can throw in render.
 */
export function ActorCell({
  log,
  size = "sm",
  showEmail = false,
  className,
}: {
  log: ActorFields;
  size?: "sm" | "md";
  /** Under the name, for the drawer. A row without an email shows nothing there. */
  showEmail?: boolean;
  className?: string;
}) {
  const name = useActorName()(log);
  const kind = log.actor_kind ?? "staff";
  const email = log.admin_email;

  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      {email ? (
        <UserAvatar
          name={log.admin_name}
          email={email}
          size={size}
          avatarUrl={log.admin_avatar_url}
        />
      ) : (
        <ActorGlyph
          kind={kind === "system" || kind === "integration" ? kind : "gone"}
          size={size}
        />
      )}
      <span className="min-w-0">
        <span className="block truncate text-sm text-foreground">{name}</span>
        {showEmail && email && (
          <span className="block truncate font-mono text-xs text-muted-foreground">
            {email}
          </span>
        )}
      </span>
    </span>
  );
}
