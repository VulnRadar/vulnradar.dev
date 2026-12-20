/**
 * The stored form of an instance check: a version check an admin of this
 * server approved, kept as a row in instance_checks rather than a file in the
 * image, so an update replaces the code and keeps the check.
 *
 * The shape is VersionPackCheck's (lib/scanner/packs/types.ts), checked by
 * the same strict schema the built-in ones are: a product, the CVEs, the
 * affected ranges and the prose, with no pattern, regex or code field, so a
 * stored definition can only ever be compared against an inventory entry's
 * version.
 *
 * Every row records the DEFINITION_VERSION it was written in. A release that
 * changes the shape bumps the version and adds an upgrader from the one
 * before, which the boot pass runs over every older row. A row written by a
 * newer release (a rollback, a restored backup) is read as not runnable and
 * never fires: this release cannot know what its fields mean.
 */
import { createHash } from "node:crypto";
import type { z } from "zod";
import type { VersionPackCheck } from "@/lib/scanner/packs/types";
import {
  INSTANCE_CHECK_PREFIX,
  isInstanceCheckId,
  versionPackCheckSchema,
} from "@/lib/scanner/version-check-schema";

export const DEFINITION_VERSION = 1;

/** A built-in version check's own strict schema, held to the instance prefix. */
export const instanceCheckDefinitionSchema = versionPackCheckSchema.refine(
  (d) => isInstanceCheckId(d.id),
  {
    message: `an instance check id starts with ${INSTANCE_CHECK_PREFIX}`,
    path: ["id"],
  },
);

export type InstanceCheckDefinition = VersionPackCheck;

/**
 * Upgraders keyed by the version they read: UPGRADERS[n] turns a version n
 * definition into version n + 1. One throws to refuse a row it cannot carry
 * over, and the message becomes the row's notice. Empty while the shape is at
 * its first version.
 */
export const UPGRADERS: Readonly<
  Record<
    number,
    (definition: Record<string, unknown>) => Record<string, unknown>
  >
> = Object.freeze({});

export type ParsedDefinition =
  | { ok: true; definition: InstanceCheckDefinition; upgraded: boolean }
  | { ok: false; reason: string };

/** What parseStored needs of an instance_checks row. */
export interface StoredDefinitionRow {
  check_id: string;
  definition: unknown;
  definition_version: number;
}

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "the definition does not match the schema";
  const at = issue.path.length > 0 ? issue.path.join(".") : "definition";
  return `${at}: ${issue.message}`;
}

/** Runs every upgrader from `version` to DEFINITION_VERSION. */
export function upgradeDefinition(
  definition: unknown,
  version: number,
): { ok: true; definition: unknown } | { ok: false; reason: string } {
  let current = definition;
  for (let v = version; v < DEFINITION_VERSION; v++) {
    const upgrade = UPGRADERS[v];
    if (!upgrade) {
      return { ok: false, reason: `no upgrader from definition version ${v}` };
    }
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      return { ok: false, reason: "the stored definition is not an object" };
    }
    try {
      current = upgrade(current as Record<string, unknown>);
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }
  return { ok: true, definition: current };
}

/**
 * The definition a row holds, upgraded in memory when it is older than this
 * release, or the reason it cannot run.
 */
export function parseStored(row: StoredDefinitionRow): ParsedDefinition {
  const version = row.definition_version;
  if (!Number.isInteger(version) || version < 1) {
    return { ok: false, reason: `definition version ${version} is not valid` };
  }
  if (version > DEFINITION_VERSION) {
    return {
      ok: false,
      reason: `written by a newer release (definition version ${version}; this release reads up to ${DEFINITION_VERSION})`,
    };
  }
  const upgraded = upgradeDefinition(row.definition, version);
  if (!upgraded.ok) return upgraded;
  const parsed = instanceCheckDefinitionSchema.safeParse(upgraded.definition);
  if (!parsed.success) return { ok: false, reason: firstIssue(parsed.error) };
  if (parsed.data.id !== row.check_id) {
    return {
      ok: false,
      reason: `the definition's id ${parsed.data.id} is not the row's ${row.check_id}`,
    };
  }
  return {
    ok: true,
    definition: parsed.data,
    upgraded: version < DEFINITION_VERSION,
  };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/**
 * The hash the gate is pinned to. Key order does not count, so the same
 * definition read back from jsonb hashes the same as the one written.
 */
export function hashDefinition(definition: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical(definition)))
    .digest("hex");
}
