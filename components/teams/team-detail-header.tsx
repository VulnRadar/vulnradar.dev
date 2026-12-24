"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowLeft,
  Award,
  Pencil,
  Plus,
  MoreHorizontal,
  Trash2,
  LogOut,
} from "lucide-react";
import { type EditSaveOutcome } from "@/components/shared/edit-dialog";
import { ActionMenu } from "@/components/shared/action-menu";
import { InlineAlert } from "@/components/shared/inline-alert";
import { Button } from "@/components/ui/button";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import {
  canAssignTeamRole,
  hasTeamPermission,
} from "@/lib/config/client-constants";
import { type Member, type Team, type TeamsT } from "./teams-types";
import { RolePill } from "./role-pill";
import { TeamAvatar } from "./team-avatar";
import { TeamAvatarPicker } from "./team-avatar-picker";
import { RenameTeamDialog } from "./rename-team-dialog";
import { TransferOwnershipDialog } from "./transfer-ownership-dialog";

/** What a role can and cannot do here, said once under the header for anyone
 *  who is not the owner, so a control that is missing reads as a rule rather
 *  than as a bug (team-role-*.html, the permission note of access-states).
 *  The keys of the sentences; the owner has none. */
const ROLE_NOTE_KEYS: Record<string, string> = {
  admin: "noteAdmin",
  manager: "noteManager",
  operator: "noteOperator",
  member: "noteMember",
  viewer: "noteViewer",
};

/**
 * The note for this role, naming who could change it when this role cannot
 * manage people: the members whose role holds manage_members and sits above
 * yours under the same ceiling PATCH /teams/members enforces. Empty for the
 * owner, and for a role the table does not know.
 */
export function roleNote(
  role: string,
  members: readonly Member[],
  ownUserId: number | undefined,
  t: TeamsT,
  locale = "en",
): string {
  const noteKey = ROLE_NOTE_KEYS[role];
  if (!noteKey) return "";
  const note = t(noteKey);
  if (hasTeamPermission(role, "manage_members")) return note;
  const granters = members
    .filter(
      (m) =>
        m.user_id !== ownUserId &&
        m.role !== role &&
        hasTeamPermission(m.role, "manage_members") &&
        canAssignTeamRole(m.role, role),
    )
    .slice(0, 3)
    .map((m) => m.name || m.email);
  if (granters.length === 0) return note;
  const names = new Intl.ListFormat(locale, {
    style: "long",
    type: "conjunction",
  }).format(granters);
  return t("noteChangeableBy", { note, names });
}

interface TeamDetailHeaderProps {
  team: Team;
  currentRole: string;
  memberCount: number;
  /** Left out by the loading picture, which keeps the page's own control. */
  onBack?: () => void;
  /** Throws an Error carrying the reason when the rename is refused. */
  onRename: (name: string) => Promise<void>;
  onInvite: () => void;
  onDelete: () => void;
  onLeave: () => void;
  /** The team's picture changed: the new URL, or null when it was cleared. */
  onAvatarChange: (avatarUrl: string | null) => void;
  onAvatarError: (message: string) => void;
  /** The roster, for picking who a transfer of ownership goes to and for
   *  naming who can change a role that cannot manage people. */
  members?: readonly Member[];
  /** The signed-in account, so the transfer dialog can ask for its address
   *  and the role note leaves it out of "who can change your role". */
  ownUserId?: number;
  ownEmail?: string;
  /** Hand the team to this member (PATCH /api/v3/teams { teamId,
   *  newOwnerId }). Throws, or returns { ok: false, error }, with the reason
   *  when it is refused. Without it the owner's menu has no transfer item. */
  onTransferOwnership?: (
    newOwnerId: number,
  ) => EditSaveOutcome | Promise<EditSaveOutcome>;
}

