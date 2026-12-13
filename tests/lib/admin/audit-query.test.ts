import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

// Through the old path on purpose: lib/admin/audit-query.ts is now a re-export
// of lib/audit/, and this proves the importers that predate the move still work.
const { parseAuditFilters, shapeAuditStats, AUDIT_STATS_SQL } =
  await import("@/lib/admin/audit-query");
const { AUDIT_CATEGORIES, auditActionsIn } =
  await import("@/lib/admin/audit-actions");
const { AUDIT_SUBSYSTEMS } = await import("@/lib/audit/events");

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const DAY = 24 * 3600 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

function parse(query: string) {
  const result = parseAuditFilters(new URLSearchParams(query), NOW);
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result;
}

const errorOf = (query: string) => {
  const result = parseAuditFilters(new URLSearchParams(query), NOW);
  return result.ok ? null : result.error;
};

describe("parseAuditFilters, the whitelist", () => {
  it("applies no filter and no joins by default", () => {
    expect(parse("")).toEqual({
      ok: true,
      where: "",
      params: [],
      joinsUsers: false,
      appliedFrom: null,
      applied: {},
    });
  });

  it("filters one event, by `event` or its older name `action`, and only one the registry knows", () => {
    for (const query of ["event=grant_credits", "action=grant_credits"]) {
      const ok = parse(query);
      expect(ok.where).toBe("WHERE al.action = $1");
      expect(ok.params).toEqual(["grant_credits"]);
    }
    // A platform event is a registry name too.
    expect(parse("event=backup.failed").params).toEqual(["backup.failed"]);

    expect(errorOf("action=drop table users")).toBe("Unknown audit event.");
    // A name inherited from Object.prototype is not an event.
    expect(errorOf("event=constructor")).toBe("Unknown audit event.");
    expect(errorOf("event=__proto__")).toBe("Unknown audit event.");
  });

  it("maps an area to every name the registry files there, legacy names included", () => {
    const ok = parse("subsystem=status");
    expect(ok.where).toBe("WHERE al.action = ANY($1::text[])");
    expect(ok.params[0]).toEqual(
      expect.arrayContaining(auditActionsIn("status")),
    );
    expect(ok.params[0]).toContain("disable");

    const platform = parse("subsystem=backups,updates");
    expect(platform.params[0]).toEqual(
      expect.arrayContaining(["backup.failed", "updater.failed"]),
    );
    expect(platform.params[0]).not.toContain("set_role");

    expect(errorOf("subsystem=nope")).toBe("Unknown audit subsystem.");
    expect(errorOf("subsystem=status,nope")).toBe("Unknown audit subsystem.");
  });

  it("keeps `category` as the staff-era name for an area, and category=all as no filter", () => {
    expect(parse("category=roles").params).toEqual([
      expect.arrayContaining(auditActionsIn("roles")),
    ]);
    expect(parse("category=all").where).toBe("");
    for (const { id } of AUDIT_CATEGORIES) {
      expect(errorOf(`category=${id}`)).toBeNull();
    }
    expect(errorOf("category=nope")).toBe("Unknown audit category.");
  });

  it("gives every area at least one name, so no area filter is silently empty", () => {
    for (const area of AUDIT_SUBSYSTEMS) {
      expect(
        (parse(`subsystem=${area}`).params[0] as string[]).length,
        area,
      ).toBeGreaterThan(0);
    }
  });

  it("lets an exact event win over an area", () => {
    expect(parse("action=set_role&category=status").params).toEqual([
      "set_role",
    ]);
  });

  it("filters actor kinds and severities as closed comma lists", () => {
    const ok = parse("actor=system,integration&severity=warning,critical");
    expect(ok.where).toBe(
      "WHERE al.actor_kind = ANY($1::text[]) AND al.severity = ANY($2::text[])",
    );
    expect(ok.params).toEqual([
      ["system", "integration"],
      ["warning", "critical"],
    ]);
    expect(errorOf("actor=robot")).toBe("Unknown actor kind.");
    expect(errorOf("actor=staff,robot")).toBe("Unknown actor kind.");
    expect(errorOf("severity=loud")).toBe("Unknown severity.");
  });

  it("finds a person on either side with userId, binding the id once", () => {
    const ok = parse("userId=42");
    expect(ok.where).toBe("WHERE (al.admin_id = $1 OR al.target_user_id = $1)");
    expect(ok.params).toEqual([42]);
  });

  it("takes ids as positive integers only", () => {
    expect(parse("adminId=7").params).toEqual([7]);
    expect(parse("targetUserId=12").where).toBe("WHERE al.target_user_id = $1");
    for (const bad of ["0", "-3", "1.5", "abc", "1e3", "99999999999", "7;--"]) {
      for (const name of ["adminId", "targetUserId", "userId"]) {
        expect(errorOf(`${name}=${encodeURIComponent(bad)}`), bad).toBe(
          `Invalid ${name}.`,
        );
      }
    }
  });

  it("takes a request id in the shape the app issues, and an exact IP", () => {
    expect(parse("requestId=req_abc-123").where).toBe(
      "WHERE al.request_id = $1",
    );
    expect(parse("ip=203.0.113.7").params).toEqual(["203.0.113.7"]);
    expect(parse("ip=2001:db8::1").where).toBe("WHERE al.ip_address = $1");
    expect(errorOf("requestId=has spaces")).toBe("Invalid requestId.");
    expect(errorOf("ip=203.0.113")).toBe("Invalid ip.");
    expect(errorOf("ip=localhost")).toBe("Invalid ip.");
  });

  it("takes dates as ISO instants and rejects the rest", () => {
    const ok = parse("from=2026-10-01T00:00:00Z&to=2026-10-02T00:00:00Z");
    expect(ok.where).toBe(
      "WHERE al.created_at >= $1::timestamptz AND al.created_at <= $2::timestamptz",
    );
    expect(ok.params).toEqual([
      "2026-10-01T00:00:00.000Z",
      "2026-10-02T00:00:00.000Z",
    ]);
    expect(ok.appliedFrom).toBe("2026-10-01T00:00:00.000Z");
    expect(errorOf("from=yesterday")).toBe("Invalid from date.");
    expect(errorOf("to=garbage")).toBe("Invalid to date.");
  });

  it("turns a range into a lower bound, and refuses a range beside a from", () => {
    for (const [range, days] of [
      ["24h", 1],
      ["7d", 7],
      ["30d", 30],
      ["90d", 90],
    ] as const) {
      const ok = parse(`range=${range}`);
      expect(ok.params).toEqual([iso(NOW - days * DAY)]);
      expect(ok.appliedFrom).toBe(iso(NOW - days * DAY));
    }
    expect(errorOf("range=1y")).toBe("Unknown range.");
    expect(errorOf("range=toString")).toBe("Unknown range.");
    expect(errorOf("range=7d&from=2026-10-01")).toBe(
      "Use range or from, not both.",
    );
  });

  it("numbers placeholders in the order clauses are added", () => {
    const ok = parse("category=roles&adminId=2&targetUserId=3");
    expect(ok.where).toBe(
      "WHERE al.action = ANY($1::text[]) AND al.admin_id = $2 AND al.target_user_id = $3",
    );
    expect(ok.params).toHaveLength(3);
  });

  it("records what it applied, for the export's own audit row", () => {
    expect(parse("actor=system&range=7d&q=x").applied).toEqual({
      actor: "system",
      range: "7d",
      q: "x",
    });
    // A pasted wall of text is recorded as the search it became.
    expect(parse(`q=${"y".repeat(5000)}`).applied.q).toHaveLength(200);
  });
});

