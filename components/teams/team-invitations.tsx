"use client";

import { Loader2, Check, Mail } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { type TeamInvitation } from "./teams-types";
import { useRoleLabel } from "./use-role-text";

interface TeamInvitationsProps {
  invitations: TeamInvitation[];
  busyId: number | null;
  onAccept: (id: number) => void;
  /** Asks before declining: the invite link stops working once it is gone. */
  onDecline: (invitation: TeamInvitation) => void;
}

/**
 * Invitations addressed to the current user, shown at the top of the teams
 * list so they can accept or decline without hunting for the email or the
 * bell. Renders nothing when there are none.
 */
export function TeamInvitations({
  invitations,
  busyId,
  onAccept,
  onDecline,
}: TeamInvitationsProps) {
  const t = useTranslations("teams");
  const roleLabel = useRoleLabel();
  if (invitations.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {/* LeadingIcon on the heading's own line box, so the mail icon sits on
          the centre of "Invitations" rather than high against it (6k7). */}
      <div className="flex items-start gap-2">
        <LeadingIcon icon={Mail} line="base" className="text-primary" />
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("invitationsHeading")}
          <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
            {invitations.length}
          </span>
        </h2>
      </div>

      <ul className="overflow-hidden rounded-xl border border-primary/20 bg-primary/[0.03] divide-y divide-border/60">
        {invitations.map((inv) => {
          const busy = busyId === inv.id;
          return (
            <li
              key={inv.id}
              className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">
                  {inv.team_name}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {inv.invited_by_name
                    ? t("invitedYouAs", {
                        name: inv.invited_by_name,
                        role: roleLabel(inv.role),
                      })
                    : t("invitedAs", { role: roleLabel(inv.role) })}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  size="sm"
                  onClick={() => onAccept(inv.id)}
                  disabled={busy}
                  data-primary-action
                  className="h-11 flex-1 gap-1.5 sm:h-8 sm:flex-none"
                >
                  {busy ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {t("accept")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onDecline(inv)}
                  data-qa="invitation-decline"
                  disabled={busy}
                  data-primary-action
                  className="h-11 flex-1 sm:h-8 sm:flex-none"
                >
                  {t("decline")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
