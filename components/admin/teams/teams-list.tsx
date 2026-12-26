"use client";

import React, { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import {
  RefreshCw,
  UsersRound,
  Eye,
  Pencil,
  Trash2,
  Crown,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { cn } from "@/lib/ui/utils";
import { ROLE_COLORS } from "@/components/teams/teams-types";
import { PaginationControl } from "@/components/ui/pagination-control";
import {
  SkeletonRegion,
  UserAvatar,
  EmptyState,
  TableScrollArea,
  DataTableSkeleton,
  RowListSkeleton,
  SortableHeader,
  AdminPanelHeader,
  type SortDirection,
} from "@/components/admin/shared";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ModalShell } from "@/components/ui/modal-shell";
import { useAdminPermissions } from "@/components/admin/hooks";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { RenameTeamDialog } from "@/components/teams/rename-team-dialog";
import { TransferTeamDialog } from "@/components/admin/teams/transfer-team-dialog";

interface Team {
  id: number;
  name: string;
  slug: string;
  owner_id: number;
  owner_email: string;
  owner_name: string | null;
  owner_avatar_url: string | null;
  member_count: number;
  created_at: string;
}

interface TeamMember {
  user_id: number;
  email: string;
  name: string | null;
  avatar_url: string | null;
  role: string;
}

type RenameResult = { ok: boolean; error?: string };

interface TeamsListProps {
  teams: Team[];
  teamsLoading: boolean;
  /**
   * Why the list is empty, when it is empty for a reason.
   *
   * "No teams yet" is a claim about the product. A permission denial or a
   * failed request is a claim about the request, and rendering the first when
   * the second happened is how a moderator concluded this deployment had no
   * teams: the tab opens for their role and the route refuses it.
   */
  teamsError?: string | null;
  teamsSearch: string;
  setTeamsSearch: (search: string) => void;
  fetchTeams: (page?: number, search?: string, pageSize?: number) => void;
  teamsTotalPages: number;
  /** Teams matching the search, across every page. Null before the first load. */
  teamsTotal?: number | null;
  teamsPage: number;
  teamsPageSize: number;
  setTeamsPageSize: (size: number) => void;
  /** Resolves with the outcome, so a refused rename keeps its dialog open. */
  handleTeamRename: (teamId: number, newName: string) => Promise<RenameResult>;
  handleTeamDelete: (teamId: number) => void;
  fetchTeamMembers: (teamId: number) => void;
  teamMembers: { team: Team; members: TeamMember[] } | null;
  setTeamMembers: (
    members: { team: Team; members: TeamMember[] } | null,
  ) => void;
  teamMembersLoading: boolean;
  /** Set when the member request failed, so the modal says so and offers a retry. */
  teamMembersError?: string | null;
  actionLoading: string | null;
  callerRole: string;
}

/**
 * The member list inside the team modal. Its own component so the three
 * outcomes of the request are distinct states: a failed request used to fall
 * through to "This team has no members", a claim about the team made out of
 * an outage, with no way to try again.
 */
export function TeamMembersBody({
  loading,
  error,
  members,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  members: TeamMember[];
  onRetry: () => void;
}) {
  const t = useTranslations("adminPeople.teams");
  return loading ? (
    // The modal lists members as separately bordered rows in a gap
    // stack: an avatar, a name over an address, and a role badge.
    // DataTableSkeleton drew one bordered block with a table header
    // bar across the top, which is not a shape this modal has.
    <SkeletonRegion label={t("loadingTeamMembers")}>
      <RowListSkeleton rows={4} lead="avatar" lines={1} boxed />
    </SkeletonRegion>
  ) : error ? (
    <div className="flex flex-col items-center gap-3 py-6 text-center">
      <p role="alert" className="text-sm text-muted-foreground">
        {error}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="h-9 gap-2"
        onClick={() => onRetry()}
      >
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        {t("tryAgain")}
      </Button>
    </div>
  ) : members.length === 0 ? (
    <p className="py-6 text-center text-sm text-muted-foreground">
      {t("noMembers")}
    </p>
  ) : (
    <div className="space-y-2">
      {members.map((member) => (
        <div
          key={member.user_id}
          className="flex items-center gap-3 p-3 rounded-lg bg-muted/30 border border-border/50 hover:bg-muted/50 transition-colors"
        >
          <UserAvatar
            name={member.name}
            email={member.email}
            size="sm"
            avatarUrl={member.avatar_url}
          />
          <div className="flex-1 min-w-0">
            <p
              title={member.name || member.email.split("@")[0]}
              className="text-sm font-medium text-foreground truncate"
            >
              {member.name || member.email.split("@")[0]}
            </p>
            <p
              title={member.email}
              className="text-xs text-muted-foreground truncate font-mono"
            >
              {member.email}
            </p>
          </div>
          <Badge
            variant="outline"
            className={cn(
              "text-[11px] px-2 py-0.5 font-medium capitalize",
              ROLE_COLORS[member.role] ||
                "bg-muted text-muted-foreground border-border",
            )}
          >
            {t.has(`role.${member.role}`)
              ? t(`role.${member.role}`)
              : member.role}
          </Badge>
        </div>
      ))}
    </div>
  );
}

export function TeamsList({
  teams,
  teamsLoading,
  teamsError = null,
  teamsSearch,
  setTeamsSearch,
  fetchTeams,
  teamsTotalPages,
  teamsTotal = null,
  teamsPage,
  teamsPageSize,
  setTeamsPageSize,
  handleTeamRename,
  handleTeamDelete,
  fetchTeamMembers,
  teamMembers,
  setTeamMembers,
  teamMembersLoading,
  teamMembersError = null,
  actionLoading,
  callerRole,
}: TeamsListProps) {
  const t = useTranslations("adminPeople.teams");
  const tCommon = useTranslations("adminShell.common");
  const fmt = useFormatters();
  const perms = useAdminPermissions(callerRole);
  const [renamingTeam, setRenamingTeam] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [transferringTeam, setTransferringTeam] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);
  // Track which team was clicked so modal opens instantly before data loads
  const [modalTeam, setModalTeam] = useState<Team | null>(null);
  const [teamSort, setTeamSort] = useState<{
    column: "members" | "created" | null;
    direction: SortDirection;
  }>({ column: null, direction: null });

  const openTeamModal = (team: Team) => {
    setModalTeam(team);
    fetchTeamMembers(team.id);
  };

  const closeTeamModal = () => {
    setModalTeam(null);
    setTeamMembers(null);
  };

  // Client-side sort of the currently loaded page of teams. Does not
  // trigger a refetch; only reorders what's already on screen.
  const sortedTeams = useMemo(() => {
    if (!teamSort.column || !teamSort.direction) return teams;
    const dir = teamSort.direction === "asc" ? 1 : -1;
    return [...teams].sort((a, b) => {
      if (teamSort.column === "members") {
        return (a.member_count - b.member_count) * dir;
      }
      // "created"
      return (
        (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) *
        dir
      );
    });
  }, [teams, teamSort]);

  const toggleTeamSort = (column: "members" | "created") => {
    setTeamSort((prev) => {
      if (prev.column !== column) return { column, direction: "asc" };
      if (prev.direction === "asc") return { column, direction: "desc" };
      return { column: null, direction: null };
    });
  };

  return (
    <>
      {/* Team members modal: rendered outside card flow to prevent layout shift */}
      {modalTeam && (
        <ModalShell
          open
          onClose={closeTeamModal}
          size="md"
          title={modalTeam.name}
          description={
            teamMembersLoading
              ? t("loadingMembers")
              : teamMembersError
                ? t("membersUnavailable")
                : t("memberCount", {
                    count: teamMembers?.members.length ?? 0,
                  })
          }
          icon={
            <UsersRound
              className="h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
          }
        >
          <TeamMembersBody
            loading={teamMembersLoading}
            error={teamMembersError}
            members={teamMembers?.members ?? []}
            onRetry={() => fetchTeamMembers(modalTeam.id)}
          />
        </ModalShell>
      )}

      <div className="space-y-4">
        {/* Teams table */}
        <Card data-skeleton-section="directory" className="overflow-hidden">
          <AdminPanelHeader
            icon={UsersRound}
            title={t("directoryTitle")}
            subtitle={t("directorySubtitle")}
            status={
              <Badge
                variant="secondary"
                className="text-[11px] font-medium h-5 px-2 tabular-nums"
              >
                {/* The teams behind the current search, across every page. It
                    showed the rows on screen, so a directory of 40 teams
                    badged itself 10. */}
                {teamsTotal ?? teams.length}
              </Badge>
            }
            actions={
              <Button
                variant="outline"
                size="sm"
                className="h-9 px-3 gap-2 border-border/40 shrink-0"
                onClick={() => fetchTeams(teamsPage, teamsSearch)}
                aria-label={t("refreshTeams")}
              >
                <RefreshCw
                  className={cn("h-4 w-4", teamsLoading && "animate-spin")}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">{tCommon("refresh")}</span>
              </Button>
            }
          >
            <ListSearchInput
              value={teamsSearch}
              onChange={setTeamsSearch}
              placeholder={t("search")}
              label={t("search")}
            />
          </AdminPanelHeader>
          <CardContent className="p-0">
            {teamsLoading ? (
              // teamsPageSize, not a literal six: the page size is a control
              // the operator can set to 25, and the placeholder then drew six
              // rows on the way to twenty-five.
              <SkeletonRegion label={t("loadingTeams")}>
                <DataTableSkeleton rows={teamsPageSize} />
              </SkeletonRegion>
            ) : teamsError ? (
              <EmptyState
                icon={UsersRound}
                title={t("loadFailed")}
                description={teamsError}
              />
            ) : teams.length === 0 ? (
              <EmptyState
                icon={UsersRound}
                title={teamsSearch ? t("noneFound") : t("noneYet")}
                description={
                  teamsSearch
                    ? t("noResults", { query: teamsSearch })
                    : t("emptyDescription")
                }
              />
            ) : (
              <>
                {/* Desktop table */}
                <div className="hidden md:block">
                  <TableScrollArea maxHeight="65vh">
                    <Table>
                      <TableHeader className="sticky top-0 z-20 bg-muted">
                        <TableRow className="border-y border-border/50 hover:bg-transparent">
                          <TableHead className="px-5 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {t("colTeam")}
                          </TableHead>
                          <TableHead className="px-4 h-10 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {t("colOwner")}
                          </TableHead>
                          <TableHead className="px-4 h-10 text-right">
                            <SortableHeader
                              label={t("colMembers")}
                              align="right"
                              active={teamSort.column === "members"}
                              direction={
                                teamSort.column === "members"
                                  ? teamSort.direction
                                  : null
                              }
                              onClick={() => toggleTeamSort("members")}
                            />
                          </TableHead>
                          <TableHead className="px-4 h-10">
                            <SortableHeader
                              label={t("colCreated")}
                              active={teamSort.column === "created"}
                              direction={
                                teamSort.column === "created"
                                  ? teamSort.direction
                                  : null
                              }
                              onClick={() => toggleTeamSort("created")}
                            />
                          </TableHead>
                          <TableHead className="px-5 h-10 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {tCommon("actions")}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {sortedTeams.map((team) => (
                          <TableRow
                            key={team.id}
                            className="border-border/40 group"
                          >
                            <TableCell className="px-5 py-4">
                              {/* The row had no colour anywhere: team, owner
                                   and date were three greys, so nothing in it
                                   read as the subject. The team gets a marker
                                   and the metadata drops a step. */}
                              <div className="flex items-center gap-3 min-w-0">
                                <div
                                  aria-hidden="true"
                                  className="h-8 w-8 shrink-0 rounded-md bg-primary/10 text-primary flex items-center justify-center text-xs font-semibold uppercase"
                                >
                                  {team.name.slice(0, 2)}
                                </div>
                                <div className="min-w-0">
                                  <p
                                    title={team.name}
                                    className="text-sm font-medium text-foreground truncate"
                                  >
                                    {team.name}
                                  </p>
                                  <p
                                    title={team.slug}
                                    className="text-xs text-muted-foreground font-mono truncate"
                                  >
                                    {team.slug}
                                  </p>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="px-4 py-4">
                              <div className="flex items-center gap-3">
                                <UserAvatar
                                  name={team.owner_name}
                                  email={team.owner_email}
                                  size="sm"
                                  avatarUrl={team.owner_avatar_url}
                                />
                                <div className="min-w-0">
                                  <p
                                    title={
                                      team.owner_name ||
                                      team.owner_email.split("@")[0]
                                    }
                                    className="text-sm text-muted-foreground truncate max-w-[140px]"
                                  >
                                    {team.owner_name ||
                                      team.owner_email.split("@")[0]}
                                  </p>
                                  <p
                                    title={team.owner_email}
                                    className="text-xs text-muted-foreground truncate max-w-[140px] font-mono"
                                  >
                                    {team.owner_email}
                                  </p>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="px-4 py-4 text-right">
                              <Badge className="px-2 py-0.5 text-[11px] font-medium tabular-nums bg-primary/10 text-primary border-primary/20">
                                {t("memberCount", {
                                  count: Number(team.member_count),
                                })}
                              </Badge>
                            </TableCell>
                            <TableCell className="px-4 py-4 text-sm text-muted-foreground whitespace-nowrap tabular-nums">
                              {fmt.date(team.created_at) ?? "-"}
                            </TableCell>
                            <TableCell className="px-5 py-4">
                              <div className="flex items-center gap-1 justify-end">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 gap-1.5 text-muted-foreground group-hover:text-foreground group-focus-within:text-foreground transition-colors"
                                  onClick={() => openTeamModal(team)}
                                  aria-label={t("viewMembersOf", {
                                    name: team.name,
                                  })}
                                >
                                  <Eye
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  <span className="text-xs">{t("view")}</span>
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 w-8 p-0 text-muted-foreground group-hover:text-foreground group-focus-within:text-foreground transition-colors"
                                  onClick={() =>
                                    setRenamingTeam({
                                      id: team.id,
                                      name: team.name,
                                    })
                                  }
                                  aria-label={t("renameTeam", {
                                    name: team.name,
                                  })}
                                >
                                  <Pencil
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </Button>
                                {perms.canManageTeams && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 w-8 p-0 text-muted-foreground group-hover:text-foreground group-focus-within:text-foreground transition-colors"
                                    onClick={() =>
                                      setTransferringTeam({
                                        id: team.id,
                                        name: team.name,
                                      })
                                    }
                                    aria-label={t("transferOf", {
                                      name: team.name,
                                    })}
                                  >
                                    <Crown
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                  </Button>
                                )}
                                {/* Every action is visible at rest. View and
                                    Rename used to be opacity-0 until hover,
                                    which left Delete, the one action that
                                    cascades to every member, as the only thing
                                    showing in the row. Delete is now the
                                    quietest of them and only turns red
                                    under the pointer, and it still confirms. */}
                                {perms.canDeleteUsers && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 w-8 p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive"
                                    onClick={() =>
                                      setConfirmDialog({
                                        title: t("deleteTeam"),
                                        description: t("deleteBody", {
                                          name: team.name,
                                          count: Number(team.member_count),
                                        }),
                                        confirmLabel: t("deleteTeam"),
                                        danger: true,
                                        onConfirm: () => {
                                          handleTeamDelete(team.id);
                                          setConfirmDialog(null);
                                        },
                                      })
                                    }
                                    aria-label={t("deleteTeamNamed", {
                                      name: team.name,
                                    })}
                                  >
                                    <Trash2
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableScrollArea>
                </div>

                {/* Mobile view */}
                <div className="md:hidden">
                  {sortedTeams.map((team) => (
                    <div
                      key={team.id}
                      className="px-5 py-4 border-b border-border/40 last:border-0 hover:bg-muted/50 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            aria-hidden="true"
                            className="h-8 w-8 shrink-0 rounded-md bg-primary/10 text-primary flex items-center justify-center text-xs font-semibold uppercase"
                          >
                            {team.name.slice(0, 2)}
                          </div>
                          <div className="min-w-0">
                            <p
                              title={team.name}
                              className="text-sm font-medium text-foreground truncate"
                            >
                              {team.name}
                            </p>
                            <p
                              title={team.slug}
                              className="text-xs text-muted-foreground font-mono truncate"
                            >
                              {team.slug}
                            </p>
                          </div>
                        </div>
                        <Badge className="text-xs font-medium shrink-0 tabular-nums bg-primary/10 text-primary border-primary/20">
                          {t("memberCount", {
                            count: Number(team.member_count),
                          })}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-3 mb-3">
                        <UserAvatar
                          name={team.owner_name}
                          email={team.owner_email}
                          size="sm"
                          avatarUrl={team.owner_avatar_url}
                        />
                        <div className="min-w-0">
                          <p
                            title={
                              team.owner_name || team.owner_email.split("@")[0]
                            }
                            className="text-sm text-muted-foreground truncate"
                          >
                            {team.owner_name || team.owner_email.split("@")[0]}
                          </p>
                          <p
                            title={team.owner_email}
                            className="text-xs text-muted-foreground truncate font-mono"
                          >
                            {team.owner_email}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground mb-3">
                        <span className="tabular-nums">
                          {t("createdOn", {
                            date: fmt.monthDay(team.created_at) ?? "-",
                          })}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs flex-1 border-border/40"
                          onClick={() => openTeamModal(team)}
                          aria-label={t("viewMembersOf", { name: team.name })}
                        >
                          <Eye className="h-3 w-3 mr-1.5" aria-hidden="true" />{" "}
                          {t("viewMembers")}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-11 w-11 sm:h-8 sm:w-8 p-0 border-border/40"
                          onClick={() =>
                            setRenamingTeam({ id: team.id, name: team.name })
                          }
                          aria-label={t("renameTeam", { name: team.name })}
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                        </Button>
                        {perms.canManageTeams && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-11 w-11 sm:h-8 sm:w-8 p-0 border-border/40"
                            onClick={() =>
                              setTransferringTeam({
                                id: team.id,
                                name: team.name,
                              })
                            }
                            aria-label={t("transferOf", { name: team.name })}
                          >
                            <Crown className="h-3 w-3" aria-hidden="true" />
                          </Button>
                        )}
                        {perms.canDeleteUsers && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-11 w-11 sm:h-8 sm:w-8 p-0 border-destructive/30 text-destructive hover:bg-destructive/10"
                            onClick={() =>
                              setConfirmDialog({
                                title: t("deleteTeam"),
                                description: t("deleteBody", {
                                  name: team.name,
                                  count: Number(team.member_count),
                                }),
                                confirmLabel: t("deleteTeam"),
                                danger: true,
                                onConfirm: () => {
                                  handleTeamDelete(team.id);
                                  setConfirmDialog(null);
                                },
                              })
                            }
                            aria-label={t("deleteTeamNamed", {
                              name: team.name,
                            })}
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
            {/* Pagination */}
            {!teamsLoading &&
              !teamsError &&
              (teams.length > 0 || teamsPage > 1) && (
                <div className="px-5 py-4 border-t border-border/40 bg-muted/20">
                  <PaginationControl
                    currentPage={teamsPage}
                    totalPages={teamsTotalPages}
                    onPageChange={(p) => fetchTeams(p)}
                    pageSize={teamsPageSize}
                    onPageSizeChange={(s) => {
                      setTeamsPageSize(s);
                      // Pass s explicitly: the state update has not committed
                      // yet, so fetchTeams would still read the old size.
                      fetchTeams(1, undefined, s);
                    }}
                  />
                </div>
              )}
          </CardContent>
        </Card>

        {/* Confirm dialog */}
        <ConfirmDialog
          open={!!confirmDialog}
          title={confirmDialog?.title || ""}
          description={confirmDialog?.description || ""}
          confirmLabel={confirmDialog?.confirmLabel ?? ""}
          danger={confirmDialog?.danger}
          onConfirm={confirmDialog?.onConfirm || (() => {})}
          onCancel={() => setConfirmDialog(null)}
        />
        {renamingTeam && (
          <RenameTeamDialog
            team={renamingTeam}
            onRename={(name) => handleTeamRename(renamingTeam.id, name)}
            onClose={() => setRenamingTeam(null)}
          />
        )}
        {transferringTeam && (
          <TransferTeamDialog
            team={transferringTeam}
            onClose={() => setTransferringTeam(null)}
            onTransferred={() => {
              setTransferringTeam(null);
              fetchTeams(teamsPage, teamsSearch);
            }}
          />
        )}
      </div>
    </>
  );
}
