import { Award, Eye, User, Settings, Zap, type LucideIcon } from "lucide-react";
import { TEAM_ROLES } from "@/lib/config/constants";

export interface Team {
  id: number;
  name: string;
  slug: string;
  owner_id: number;
  owner_email: string;
  owner_name: string | null;
  owner_avatar_url: string | null;
  /** The team's own picture: a same-origin /api/v3/teams/avatar/<id>?v=<stamp>
   *  path, or null when nobody has set one. Built server-side from the
   *  team_avatars row so it always matches what is actually stored. */
  avatar_url: string | null;
  member_count: number;
  created_at: string;
  role: string;
}

export interface Member {
  user_id: number;
  role: string;
  joined_at: string;
  name: string;
  email: string;
  avatar_url?: string;
  staff_role?: string;
}

export interface Invite {
  id: number;
  email: string;
  role: string;
  invited_at: string;
  expires_at: string;
}

/** An invitation addressed to the current user (from GET /teams/invitations),
 *  shown on the teams list so they can accept or decline it in-app. */
export interface TeamInvitation {
  id: number;
  team_name: string;
  invited_by_name: string | null;
  role: string;
  created_at: string;
  expires_at: string;
}

export interface MemberScan {
  id: number;
  /** The id /history keeps in its address bar; id is the sequential key. */
  public_id?: string | null;
  url: string;
  scanned_at: string;
  findings_count: number;
}

// The roles legend's icons. Admin has none on purpose: its old shield is the
// decorative shield the owner banned (ledger 6k18), and the role pills carry no
// icon at all now, so the colour of the pill is what marks privilege.
export const ROLE_ICONS: Partial<Record<string, LucideIcon>> = {
  owner: Award,
  manager: Settings,
  operator: Zap,
  member: User,
  viewer: Eye,
};

// One table, one vocabulary. manager and operator used raw indigo-500 and
// orange-500 while every other row used theme tokens, so those two badges did
// not follow the theme at all and sat in the low-contrast band in light mode.
// The two privileged roles keep the accent because privilege is what the colour
// is for; the rest share one neutral badge and are told apart by the word.
export const ROLE_COLORS: Record<string, string> = {
  owner:
    "bg-[hsl(var(--warning)/0.12)] text-[hsl(var(--warning))] border-[hsl(var(--warning)/0.3)]",
  admin: "bg-primary/10 text-primary border-primary/20",
  manager: "bg-muted text-foreground border-border",
  operator: "bg-muted text-foreground border-border",
  member: "bg-muted text-foreground border-border",
  viewer: "bg-muted text-muted-foreground border-border",
};

/** A translator for the teams namespace, as the pure helpers here take it. */
export type TeamsT = (
  key: string,
  values?: Record<string, string | number>,
) => string;

/** The teams.json key of each role's name. */
export const ROLE_LABEL_KEYS: Record<string, string> = {
  owner: "roleOwner",
  admin: "roleAdmin",
  manager: "roleManager",
  operator: "roleOperator",
  member: "roleMember",
  viewer: "roleViewer",
};

/**
 * The key of what each role can actually do, in the words of the person doing
 * it. Mirrors TEAM_ROLE_PERMISSIONS in lib/config/constants.ts.
 */
export const ROLE_ABILITY_KEYS: Record<string, string> = {
  owner: "abilityOwner",
  admin: "abilityAdmin",
  manager: "abilityManager",
  operator: "abilityOperator",
  member: "abilityMember",
  viewer: "abilityViewer",
};

// Most to least privileged is TEAM_ROLES' own declared key order (owner
// first), so this just walks it directly -- a future role addition to
// TEAM_ROLES shows up here with no edit needed here.
export const ROLE_ORDER: readonly string[] = Object.values(TEAM_ROLES);

export type InvitableRole =
  "admin" | "manager" | "operator" | "member" | "viewer";

// Least to most privileged, matching the invite UI's reading order. Derived
// from TEAM_ROLES (excluding the non-invitable owner) so a future role shows
// up automatically, the same way the invite API's INVITABLE_TEAM_ROLES does.
export const INVITABLE_ROLES = Object.values(TEAM_ROLES)
  .filter((r) => r !== TEAM_ROLES.OWNER)
  .reverse() as InvitableRole[];
