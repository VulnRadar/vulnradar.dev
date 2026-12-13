/**
 * The tool registry: which tools exist, what they accept and how big their
 * definitions are. The account tools are in account-tools.test.ts and the
 * knowledge tools (search, checks, release notes) in knowledge-tools.test.ts.
 */
import { describe, it, expect, vi } from "vitest";
import { z } from "zod";

// Building the registry opens no connection, but the account tools import the
// pool, which refuses to load without DATABASE_URL.
vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(async () => ({ rows: [] })) },
}));
vi.mock("@/lib/rate-limiting/daily-limits", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserPlan: vi.fn(async () => "free"),
}));

const tools = await import("@/lib/ai/chat/tools");

describe("the tool registry", () => {
  it("offers exactly the tools it names, from the three modules", () => {
    const built = tools.buildChatTools(1, {});
    expect(Object.keys(built).sort()).toEqual([...tools.TOOL_NAMES].sort());
    expect(new Set(tools.TOOL_NAMES).size).toBe(tools.TOOL_NAMES.length);
  });

  it("hands an impersonating session to the account tools, which then read nothing", async () => {
    const { IMPERSONATION_REFUSAL } =
      await import("@/lib/ai/chat/account-tools");
    const built = tools.buildChatTools(1, { impersonatedBy: 2 });
    const out = await built.get_my_account.execute!({}, {
      toolCallId: "t",
      messages: [],
    } as never);
    expect(out).toEqual(IMPERSONATION_REFUSAL);
  });

  it("does not let get_plans read the impersonated reader's plan", async () => {
    const { getUserPlan } = await import("@/lib/rate-limiting/daily-limits");
    const plan = vi.mocked(getUserPlan);
    const ctx = { toolCallId: "t", messages: [] } as never;
    plan.mockClear();
    await tools.buildChatTools(1, {}).get_plans.execute!({}, ctx);
    expect(plan).toHaveBeenCalledWith(1);
    plan.mockClear();
    await tools.buildChatTools(1, { impersonatedBy: 2 }).get_plans.execute!(
      {},
      ctx,
    );
    expect(plan).not.toHaveBeenCalled();
  });

  it("keeps every function the slash commands and other callers import", () => {
    for (const name of [
      "searchKnowledge",
      "getCheck",
      "getReleaseNotes",
      "listMyScans",
      "getScan",
      "getMyAccount",
      "getMyStats",
    ] as const)
      expect(typeof tools[name], name).toBe("function");
    expect(tools.KNOWLEDGE_SOURCES).toContain("legal");
  });

  it("keeps each description under 450 characters and all definitions under 5,500", () => {
    let total = 0;
    for (const [name, def] of Object.entries(tools.buildChatTools(1, {}))) {
      const description = String(def.description);
      expect(description.length, name).toBeLessThanOrEqual(450);
      total +=
        description.length +
        JSON.stringify(z.toJSONSchema(def.inputSchema as z.ZodType)).length;
    }
    expect(total).toBeLessThanOrEqual(5_500);
  });

  it("takes no identity as input: the session user is the only one a tool can act for", () => {
    for (const [name, def] of Object.entries(tools.buildChatTools(1, {}))) {
      const json = z.toJSONSchema(def.inputSchema as z.ZodType) as {
        properties?: Record<string, unknown>;
      };
      for (const property of Object.keys(json.properties ?? {}))
        expect(property, name).not.toMatch(/user|account|email|owner|team/i);
    }
  });

  it("accepts a number a small model sent as a string", () => {
    const { list_my_scans } = tools.buildChatTools(1, {});
    const parsed = (list_my_scans.inputSchema as z.ZodType).parse({
      limit: "10",
      url_contains: "  example  ",
    });
    expect(parsed).toEqual({ limit: 10, url_contains: "example" });
  });
});