describe("parseAuditFilters, injection strings", () => {
  const evil = "'; DROP TABLE admin_audit_log; --";

  it.each(["event", "action", "subsystem", "category", "actor", "severity"])(
    "refuses one in %s instead of binding it",
    (name) => {
      expect(errorOf(`${name}=${encodeURIComponent(evil)}`)).not.toBeNull();
    },
  );

  it.each(["ip", "requestId", "range", "from", "to"])(
    "refuses one in %s",
    (name) => {
      expect(errorOf(`${name}=${encodeURIComponent(evil)}`)).not.toBeNull();
    },
  );

  it("binds one in q, never writing it into the SQL", () => {
    const ok = parse(`q=${encodeURIComponent(evil)}`);
    expect(ok.where).not.toContain("DROP");
    expect(ok.where).not.toContain(evil);
    // Only LIKE-escaped, never altered or split. The expected value applies
    // the same three escapes the parser does (backslash, %, _), so it stays
    // right if the probe string ever gains one of the others.
    expect(ok.params[1]).toBe(`%${evil.replace(/[\\%_]/g, "\\$&")}%`);
  });
});

describe("parseAuditFilters, the search term", () => {
  it("searches only inside a window: the last 30 days unless one is given", () => {
    const ok = parse("q=ops");
    expect(ok.where).toContain("al.created_at >= $1::timestamptz");
    expect(ok.params[0]).toBe(iso(NOW - 30 * DAY));
    expect(ok.appliedFrom).toBe(iso(NOW - 30 * DAY));

    const ranged = parse("q=ops&range=90d");
    expect(ranged.params[0]).toBe(iso(NOW - 90 * DAY));
    const fromed = parse("q=ops&from=2025-01-01T00:00:00Z");
    expect(fromed.params[0]).toBe("2025-01-01T00:00:00.000Z");
  });

  it("escapes LIKE metacharacters so a search is a substring, not a pattern", () => {
    const ok = parse(`q=${encodeURIComponent("100%_done\\")}`);
    expect(ok.params[1]).toBe("%100\\%\\_done\\\\%");
  });

  it("searches details, action, ip and both people, and needs the users join", () => {
    const ok = parse("q=ops");
    expect(ok.joinsUsers).toBe(true);
    for (const column of [
      "al.details",
      "al.action",
      "al.ip_address",
      "au.email",
      "au.name",
      "tu.email",
      "tu.name",
    ]) {
      expect(ok.where).toContain(`${column} ILIKE $2 ESCAPE '\\'`);
    }
  });

  it("ignores a blank search and caps an enormous one", () => {
    expect(parse("q=%20%20").where).toBe("");
    const long = parse(`q=${"a".repeat(5000)}`);
    expect((long.params[1] as string).length).toBe(200 + 2);
  });
});

