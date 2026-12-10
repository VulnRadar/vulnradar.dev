import { describe, expect, it } from "vitest";
import {
  AUDIT_ACTIONS,
  AUDIT_CATEGORIES,
  KNOWN_AUDIT_ACTIONS,
  LEGACY_AUDIT_ACTIONS,
} from "@/lib/admin/audit-actions";
import {
  AUDIT_ACTOR_KINDS,
  AUDIT_SEVERITIES,
  AUDIT_SUBSYSTEMS,
  AUDIT_TARGET_TYPES,
} from "@/lib/audit/events";
import { SECRET_KEY_PATTERN, renderAuditSentence } from "@/lib/audit/redact";
import {
  PLATFORM_AUDIT_EVENTS,
  getAuditEventDef,
  raiseSeverity,
  resolveActorKind,
} from "@/lib/audit/registry";

/**
 * The audit registry is the only place a row's label, severity, area and
 * metadata schema come from, so its shape is pinned here: a bad entry would
 * otherwise only show up as a wrong badge or a silently empty metadata column.
 */
const PLATFORM = Object.keys(PLATFORM_AUDIT_EVENTS);
const STAFF_ERA = Object.keys(KNOWN_AUDIT_ACTIONS);
const ALL = [...STAFF_ERA, ...PLATFORM];

const SMALL_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
]);

function isTitleCase(label: string): boolean {
  return label
    .split(/[\s-]+/)
    .every(
      (word, i) => /^[A-Z0-9]/.test(word) || (i > 0 && SMALL_WORDS.has(word)),
    );
}

