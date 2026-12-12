"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  EditDialog,
  type EditSaveOutcome,
} from "@/components/shared/edit-dialog";
import { TEAM_ROLES } from "@/lib/config/client-constants";
import { type Member } from "./teams-types";
import { useRoleLabel } from "./use-role-text";

/**
 * Who a team can be handed to: everyone on it except the owner. PATCH
 * /api/v3/teams refuses anyone who is not a member, so the list is the
 * member list and nothing else, never an address typed in.
 */
export function transferCandidates(members: readonly Member[]): Member[] {
  return members.filter((m) => m.role !== TEAM_ROLES.OWNER);
}

/** The typed confirmation matches the owner's own address, any case. */
export function transferConfirmed(
  typed: string,
  ownEmail: string | undefined,
): boolean {
  if (!ownEmail) return true;
  return typed.trim().toLowerCase() === ownEmail.trim().toLowerCase();
}

/**
 * Hand the team to another member, from the owner's menu on its page
 * (team-transfer.html).
 *
 * Picking the new owner is an edit of the team, so it is a form in the shared
 * edit dialog (CLAUDE.md "Edit in a modal") rather than a menu pick followed
 * by a confirmation. The owner cannot take it back on their own, so Save also
 * waits for them to type their own address, the one step that cannot be made
 * by a stray click.
 */
export function TransferOwnershipDialog({
  members,
  ownEmail,
  onTransfer,
  onClose,
}: {
  members: readonly Member[];
  /** The owner's own address, typed back to confirm. Without it (the account
   *  has not loaded) the pick alone is enough, and the server still decides. */
  ownEmail?: string;
  /** The chosen member's id. A refusal is { ok: false, error } or a throw. */
  onTransfer: (
    newOwnerId: number,
  ) => EditSaveOutcome | Promise<EditSaveOutcome>;
  onClose: () => void;
}) {
  const t = useTranslations("teams");
  const roleLabel = useRoleLabel();
  // Mounted only while open, so every opening starts with nobody picked.
  const [selected, setSelected] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const pickId = useId();
  const emailId = useId();
  const candidates = transferCandidates(members);
  const picked = candidates.find((m) => m.user_id === selected) ?? null;

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("transferOwnership")}
      description={t("transferDescription")}
      size="sm"
      saveLabel={t("transferOwnership")}
      dirty={selected !== null || typed !== ""}
      canSave={picked !== null && transferConfirmed(typed, ownEmail)}
      onSave={() => (picked ? onTransfer(picked.user_id) : undefined)}
    >
      {candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("transferEmpty")}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={pickId}>{t("transferNewOwner")}</Label>
            <select
              id={pickId}
              value={selected ?? ""}
              onChange={(e) =>
                setSelected(e.target.value ? Number(e.target.value) : null)
              }
              autoFocus
              className="h-10 rounded-md border border-input bg-background px-3 text-base sm:text-sm focus-visible:outline-hidden focus-visible:border-foreground/35"
            >
              <option value="" disabled>
                {t("transferChoose")}
              </option>
              {candidates.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {t("transferOption", {
                    name: m.name || m.email,
                    role: roleLabel(m.role),
                  })}
                </option>
              ))}
            </select>
          </div>
          {ownEmail && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={emailId}>{t("transferConfirmEmail")}</Label>
              <Input
                id={emailId}
                type="email"
                autoComplete="off"
                placeholder={ownEmail}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
          )}
        </div>
      )}
    </EditDialog>
  );
}
