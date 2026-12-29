/**
 * Badges as Discord roles (lib/discord/roles.ts) against a faked Discord and a
 * small in-memory stand-in for the tables. The SQL itself is proven in
 * tests/integration/discord-roles.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BADGES = [
  { id: 1, name: "founder", display_name: "Founder" },
  { id: 2, name: "premium", display_name: "Premium" },
  { id: 3, name: "staff", display_name: "Staff" },
  { id: 4, name: "beta_tester", display_name: "Beta Tester" },
];

interface Row {
  user_id: number;
  discord_id: string;
  role_sync: boolean;
  guild_joined: boolean;
  synced_role_ids: string[];
}

const db = vi.hoisted(() => ({
  row: null as unknown,
  badges: [] as number[],
  roleIds: new Map<number, string>(),
  queue: [] as { discord_id: string; role_id: string; expired: boolean }[],
  events: [] as string[],
}));
const row = () => db.row as Row;

vi.mock("@/lib/database/db", () => ({
  default: {
    query: async (sql: string, p: unknown[] = []) => {
      const r = db.row as Row | null;
      const none = { rows: [] as unknown[] };
      if (sql.includes("FROM badges"))
        return {
          rows: BADGES.map((b) => ({
            ...b,
            discord_role_id: db.roleIds.get(b.id) ?? null,
          })),
        };
      if (sql.startsWith("UPDATE badges")) {
        db.roleIds.set(p[0] as number, p[1] as string);
        return none;
      }
      if (sql.includes("FROM discord_role_removals ORDER"))
        return { rows: [...db.queue] };
      if (sql.startsWith("DELETE FROM discord_role_removals")) {
        db.queue = db.queue.filter((q) => q.role_id !== p[1]);
        return none;
      }
      if (sql.includes("SELECT EXISTS"))
        return { rows: [{ on: !!r?.role_sync, badge_ids: db.badges }] };
      if (!r) return none;
      if (sql.includes("= ANY(synced_role_ids)"))
        return r.discord_id === p[0] &&
          r.synced_role_ids.includes(p[1] as string)
          ? { rows: [{}] }
          : none;
      if (sql.includes("role_sync = $2")) {
        r.role_sync = p[1] as boolean;
        return { rows: [{ discord_id: r.discord_id }] };
      }
      if (sql.includes("WITH mine")) {
        const wanted = p[2] as string[];
        const taken = db.queue.filter((q) => wanted.includes(q.role_id));
        if (taken.length === 0) return none;
        db.queue = db.queue.filter((q) => !taken.includes(q));
        r.synced_role_ids.push(...taken.map((q) => q.role_id));
        return { rows: [{ synced_role_ids: [...r.synced_role_ids] }] };
      }
      if (sql.includes("array_append")) {
        db.events.push(`remember ${p[2]}`);
        if (!r.role_sync) return none;
        r.synced_role_ids.push(p[2] as string);
        return { rows: [{ user_id: r.user_id }] };
      }
      if (sql.includes("array_remove")) {
        db.events.push(`forget ${p[2]}`);
        r.synced_role_ids = r.synced_role_ids.filter((id) => id !== p[2]);
        return none;
      }
      if (sql.includes("guild_joined = false")) {
        r.guild_joined = false;
        r.synced_role_ids = [];
        return none;
      }
      if (sql.includes("WITH badge_role")) {
        const [ids, roles, unfinished] = p as [number[], string[], number[]];
        const wanted = r.role_sync
          ? db.badges.flatMap((b) => roles[ids.indexOf(b)] ?? [])
          : [];
        const picked =
          (r.role_sync && r.guild_joined) || r.synced_role_ids.length > 0;
        const same =
          [...wanted].sort().join() === [...r.synced_role_ids].sort().join();
        return picked && (!same || unfinished.includes(r.user_id))
          ? { rows: [{ ...r, role_ids: wanted }] }
          : none;
      }
      if (sql.includes("LIMIT 1"))
        return r.role_sync || r.synced_role_ids.length ? { rows: [{}] } : none;
      if (sql.includes("dc.role_sync, dc.synced_role_ids"))
        return {
          rows: [
            {
              role_sync: r.role_sync,
              synced_role_ids: [...r.synced_role_ids],
              badge_ids: db.badges,
            },
          ],
        };
      throw new Error(`unexpected query: ${sql}`);
    },
  },
}));
vi.mock("@/lib/discord/discord-utils", () => ({
  DISCORD_TOKEN_TIMEOUT_MS: 10_000,
}));
vi.mock("@/lib/database/advisory-lock", () => ({
  withAdvisoryLock: (_key: string, work: () => unknown) => work(),
}));

const GUILD = "900";
/** Discord's side: the roles, what the member has, and what is refused. */
let roles: {
  id: string;
  name: string;
  permissions: string;
  managed: boolean;
}[];
let memberRoles: string[] | null;
let refuse: (call: string) => number | undefined;
const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  const path = url.split(`/guilds/${GUILD}`)[1];
  const call = `${init.method} ${path}`;
  db.events.push(call);
  const status = refuse(call);
  if (status) {
    return new Response(null, {
      status,
      headers: status === 429 ? { "retry-after": "120" } : {},
    });
  }
  if (path === "/roles") return Response.json(roles);
  if (init.method === "GET") {
    return memberRoles
      ? Response.json({ roles: memberRoles })
      : new Response(null, { status: 404 });
  }
  const roleId = path.split("/").at(-1)!;
  memberRoles = (memberRoles ?? []).filter((id) => id !== roleId);
  if (init.method === "PUT") memberRoles.push(roleId);
  return new Response(null, { status: 204 });
});

