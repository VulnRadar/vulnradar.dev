import { useTranslations } from "next-intl";
import { ROLE_ABILITY_KEYS, ROLE_LABEL_KEYS, type TeamsT } from "./teams-types";

/** A team role as a word in the reader's language. An unknown role prints as itself. */
export function roleLabelOf(t: TeamsT, role: string): string {
  const key = ROLE_LABEL_KEYS[role];
  return key ? t(key) : role;
}

/** What a role can do, in the reader's language. */
export function roleAbilityOf(t: TeamsT, role: string): string {
  const key = ROLE_ABILITY_KEYS[role];
  return key ? t(key) : "";
}

export function useRoleLabel(): (role: string) => string {
  const t = useTranslations("teams");
  return (role) => roleLabelOf(t, role);
}

/** A role as a menu option: the same word with its first letter in capitals. */
export function roleOptionOf(t: TeamsT, role: string): string {
  const label = roleLabelOf(t, role);
  return label.charAt(0).toUpperCase() + label.slice(1);
}
