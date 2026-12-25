"use client";

import { useState } from "react";
import { AvatarPicture } from "@/components/shared/avatar-picture";
import { useTranslations } from "next-intl";
import {
  Eye,
  MoreHorizontal,
  UserCog,
  UserMinus,
  Users,
  Plus,
  X,
  Mail,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { EditDialog } from "@/components/shared/edit-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { InfoHint } from "@/components/shared/info-hint";
import { ActionMenu } from "@/components/shared/action-menu";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { cn } from "@/lib/ui/utils";
import { useFormatters } from "@/lib/i18n/hooks";
import {
  TEAM_ROLES,
  STAFF_ROLES,
  STAFF_ROLE_LABELS,
  ROLE_BADGE_STYLES,
  hasTeamPermission,
  canAssignTeamRole,
} from "@/lib/config/client-constants";
import {
  type Member,
  type Invite,
  ROLE_ABILITY_KEYS,
  INVITABLE_ROLES,
  type TeamsT,
} from "./teams-types";
import { RolePill } from "./role-pill";
import { roleLabelOf } from "./use-role-text";

/** Save is for picking a different role the viewer may actually grant. */
export function canSaveRoleChange(
  current: string,
  picked: string,
  assignableRoles: readonly string[],
): boolean {
  return picked !== current && assignableRoles.includes(picked);
}

/** A role change is not cosmetic: it moves what somebody else can do. */
export function roleChangeDescription(
  label: string,
  current: string,
  picked: string,
  t: TeamsT,
): string {
  return picked === current
    ? t("changeRoleChoose", { name: label })
    : t("changeRoleBecomes", { name: label, role: roleLabelOf(t, picked) });
}

/**
 * Which row actions this viewer gets on a member, as the menu offered them
 * before it became an ActionMenu. View scans is everyone's. Change role needs
 * manage_members, a handler, someone other than yourself who is not the owner,
 * and the ceiling in both directions (canAssignTeamRole on the member's current
 * role, and at least one role you could grant). Remove needs manage_members on
 * anyone but the owner; PATCH and DELETE /teams/members check the same rules
 * server-side, so hiding an item is presentation, not the gate.
 */
export function memberActions(
  m: Member,
  currentRole: string,
  currentUserId: number | undefined,
  assignableRoles: readonly string[],
  canChangeRoles: boolean,
): { changeRole: boolean; remove: boolean } {
  const canManage = hasTeamPermission(currentRole, "manage_members");
  return {
    changeRole:
      canManage &&
      m.role !== TEAM_ROLES.OWNER &&
      canChangeRoles &&
      m.user_id !== currentUserId &&
      // The ceiling applies to the CURRENT role too: a manager must not be
      // able to demote an admin it cannot itself assign.
      canAssignTeamRole(currentRole, m.role) &&
      assignableRoles.length > 0,
    remove: canManage && m.role !== TEAM_ROLES.OWNER,
  };
}

export function ChangeRoleDialog({
  member,
  assignableRoles,
  onChangeRole,
  onClose,
}: {
  member: Member;
  assignableRoles: readonly string[];
  /** Resolves once the role changed and throws an Error carrying the reason
   *  when it did not: the dialog shows that message and stays open. */
  onChangeRole: (userId: number, role: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations("teams");
  // Mounted only while open, so it always starts on the member's saved role.
  const [role, setRole] = useState(member.role);
  const label = member.name || member.email;

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("changeRoleTitle")}
      description={roleChangeDescription(label, member.role, role, t)}
      size="sm"
      dirty={role !== member.role}
      canSave={canSaveRoleChange(member.role, role, assignableRoles)}
      saveLabel={t("changeRoleTitle")}
      onSave={() => onChangeRole(member.user_id, role)}
    >
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <legend className="sr-only">
          {t("changeRoleFor", { name: label })}
        </legend>
        {/* Most privileged first, the order team-role.html reads in. */}
        {[...assignableRoles].reverse().map((r) => {
          const checked = role === r;
          return (
            <label
              key={r}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors",
                checked
                  ? "border-primary bg-primary/5"
                  : "border-border hover:border-muted-foreground/50",
              )}
            >
              <input
                type="radio"
                name="member-role"
                value={r}
                checked={checked}
                onChange={() => setRole(r)}
                autoFocus={r === member.role}
                className="mt-1"
              />
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-sm font-semibold capitalize text-foreground">
                  {roleLabelOf(t, r)}
                  {r === member.role && (
                    <span className="rounded-md bg-muted px-1.5 text-[11px] font-medium normal-case leading-normal text-muted-foreground">
                      {t("changeRoleCurrent")}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {t(ROLE_ABILITY_KEYS[r])}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>
    </EditDialog>
  );
}

/** One member row's box, shared by the row and its skeleton so the swap does
 *  not move anything: 36px avatar, two lines, the role tag, the menu. */
const ROW = "flex min-h-[60px] items-center gap-3 px-4 py-2.5";

function MembersSkeleton() {
  const t = useTranslations("teams");
  return (
    <SkeletonRegion label={t("loadingMembers")}>
      <div className="divide-y divide-border/70">
        {["48%", "65%", "52%", "69%"].map((w, i) => (
          <div key={i} className={ROW}>
            <SkeletonBlock width={36} height={36} className="rounded-full" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <SkeletonBlock width={w} height={20} />
              <SkeletonBlock width="40%" height={16} />
            </div>
            <SkeletonBlock width={56} height={18} />
            <span className="w-11 sm:w-8" aria-hidden />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

interface TeamMembersListProps {
  members: Member[];
  invites: Invite[];
  loading: boolean;
  /** Set when the members request failed. A team always contains at least its
   *  owner, so an empty list is not a state real data can produce: without
   *  this the panel renders an empty roster and looks authoritative. */
  loadError?: string | null;
  currentRole: string;
  /** The viewer's own user id: their row is tagged "you" and does not offer a
   *  role change, which PATCH /api/v3/teams/members refuses ("You can't change
   *  your own role."). */
  currentUserId?: number;
  onViewScans: (member: Member) => void;
  onRemoveMember: (userId: number) => void;
  onCancelInvite: (inviteId: number) => void;
  /** Change a teammate's role. Optional so the list still renders in any
   *  context that has nothing to wire it to. */
  onChangeRole?: (userId: number, role: string) => void | Promise<void>;
  /** Opens the invite dialog from the "just you" state. */
  onInvite?: () => void;
}

export function TeamMembersList({
  members,
  invites,
  loading,
  loadError = null,
  currentRole,
  currentUserId,
  onViewScans,
  onRemoveMember,
  onCancelInvite,
  onChangeRole,
  onInvite,
}: TeamMembersListProps) {
  const t = useTranslations("teams");
  const fmt = useFormatters();
  const [roleTarget, setRoleTarget] = useState<Member | null>(null);
  const canManage = hasTeamPermission(currentRole, "manage_members");
  // Only the roles this viewer may actually grant. The team roles are a
  // partial order rather than a ladder, so this is the same subset relation
  // the API enforces (canAssignTeamRole), not a rank comparison: offering a
  // role the caller cannot assign would just produce a 403 on click.
  const assignableRoles = INVITABLE_ROLES.filter((r) =>
    canAssignTeamRole(currentRole, r),
  );

  // Nobody else yet and nobody invited (team-just-you.html): the roster of one
  // is replaced by the reason to invite someone.
  if (!loading && !loadError && members.length === 1 && invites.length === 0) {
    return (
      <div data-skeleton-section="members">
        <EmptyState
          icon={Users}
          title={t("justYouTitle")}
          description={t("justYouBody")}
          action={
            canManage && onInvite ? (
              <Button
                size="sm"
                className="h-11 gap-1.5 sm:h-8"
                onClick={onInvite}
                data-primary-action
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {t("inviteSomeone")}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <>
      <section
        data-skeleton-section="members"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="flex items-center gap-1.5 border-b border-border px-4 py-3.5">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("membersHeading")}
            {!loading && !loadError && (
              <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">
                {members.length}
              </span>
            )}
          </h2>
          <InfoHint label={t("aboutRoles")}>{t("aboutRolesBody")}</InfoHint>
        </div>

        {loading ? (
          <MembersSkeleton />
        ) : loadError ? (
          <div className="px-5 py-10 text-center" role="alert">
            <p className="text-sm text-destructive">{loadError}</p>
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {members.map((m) => {
              const label = m.name || m.email;
              const can = memberActions(
                m,
                currentRole,
                currentUserId,
                assignableRoles,
                !!onChangeRole,
              );
              return (
                <li key={m.user_id} className={ROW}>
                  <AvatarPicture
                    src={m.avatar_url}
                    alt=""
                    width={36}
                    height={36}
                    loading="lazy"
                    className="h-9 w-9 shrink-0 rounded-full object-cover"
                    fallback={
                      <div
                        aria-hidden="true"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-foreground"
                      >
                        {label[0].toUpperCase()}
                      </div>
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <p
                        title={label}
                        className="truncate text-sm font-semibold text-foreground"
                      >
                        {label}
                      </p>
                      {m.user_id === currentUserId && (
                        <span className="rounded-md bg-muted px-1.5 text-[11px] font-medium leading-normal text-muted-foreground">
                          {t("youTag")}
                        </span>
                      )}
                      {m.staff_role &&
                        m.staff_role !== STAFF_ROLES.USER &&
                        ROLE_BADGE_STYLES[m.staff_role] && (
                          <span
                            className={cn(
                              "inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-semibold uppercase tracking-wider border shrink-0",
                              ROLE_BADGE_STYLES[m.staff_role],
                            )}
                          >
                            {STAFF_ROLE_LABELS[m.staff_role] || m.staff_role}
                          </span>
                        )}
                    </div>
                    {/* Only when there is a real name above it: a member with
                        no name on file shows the address as the name. */}
                    {m.name && (
                      <p
                        title={m.email}
                        className="truncate font-mono text-xs text-muted-foreground"
                      >
                        {m.email}
                      </p>
                    )}
                  </div>

                  <RolePill role={m.role} />

                  <ActionMenu
                    label={t("actionsFor", { name: label })}
                    trigger={
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-11 w-11 sm:h-8 sm:w-8 p-0 shrink-0"
                        aria-label={t("actionsFor", { name: label })}
                      >
                        <MoreHorizontal
                          className="h-4 w-4"
                          aria-hidden="true"
                        />
                      </Button>
                    }
                    items={[
                      {
                        key: "scans",
                        label: t("viewScans"),
                        icon: Eye,
                        onSelect: () => onViewScans(m),
                      },
                      { separator: true },
                      {
                        key: "role",
                        label: t("changeRoleItem"),
                        icon: UserCog,
                        hidden: !can.changeRole,
                        // A frame late: the menu hands focus back to this
                        // row's trigger as it closes, and the dialog records
                        // its opener when it mounts.
                        onSelect: () =>
                          requestAnimationFrame(() => setRoleTarget(m)),
                      },
                      { separator: true },
                      {
                        key: "remove",
                        label: t("remove"),
                        icon: UserMinus,
                        danger: true,
                        hidden: !can.remove,
                        onSelect: () => onRemoveMember(m.user_id),
                      },
                    ]}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {roleTarget && onChangeRole && (
        <ChangeRoleDialog
          member={roleTarget}
          assignableRoles={assignableRoles}
          onChangeRole={onChangeRole}
          onClose={() => setRoleTarget(null)}
        />
      )}

      {invites.length > 0 && (
        <section
          data-skeleton-section="pending-invites"
          className="overflow-hidden rounded-xl border border-border bg-card"
        >
          <div className="border-b border-border px-4 py-3.5">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {t("pendingInvitesHeading")}
              <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">
                {invites.length}
              </span>
            </h2>
          </div>
          <ul className="divide-y divide-border/70">
            {invites.map((inv) => (
              <li
                key={inv.id}
                className="flex min-h-[52px] items-center gap-3 px-4 py-2.5"
              >
                <div
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted"
                >
                  <Mail className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    title={inv.email}
                    className="truncate font-mono text-sm font-medium text-foreground"
                  >
                    {inv.email}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("inviteExpires", {
                      date: fmt.date(inv.expires_at) ?? "",
                    })}
                  </p>
                </div>
                <RolePill role={inv.role} />
                {canManage && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-11 w-11 sm:h-8 sm:w-8 p-0 text-muted-foreground hover:text-destructive shrink-0"
                    onClick={() => onCancelInvite(inv.id)}
                    aria-label={t("inviteWithdraw", { email: inv.email })}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
