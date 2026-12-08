import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The real settings resolver runs over a faked system_settings table, so a
// setting an admin saved is what changes the answer.
let stored: Record<string, string> = {};
let userRow: Record<string, unknown> = { plan: "free", role: "user" };
const mockQuery = vi.fn(async (sql: string) => {
  if (sql.includes("system_settings"))
    return {
      rows: Object.entries(stored).map(([key, value]) => ({ key, value })),
    };
  return { rows: [userRow] };
});
vi.mock("@/lib/database/db", () => ({
  default: { query: (sql: string) => mockQuery(sql) },
}));

const { buildFactTools, FACT_TOOL_NAMES, getPlans } =
  await import("@/lib/ai/chat/facts-tools");
const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { PLANS } = await import("@/lib/billing/catalog");

type Plans = Awaited<ReturnType<typeof getPlans>> & {
  plans: {
    id: string;
    name: string;
    yourPlan?: boolean;
    price: string;
    yearlyPrice?: string;
    limits: Record<string, number | string>;
  }[];
};

beforeEach(() => {
  stored = {};
  userRow = { plan: "free", role: "user" };
  mockQuery.mockClear();
  invalidateSettingsCache();
});

describe("get_plans", () => {
  it("lists every plan with the shipped limits when nothing is overridden", async () => {
    const out = (await getPlans()) as Plans;
    expect(out.billingEnabled).toBe(true);
    expect(out.plans.map((p) => p.id)).toEqual(PLANS.map((p) => p.id));
    const free = out.plans[0];
    expect(free.price).toBe("Free");
    expect(free.yearlyPrice).toBeUndefined();
    expect(free.limits["scans per day"]).toBe(PLANS[0].limits.dailyScans);
    expect(out.plans[1].price).toBe("$5/mo");
    expect(out.plans[1].yearlyPrice).toBe("$48/yr");
  });

  it("follows a setting an admin changed", async () => {
    stored = { BILLING_FREE_LIMIT: "31" };
    const out = (await getPlans()) as Plans;
    expect(out.plans[0].limits["scans per day"]).toBe(31);
    expect(PLANS[0].limits.dailyScans).not.toBe(31);
  });

  it("says unlimited for -1 and not included for 0", async () => {
    stored = { BILLING_FREE_API_KEYS: "-1", BILLING_PRO_SUPPORTER_TEAMS: "0" };
    const out = (await getPlans()) as Plans;
    expect(out.plans[0].limits["API keys"]).toBe("unlimited");
    expect(out.plans[2].limits["teams"]).toBe("not included");
  });

  it("names every limit the catalog has", async () => {
    const out = (await getPlans()) as Plans;
    expect(Object.keys(out.plans[0].limits)).toHaveLength(
      Object.keys(PLANS[0].limits).length,
    );
  });

  it("returns one line when billing is off", async () => {
    stored = { BILLING_ENABLED: "false", BILLING_UNLIMITED_MODE_LIMIT: "-1" };
    const out = await getPlans();
    expect(out).toEqual({
      billingEnabled: false,
      note: expect.stringContaining("Scans per day are unlimited"),
    });
  });

  it("states the daily cap that survives billing off", async () => {
    stored = { BILLING_ENABLED: "false", BILLING_UNLIMITED_MODE_LIMIT: "400" };
    expect(JSON.stringify(await getPlans())).toContain("400 scans per day");
  });

  it("marks the reader's own plan, and only theirs", async () => {
    userRow = { plan: "pro_supporter", role: "user" };
    const out = (await getPlans(7)) as Plans;
    expect(out.plans.filter((p) => p.yourPlan).map((p) => p.id)).toEqual([
      "pro_supporter",
    ]);
  });

  it("maps a staff account to the Pro Supporter row and says so", async () => {
    userRow = { plan: "free", role: "admin" };
    const out = (await getPlans(7)) as Plans & { yourPlanNote?: string };
    expect(out.plans.find((p) => p.yourPlan)?.id).toBe("pro_supporter");
    expect(out.yourPlanNote).toContain("staff");
  });

  it("marks no plan, and reads no account, without a reader", async () => {
    const out = (await getPlans()) as Plans;
    expect(out.plans.some((p) => p.yourPlan)).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => /gifted/.test(sql))).toBe(
      false,
    );
  });
});

describe("the fact tools", () => {
  it("offers exactly the tools it names", () => {
    expect(Object.keys(buildFactTools(1)).sort()).toEqual(
      [...FACT_TOOL_NAMES].sort(),
    );
  });

  it("get_plans takes no input, so there is nothing to put an identity in", () => {
    const { get_plans } = buildFactTools(1);
    const json = z.toJSONSchema(get_plans.inputSchema as z.ZodType) as {
      properties?: object;
    };
    expect(Object.keys(json.properties ?? {})).toEqual([]);
  });

  it("get_product_facts returns the topic's text, and rejects an unknown topic", async () => {
    const { get_product_facts } = buildFactTools();
    const schema = get_product_facts.inputSchema as z.ZodType;
    expect(schema.safeParse({ topic: "about" }).success).toBe(true);
    expect(schema.safeParse({ topic: "nope" }).success).toBe(false);
    const run = get_product_facts.execute as unknown as (
      input: unknown,
      options: unknown,
    ) => Promise<{ topic: string; facts: string }>;
    const out = await run(
      { topic: "about" },
      { toolCallId: "t", messages: [] },
    );
    expect(out.topic).toBe("about");
    expect(out.facts).toContain("Zero-Trace");
  });

  it("keeps each description under 450 characters", () => {
    for (const [name, def] of Object.entries(buildFactTools(1)))
      expect(String(def.description).length, name).toBeLessThanOrEqual(450);
  });
});
