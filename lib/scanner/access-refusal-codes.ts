/**
 * Which kind of access rule refused a target, and what to tell the person.
 * Safe to show anyone: it names the kind of rule, never the rule. Client-safe,
 * so the v4 bulk rows, the schemas and LimitNotice read the same list the
 * server answers with (lib/scanner/access-refusal.ts).
 */
export const ACCESS_REFUSAL_CODES = [
  "BLOCKED_BY_ADMIN",
  "BLOCKED_BY_OWNER",
  "NOT_ON_ALLOWLIST",
  "RULES_UNAVAILABLE",
] as const;

export type AccessRefusalCode = (typeof ACCESS_REFUSAL_CODES)[number];

export function isAccessRefusalCode(
  value: unknown,
): value is AccessRefusalCode {
  return (
    typeof value === "string" &&
    (ACCESS_REFUSAL_CODES as readonly string[]).includes(value)
  );
}

/** The English text; the client translates the same codes (scan.refusal.*). */
export const ACCESS_REFUSAL_TEXT: Record<AccessRefusalCode, string> = {
  BLOCKED_BY_ADMIN:
    "An admin of this server has blocked scans of this site. If you think that is a mistake, contact support.",
  BLOCKED_BY_OWNER:
    "This site's owner has blocked scans of it. Only the owner can lift that.",
  NOT_ON_ALLOWLIST:
    "Scanning is limited to an approved list of sites on this server, and this one is not on it. Ask an admin to add it.",
  RULES_UNAVAILABLE:
    "Scanning is paused because the scanner cannot check its rules right now. Try again in a minute.",
};