export function TeamDetailHeader({
  team,
  currentRole,
  memberCount,
  onBack,
  onRename,
  onInvite,
  onDelete,
  onLeave,
  onAvatarChange,
  onAvatarError,
  members = [],
  ownUserId,
  ownEmail,
  onTransferOwnership,
}: TeamDetailHeaderProps) {
  const t = useTranslations("teams");
  const locale = useLocale();
  const [renaming, setRenaming] = useState(false);
  const [transferring, setTransferring] = useState(false);
  // "delete_team" is the owner's alone, and so is handing the team on: both
  // decide who answers for it. The route checks the same thing.
  const isOwner = hasTeamPermission(currentRole, "delete_team");
  // "manage_team" is the rename permission, and the picture rides with it: both
  // change how the team presents itself to everyone in it. PATCH /api/v3/teams
  // enforces the same check, so hiding the control here is presentation, not
  // the gate.
  const canRename = hasTeamPermission(currentRole, "manage_team");
  const canInvite = hasTeamPermission(currentRole, "manage_members");
  const note = currentRole
    ? roleNote(currentRole, members, ownUserId, t, locale)
    : "";

  return (
    <>
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className={cn(
            "inline-flex h-11 w-fit items-center gap-1.5 rounded-md border border-border/50 bg-muted/30 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:h-8",
            focus.ring,
          )}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {t("backToTeams")}
        </button>
      )}

      <section
        data-skeleton-section="team-header"
        className="rounded-xl border border-border bg-card px-5 py-5 sm:px-6"
      >
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex min-w-60 flex-1 items-center gap-3.5">
            <TeamAvatar
              name={team.name}
              avatarUrl={team.avatar_url}
              size={56}
              className="border border-border"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                {/* h1: opening a team replaces the list, so this is the only
                    page title on the detail view. Tier B, the in-app sub-page
                    scale. */}
                <h1 className="truncate text-xl font-semibold tracking-tight text-balance text-foreground sm:text-2xl">
                  {team.name}
                </h1>
                {canRename && (
                  <button
                    type="button"
                    onClick={() => setRenaming(true)}
                    aria-label={t("renameLabel")}
                    title={t("renameLabel")}
                    className={cn(
                      "flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:h-auto sm:w-auto sm:p-1.5",
                      focus.ring,
                    )}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              {/* currentRole is "" until the members request resolves, and
                  stays "" if it fails. The line waits for the real values
                  instead of stating "0 members" and a blank role as fact. */}
              {currentRole && (
                <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
                  {t.rich("memberSummary", {
                    count: memberCount,
                    pill: () => <RolePill role={currentRole} size="sm" />,
                  })}
                </p>
              )}
              {canRename && (
                <TeamAvatarPicker
                  team={team}
                  onChange={onAvatarChange}
                  onError={onAvatarError}
                />
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canInvite && (
              <Button
                variant="outline"
                className="h-11 gap-1.5 sm:h-9"
                onClick={onInvite}
                data-primary-action
                data-qa="team-invite"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t("invite")}
              </Button>
            )}
            <ActionMenu
              label={t("teamActions")}
              trigger={
                <Button
                  variant="outline"
                  className="h-11 w-11 sm:h-9 sm:w-9 p-0"
                  aria-label={t("teamActions")}
                  data-primary-action
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                </Button>
              }
              items={[
                {
                  key: "transfer",
                  label: t("transferOwnership"),
                  icon: Award,
                  hidden: !isOwner || !onTransferOwnership,
                  // A frame late: the menu hands focus back to its trigger as
                  // it closes, and the dialog records its opener when it mounts.
                  onSelect: () =>
                    requestAnimationFrame(() => setTransferring(true)),
                },
                { separator: true },
                {
                  key: "delete",
                  label: t("deleteTeam"),
                  icon: Trash2,
                  danger: true,
                  hidden: !isOwner,
                  onSelect: onDelete,
                },
                {
                  key: "leave",
                  label: t("leaveTeam"),
                  icon: LogOut,
                  danger: true,
                  hidden: isOwner,
                  onSelect: onLeave,
                },
              ]}
            />
          </div>
        </div>
      </section>

      {note && <InlineAlert tone="info">{note}</InlineAlert>}

      {renaming && (
        <RenameTeamDialog
          team={team}
          onRename={onRename}
          onClose={() => setRenaming(false)}
        />
      )}

      {transferring && isOwner && onTransferOwnership && (
        <TransferOwnershipDialog
          members={members}
          ownEmail={ownEmail}
          onTransfer={onTransferOwnership}
          onClose={() => setTransferring(false)}
        />
      )}
    </>
  );
}
