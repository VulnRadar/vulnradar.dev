"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Label } from "@/components/ui/label";
import { EditDialog, KEEP_OPEN } from "@/components/shared/edit-dialog";
import { useConfirm } from "@/components/shared/use-confirm";
import { InlineAlert } from "@/components/shared/inline-alert";
import { NATIVE_SELECT_CLASS } from "@/components/admin/users/user-edit-dialogs";
import { API } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";

interface Member {
  user_id: number;
  email: string;
  name: string | null;
  role: string;
}

type MembersState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; members: Member[] };

const memberLabel = (m: Member) =>
  m.name?.trim() ? `${m.name} (${m.email})` : m.email;

/**
 * Hand a team to one of its members, from the admin Teams tab.
 *
 * Mostly for clearing the refusal on deleting an account that owns a team
 * other people are in. Picking the member happens here, and the send asks
 * once more, because it changes who can delete the team and manage everyone
 * in it.
 */
export function TransferTeamDialog({
  team,
  onClose,
  onTransferred,
}: {
  team: { id: number; name: string };
  onClose: () => void;
  /** After the server has moved ownership: refresh the list and close. */
  onTransferred: () => void;
}) {
  const t = useTranslations("adminPeople.teams");
  const [state, setState] = useState<MembersState>({ status: "loading" });
  const [picked, setPicked] = useState("");
  const { confirm, confirmDialog } = useConfirm();
  const fieldId = useId();

  useEffect(() => {
    let live = true;
    fetch(API.ADMIN_TEAM(team.id))
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { members?: Member[] };
        if (live) {
          setState({
            status: "ready",
            members: (data.members ?? []).filter((m) => m.role !== "owner"),
          });
        }
      })
      .catch(() => {
        if (live) setState({ status: "failed" });
      });
    return () => {
      live = false;
    };
  }, [team.id]);

  const members = state.status === "ready" ? state.members : [];
  const chosen = members.find((m) => String(m.user_id) === picked);

  return (
    <>
      <EditDialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={t("transfer")}
        description={t("transferDescription", { name: team.name })}
        size="sm"
        saveLabel={t("transfer")}
        dirty={picked !== ""}
        canSave={chosen !== undefined}
        onSave={() => {
          if (!chosen) return undefined;
          confirm({
            title: t("makeOwner", { name: memberLabel(chosen) }),
            description: t("makeOwnerBody", { team: team.name }),
            confirmLabel: t("transfer"),
            onConfirm: async () => {
              const res = await fetch(API.ADMIN_TEAM_TRANSFER(team.id), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ newOwnerId: chosen.user_id }),
              });
              const data = (await res.json().catch(() => ({}))) as {
                error?: string;
              };
              if (!res.ok) {
                throw new Error(data.error || t("notTransferred"));
              }
              onTransferred();
            },
          });
          return KEEP_OPEN;
        }}
      >
        {state.status === "loading" ? (
          <p className="text-sm text-muted-foreground">{t("loadingMembers")}</p>
        ) : state.status === "failed" ? (
          <InlineAlert tone="error">{t("membersFailed")}</InlineAlert>
        ) : members.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("nobodyElse")}</p>
        ) : (
          <div className="flex flex-col gap-2">
            <Label htmlFor={fieldId}>{t("newOwner")}</Label>
            <select
              id={fieldId}
              className={cn(NATIVE_SELECT_CLASS, "w-full text-base md:text-sm")}
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
              autoFocus
            >
              <option value="">{t("chooseMember")}</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {memberLabel(m)}
                </option>
              ))}
            </select>
          </div>
        )}
      </EditDialog>
      {confirmDialog}
    </>
  );
}
