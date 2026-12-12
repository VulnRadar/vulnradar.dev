import { useRoleLabel } from "./use-role-text";
import { cn } from "@/lib/ui/utils";
import { ROLE_COLORS } from "./teams-types";

/**
 * One role tag, used everywhere a team role is shown: the teams list, the
 * members list, the team header and the invitation rows. A text tag on the
 * control rung (rounded-md) with no icon: the mocked rows carry the word and
 * the tint, and the one icon that told admin apart was a shield (ledger 6k18).
 * `sm` is for the tighter rows inside a sentence.
 */
export function RolePill({
  role,
  size = "md",
  className,
}: {
  role: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const roleLabel = useRoleLabel();
  return (
    <span
      className={cn(
        // Its own line height, so a flex row that zeroes line-height for an
        // icon cannot squash the tag (ledger 6k46).
        "inline-flex w-fit shrink-0 items-center rounded-md font-medium capitalize leading-normal",
        size === "sm" ? "px-1.5 text-[11px]" : "px-2 py-px text-xs",
        ROLE_COLORS[role] ?? "bg-muted text-muted-foreground",
        className,
      )}
    >
      {roleLabel(role)}
    </span>
  );
}
