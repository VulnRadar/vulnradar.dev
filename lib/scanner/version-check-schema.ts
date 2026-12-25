/**
 * The strict shape of a version check (packs/types.ts VersionPackCheck), for
 * the built-in ones at import and for instance checks an admin adds. Any key
 * not listed is refused, so a definition cannot smuggle in a pattern or code:
 * a version check only ever compares an inventory entry's version to ranges.
 *
 * Kept apart from version-checks.ts so packs/index.ts can validate without
 * loading the inventory's network code.
 */

import { z } from "zod";
import type { VersionPackCheck } from "./packs/types";

/** Ids an admin adds on one server start with this; a built-in may not. */
export const INSTANCE_CHECK_PREFIX = "instance-";

/** The evidence reason a built-in version check's findings carry. */
export const BUILT_IN_VERSION_REASON =
  "Built in: the exact version the software inventory proved is inside this advisory's affected range.";

/** Every version-to-CVE finding is a known-vulnerable component. */
export const VERSION_CHECK_CWE = "CWE-1104";
export const VERSION_CHECK_OWASP = "A06:2021";

/**
 * The limits a copied advisory field has to fit. advisory.ts cuts its titles
 * and references to these, so a drafter can copy them across as they are.
 * The id limit is instance_checks.check_id's CHECK (08-check-research.mjs).
 */
export const MAX_CHECK_ID_LENGTH = 120;
export const MAX_CHECK_TITLE_LENGTH = 200;
export const MAX_CHECK_REFERENCE_LENGTH = 500;

const version = z.string().trim().min(1).max(64);

const httpsUrl = z
  .string()
  .max(MAX_CHECK_REFERENCE_LENGTH)
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }, "references must be https URLs");

/** How many CVEs one check names. */
export const MAX_CHECK_CVES = 10;
/** How many separate affected ranges one check holds. */
export const MAX_CHECK_RANGES = 16;

const prose = (max: number) => z.string().trim().min(1).max(max);

const range = z
  .strictObject({
    introduced: version,
    fixed: version.optional(),
    lastAffected: version.optional(),
  })
  .refine(
    (r) => r.fixed === undefined || r.lastAffected === undefined,
    "a range has fixed or lastAffected, not both",
  );

export const versionPackCheckSchema = z.strictObject({
  id: z
    .string()
    .max(MAX_CHECK_ID_LENGTH)
    .regex(/^[a-z0-9][a-z0-9-]{2,}$/),
  product: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9@][a-z0-9._@/+ -]*$/, "product is lowercase"),
  cves: z
    .array(z.string().regex(/^CVE-\d{4}-\d{4,}$/))
    .min(1)
    .max(MAX_CHECK_CVES)
    .refine((ids) => new Set(ids).size === ids.length, "a CVE listed twice"),
  ghsa: z
    .string()
    .regex(/^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/)
    .optional(),
  ranges: z.array(range).min(1).max(MAX_CHECK_RANGES),
  versions: z.array(version).max(50).optional(),
  severity: z.enum(["critical", "high", "medium", "low", "info"]),
  kev: z
    .strictObject({ dateAdded: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
    .optional(),
  cvss: z
    .strictObject({
      version: z.enum(["2.0", "3.0", "3.1", "4.0"]),
      vector: z
        .string()
        .max(200)
        .regex(/^[A-Za-z0-9:/.]+$/),
      score: z.number().min(0).max(10),
    })
    .optional(),
  cwe: z
    .string()
    .regex(/^CWE-\d+$/)
    .optional(),
  title: prose(MAX_CHECK_TITLE_LENGTH),
  description: prose(2000),
  riskImpact: prose(2000),
  explanation: prose(4000),
  fixSteps: z.array(prose(500)).min(1).max(10),
  references: z.array(httpsUrl).max(8),
  evidenceClass: z.literal("observed"),
});

export type ParsedVersionCheck =
  { ok: true; check: VersionPackCheck } | { ok: false; error: string };

/** The check when every key is one VersionPackCheck allows and every value fits. */
export function parseVersionCheck(value: unknown): ParsedVersionCheck {
  const result = versionPackCheckSchema.safeParse(value);
  if (result.success) return { ok: true, check: result.data };
  const issue = result.error.issues[0];
  return {
    ok: false,
    error: `${issue.path.join(".") || "check"}: ${issue.message}`,
  };
}

export function isInstanceCheckId(id: string): boolean {
  return id.startsWith(INSTANCE_CHECK_PREFIX);
}