describe("the stat tiles", () => {
  it("counts the last week in one pass with COUNT ... FILTER", () => {
    expect(AUDIT_STATS_SQL).toContain("FILTER");
    expect(AUDIT_STATS_SQL.match(/FROM admin_audit_log/g)).toHaveLength(1);
  });

  it("partitions the staff tiles by kind, so a worker row is not staff activity", () => {
    expect(AUDIT_STATS_SQL).toMatch(
      /COUNT\(DISTINCT admin_id\) FILTER \(WHERE actor_kind = 'staff'\)/,
    );
    expect(AUDIT_STATS_SQL).toMatch(
      /FILTER \(WHERE actor_kind = 'staff' AND target_user_id IS NOT NULL\)/,
    );
    expect(AUDIT_STATS_SQL).toContain("severity <> 'info'");
    expect(AUDIT_STATS_SQL).toContain(
      "actor_kind IN ('system', 'integration')",
    );
  });

  it("reads zero from a missing row and coerces COUNT strings", () => {
    expect(shapeAuditStats(undefined)).toEqual({
      last24h: 0,
      needsAttention7d: 0,
      staffActions7d: 0,
      systemEvents7d: 0,
      last7d: 0,
      activeAdmins7d: 0,
      userActions7d: 0,
    });
    expect(
      shapeAuditStats({
        last_24h: "4",
        needs_attention_7d: "1",
        staff_actions_7d: 20,
        system_events_7d: "9",
        last_7d: "30",
        active_admins_7d: 2,
        user_actions_7d: "11",
      }),
    ).toEqual({
      last24h: 4,
      needsAttention7d: 1,
      staffActions7d: 20,
      systemEvents7d: 9,
      last7d: 30,
      activeAdmins7d: 2,
      userActions7d: 11,
    });
  });
});