describe("audit event registry", () => {
  it("has the 55 platform events of the design", () => {
    expect(PLATFORM).toHaveLength(55);
  });

  it("gives every name one definition", () => {
    expect(new Set(ALL).size).toBe(ALL.length);
    for (const name of ALL) {
      expect(getAuditEventDef(name), name).not.toBeNull();
    }
    expect(getAuditEventDef("not.registered")).toBeNull();
    expect(getAuditEventDef("toString")).toBeNull();
  });

  it("names events in lower snake case with at most one dot", () => {
    // Digits are allowed because rows already carry reset_2fa.
    for (const name of ALL) {
      expect(name, name).toMatch(/^[a-z0-9_]+(\.[a-z0-9_]+)?$/);
      expect(name.length, name).toBeLessThanOrEqual(100);
    }
  });

  it("keeps labels short, Title Case and free of the banned dashes and dots", () => {
    for (const name of ALL) {
      const { label } = getAuditEventDef(name)!;
      expect(label.length, name).toBeLessThanOrEqual(32);
      expect(isTitleCase(label), `${name}: ${label}`).toBe(true);
      expect(label, name).not.toMatch(/[—–·]/);
    }
  });

  it("only puts declared fields in a sentence", () => {
    for (const [name, def] of Object.entries(PLATFORM_AUDIT_EVENTS)) {
      const fields = "fields" in def ? Object.keys(def.fields) : [];
      for (const [, key] of def.sentence.matchAll(/\{(\w+)\}/g)) {
        expect(fields, `${name}: {${key}}`).toContain(key);
      }
      expect(def.sentence, name).not.toMatch(/[—–·]/);
    }
  });

  it("never prints undefined when a sentence has no metadata", () => {
    for (const def of Object.values(PLATFORM_AUDIT_EVENTS)) {
      expect(renderAuditSentence(def.sentence, null)).not.toMatch(
        /undefined|\{/,
      );
    }
  });

  it("declares no field the secret-key backstop would strip", () => {
    for (const [name, def] of Object.entries(PLATFORM_AUDIT_EVENTS)) {
      for (const key of "fields" in def ? Object.keys(def.fields) : []) {
        expect(SECRET_KEY_PATTERN.test(key), `${name}.${key}`).toBe(false);
      }
    }
  });

  it("dedupes only on declared fields or the row's own columns", () => {
    for (const [name, def] of Object.entries(PLATFORM_AUDIT_EVENTS)) {
      if (!("dedupe" in def)) continue;
      const fields = "fields" in def ? Object.keys(def.fields) : [];
      for (const by of def.dedupe.by) {
        expect(
          [...fields, "targetUserId", "adminId", "ip"],
          `${name}: ${by}`,
        ).toContain(by);
      }
      expect(def.dedupe.windowMs, name).toBeLessThanOrEqual(60 * 60_000);
    }
  });

  it("lets every event be emitted by at least one known kind", () => {
    for (const name of ALL) {
      const { actors } = getAuditEventDef(name)!;
      expect(actors.length, name).toBeGreaterThan(0);
      for (const kind of actors) expect(AUDIT_ACTOR_KINDS).toContain(kind);
    }
  });

  // Owner decision D4 archives staff actions on accounts. A user acting on
  // their own team, or running an authenticated scan, is not one.
  it("archives every staff action, and no user action or platform event", () => {
    for (const name of STAFF_ERA) {
      expect(getAuditEventDef(name)!.archive, name).toBe(
        (KNOWN_AUDIT_ACTIONS[name].actor ?? "staff") === "staff",
      );
    }
    expect(getAuditEventDef("scan.authenticated")!.archive).toBe(false);
    expect(getAuditEventDef("team_member.role_changed")!.archive).toBe(false);
    expect(getAuditEventDef("disable_user")!.archive).toBe(true);
    for (const name of PLATFORM) {
      expect(getAuditEventDef(name)!.archive, name).toBe(false);
    }
  });

  it("files every event under a known subsystem, and leaves none empty", () => {
    const used = new Set(ALL.map((name) => getAuditEventDef(name)!.subsystem));
    for (const subsystem of used) expect(AUDIT_SUBSYSTEMS).toContain(subsystem);
    for (const subsystem of AUDIT_SUBSYSTEMS) {
      expect(used.has(subsystem), subsystem).toBe(true);
    }
  });

  it("keeps the staff categories as the first subsystems, with their ids", () => {
    // The category filter sends these ids; renaming one would empty a chip.
    expect(AUDIT_SUBSYSTEMS.slice(0, AUDIT_CATEGORIES.length)).toEqual(
      AUDIT_CATEGORIES.map((c) => c.id),
    );
    expect(AUDIT_CATEGORIES.find((c) => c.id === "subscriptions")?.label).toBe(
      "Billing",
    );
  });

  it("names a known target type wherever an event has one", () => {
    for (const [name, def] of Object.entries(PLATFORM_AUDIT_EVENTS)) {
      if ("targetType" in def) {
        expect(AUDIT_TARGET_TYPES, name).toContain(def.targetType);
      }
    }
  });

  it("uses only the severities the table allows", () => {
    for (const name of ALL) {
      expect(AUDIT_SEVERITIES).toContain(getAuditEventDef(name)!.severity);
    }
  });

  it("files the team and authenticated-scan actions as the user's own", () => {
    const user = Object.entries(AUDIT_ACTIONS)
      .filter(([, def]) => "actor" in def && def.actor === "user")
      .map(([name]) => name)
      .sort();
    expect(user).toEqual(
      [
        "scan.authenticated",
        "team.deleted",
        "team.ownership_transferred",
        "team.renamed",
        "team_invite.cancelled",
        "team_invite.sent",
        "team_member.left",
        "team_member.removed",
        "team_member.role_changed",
      ].sort(),
    );
    expect(getAuditEventDef("team.renamed")!.actors).toEqual(["user"]);
    expect(getAuditEventDef("disable_user")!.actors).toEqual(["staff"]);
  });

  it("derives a staff action's severity from its tone", () => {
    expect(getAuditEventDef("disable_user")!.severity).toBe("warning");
    expect(getAuditEventDef("make_admin")!.severity).toBe("info");
    expect(getAuditEventDef("delete")!.severity).toBe("warning");
    expect(Object.keys(LEGACY_AUDIT_ACTIONS).length).toBeGreaterThan(0);
  });

  it("raises a severity but never lowers it", () => {
    expect(raiseSeverity("info", "critical")).toBe("critical");
    expect(raiseSeverity("critical", "info")).toBe("critical");
    expect(raiseSeverity("warning", undefined)).toBe("warning");
  });

  it("gives the two setting-change names structured fields the redactor keeps", () => {
    for (const name of ["system_setting_changed", "system_setting_reset"]) {
      const fields = getAuditEventDef(name)?.fields ?? {};
      expect(Object.keys(fields)).toEqual(["key", "from", "to", "masked"]);
      // A field named like a credential is dropped before it is stored.
      for (const field of Object.keys(fields)) {
        expect(field).not.toMatch(SECRET_KEY_PATTERN);
      }
    }
    expect(getAuditEventDef("system_setting_refused")?.fields).toBeUndefined();
  });

  it("keeps the caller's kind only when the event allows it", () => {
    const def = getAuditEventDef("security.reauth_failed")!;
    expect(resolveActorKind(def, "user")).toBe("user");
    expect(resolveActorKind(def, "system")).toBe("staff");
    expect(resolveActorKind(def, undefined)).toBe("staff");
  });
});