const role = (
  id: string,
  name: string,
  permissions = "0",
  managed = false,
) => ({
  id,
  name,
  permissions,
  managed,
});
const changes = () =>
  db.events.filter((e) => e.startsWith("PUT") || e.startsWith("DELETE"));

const sync = await import("@/lib/discord/roles");
/** What the module remembers between passes, forgotten between tests. */
const memory = (globalThis as Record<symbol, unknown>)[
  Symbol.for("vulnradar.discord-roles")
] as {
  roles: unknown;
  rolesUntil: number;
  pausedUntil: number;
  unfinished: Set<number>;
  settled: Map<string, unknown>;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
  vi.stubEnv("DISCORD_BOT_TOKEN", "bot-token");
  vi.stubEnv("DISCORD_GUILD_ID", GUILD);
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchMock.mockClear();
  roles = [
    role(GUILD, "@everyone"),
    role("10", " founding member "),
    role("20", "PREMIUM"),
  ];
  memberRoles = [];
  refuse = () => undefined;
  db.row = {
    user_id: 7,
    discord_id: "555",
    role_sync: true,
    guild_joined: true,
    synced_role_ids: [],
  };
  db.badges = [1, 2];
  db.roleIds.clear();
  db.queue = [];
  db.events = [];
  Object.assign(memory, { roles: null, rolesUntil: 0, pausedUntil: 0 });
  memory.unfinished.clear();
  memory.settled.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("which role a badge gives", () => {
  it("matches by name whatever the case, and Founder by Founding Member", async () => {
    await sync.runDiscordRolePass();
    expect(memberRoles).toEqual(["10", "20"]);
    expect(row().synced_role_ids).toEqual(["10", "20"]);
  });

  /** A later pass, once the server's role list is read again. */
  const passWith = async (next: typeof roles) => {
    roles = next;
    vi.advanceTimersByTime(11 * 60 * 1000);
    await sync.runDiscordRolePass();
  };

  it("keeps a role that is renamed, even when another takes its name", async () => {
    await sync.runDiscordRolePass();
    db.events = [];
    await passWith([
      role("5", "Premium"),
      role("10", "The Founders"),
      role("20", "VIP"),
    ]);
    expect(changes()).toEqual([]);
    expect(memberRoles).toEqual(["10", "20"]);
  });

  it("goes by the name again once the role is deleted", async () => {
    db.badges = [2];
    await sync.runDiscordRolePass();
    await passWith([role("30", "Premium")]);
    expect(memberRoles).toContain("30");
    expect(db.roleIds.get(2)).toBe("30");
  });

  it("takes a remembered role back once it is given any power", async () => {
    db.badges = [2];
    await sync.runDiscordRolePass();
    await passWith([role("20", "Premium", "8"), role("30", "Premium")]);
    expect(memberRoles).toEqual([]);
  });

  it.each([
    ["Administrator", 3],
    ["Manage Roles", 28],
    ["Manage Messages", 13],
    ["Kick Members", 1],
    ["Ban Members", 2],
    ["Moderate Members", 40],
    ["Mention Everyone", 17],
  ])("ignores a role that can do %s", async (_name, bit) => {
    db.badges = [2];
    roles = [
      role("20", "Premium", String((BigInt(1) << BigInt(bit)) + BigInt(1024))),
    ];
    await sync.runDiscordRolePass();
    expect(changes()).toEqual([]);
    expect(await sync.discordRoleStatus(7)).toBeNull();
  });

  it("ignores a managed role, @everyone, and permissions it cannot read", async () => {
    roles = [
      role(GUILD, "Founding Member"),
      role("20", "Premium", "0", true),
      role("40", "Beta Tester", "nonsense"),
    ];
    db.badges = [1, 2, 4];
    await sync.runDiscordRolePass();
    expect(changes()).toEqual([]);
  });
});

describe("the pass", () => {
  it("calls nobody when nothing changed", async () => {
    await sync.runDiscordRolePass();
    fetchMock.mockClear();
    await sync.runDiscordRolePass();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does nothing without a bot, or while nobody has turned it on", async () => {
    row().role_sync = false;
    await sync.runDiscordRolePass();
    vi.stubEnv("DISCORD_BOT_TOKEN", "");
    row().role_sync = true;
    await sync.runDiscordRolePass();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("writes a role down before asking Discord to add it", async () => {
    db.badges = [2];
    await sync.runDiscordRolePass();
    const remembered = db.events.indexOf("remember 20");
    expect(remembered).toBeGreaterThan(-1);
    expect(remembered).toBeLessThan(
      db.events.indexOf("PUT /members/555/roles/20"),
    );
  });

  it("takes a role off when its badge ends, and only that one", async () => {
    await sync.runDiscordRolePass();
    db.badges = [1];
    db.events = [];
    await sync.runDiscordRolePass();
    expect(changes()).toEqual(["DELETE /members/555/roles/20"]);
    expect(row().synced_role_ids).toEqual(["10"]);
  });

  it("never records or removes a role the member already had", async () => {
    memberRoles = ["20", "77"];
    db.badges = [2];
    await sync.runDiscordRolePass();
    expect(row().synced_role_ids).toEqual([]);
    // And does not ask again every five minutes.
    fetchMock.mockClear();
    await sync.runDiscordRolePass();
    expect(fetchMock).not.toHaveBeenCalled();
    db.badges = [];
    await sync.runDiscordRolePass();
    expect(memberRoles).toEqual(["20", "77"]);
    expect(changes()).toEqual([]);
  });

  it("keeps every role when the server's roles cannot be read", async () => {
    row().synced_role_ids = ["10", "20"];
    refuse = (call) => (call === "GET /roles" ? 500 : undefined);
    await sync.runDiscordRolePass();
    expect(changes()).toEqual([]);
    expect(row().synced_role_ids).toEqual(["10", "20"]);
  });
});

describe("what Discord answers", () => {
  it("404 member: they left, nothing is ours any more, and it is not retried", async () => {
    memberRoles = null;
    await sync.runDiscordRolePass();
    expect(row()).toMatchObject({ guild_joined: false, synced_role_ids: [] });
    fetchMock.mockClear();
    await sync.runDiscordRolePass();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("403: the role is not recorded and is left alone until the next day", async () => {
    db.badges = [2];
    refuse = (call) => (call.startsWith("PUT") ? 403 : undefined);
    await sync.runDiscordRolePass();
    expect(row().synced_role_ids).toEqual([]);
    fetchMock.mockClear();
    vi.advanceTimersByTime(60 * 60 * 1000);
    await sync.runDiscordRolePass();
    expect(changes()).toHaveLength(1);
    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    await sync.runDiscordRolePass();
    expect(changes()).toHaveLength(2);
  });

  it("429: the pass stops and nothing is asked until Retry-After is over", async () => {
    refuse = (call) => (call.startsWith("PUT") ? 429 : undefined);
    await sync.runDiscordRolePass();
    expect(changes()).toHaveLength(1);
    fetchMock.mockClear();
    vi.advanceTimersByTime(119_000);
    await sync.runDiscordRolePass();
    expect(fetchMock).not.toHaveBeenCalled();
    refuse = () => undefined;
    vi.advanceTimersByTime(2_000);
    await sync.runDiscordRolePass();
    expect(memberRoles).toEqual(["10", "20"]);
  });

  it("5xx on an add: stays recorded, because the role may be there, and is tried again", async () => {
    db.badges = [2];
    refuse = (call) => (call.startsWith("PUT") ? 503 : undefined);
    await sync.runDiscordRolePass();
    expect(row().synced_role_ids).toEqual(["20"]);
    refuse = () => undefined;
    await sync.runDiscordRolePass();
    expect(memberRoles).toEqual(["20"]);
  });

  it("never logs the bot token", async () => {
    refuse = () => 401;
    await sync.runDiscordRolePass();
    const logged = vi.mocked(console.error).mock.calls;
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain("bot-token");
  });
});

describe("the removal queue", () => {
  const queued = (expired = false) => [
    { discord_id: "555", role_id: "20", expired },
  ];

  it("takes the role off once the connection is gone", async () => {
    db.row = null;
    db.queue = queued();
    memberRoles = ["20"];
    await sync.runDiscordRolePass();
    expect(memberRoles).toEqual([]);
    expect(db.queue).toEqual([]);
  });

  it("keeps the entry while Discord does not answer, then gives up after 7 days", async () => {
    db.row = null;
    db.queue = queued();
    refuse = () => 503;
    await sync.runDiscordRolePass();
    expect(db.queue).toHaveLength(1);
    db.queue = queued(true);
    fetchMock.mockClear();
    await sync.runDiscordRolePass();
    expect(db.queue).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenLastCalledWith(
      expect.stringContaining("gave up"),
      expect.anything(),
    );
  });

  it("does not ask a refused removal again every pass", async () => {
    db.row = null;
    db.queue = queued();
    refuse = () => 403;
    await sync.runDiscordRolePass();
    await sync.runDiscordRolePass();
    expect(changes()).toHaveLength(1);
  });

  it("leaves a role alone that the same Discord account got again since", async () => {
    db.badges = [2];
    db.queue = queued();
    memberRoles = ["20"];
    // Turned on again before the queue was emptied: the role changes hands.
    await sync.setDiscordRoleSync(7, true);
    expect(db.queue).toEqual([]);
    expect(row().synced_role_ids).toEqual(["20"]);
    // And an entry that was queued all the same is dropped, not carried out.
    db.queue = queued();
    await sync.runDiscordRolePass();
    expect(memberRoles).toEqual(["20"]);
    expect(db.queue).toEqual([]);
  });
});

describe("turning it on and off", () => {
  it("applies at once, both ways", async () => {
    row().role_sync = false;
    expect(await sync.setDiscordRoleSync(7, true)).toBe("done");
    expect(memberRoles).toEqual(["10", "20"]);
    expect(await sync.setDiscordRoleSync(7, false)).toBe("done");
    expect(memberRoles).toEqual([]);
    expect(row().synced_role_ids).toEqual([]);
  });

  it("off while Discord is down: the next pass takes the roles off", async () => {
    await sync.setDiscordRoleSync(7, true);
    refuse = () => 503;
    expect(await sync.setDiscordRoleSync(7, false)).toBe("later");
    expect(row()).toMatchObject({
      role_sync: false,
      synced_role_ids: ["10", "20"],
    });
    refuse = () => undefined;
    await sync.runDiscordRolePass();
    expect(memberRoles).toEqual([]);
  });

  it("says when they are not in the server, or nothing is connected", async () => {
    memberRoles = null;
    expect(await sync.setDiscordRoleSync(7, true)).toBe("left");
    db.row = null;
    expect(await sync.setDiscordRoleSync(7, true)).toBeNull();
  });
});

describe("the offer", () => {
  it("is made only for a badge with a role, to somebody not syncing", async () => {
    db.badges = [2, 3];
    row().role_sync = false;
    expect(await sync.discordRoleStatus(7)).toEqual({
      on: false,
      badges: ["Premium"],
    });
    expect(await sync.offersDiscordRole(7, "Premium")).toBe(true);
    expect(await sync.offersDiscordRole(7, "Staff")).toBe(false);
    row().role_sync = true;
    expect(await sync.offersDiscordRole(7, "Premium")).toBe(false);
  });

  it("is quiet when Discord cannot be reached", async () => {
    row().role_sync = false;
    refuse = () => 500;
    expect(await sync.discordRoleStatus(7)).toBeNull();
  });
});
