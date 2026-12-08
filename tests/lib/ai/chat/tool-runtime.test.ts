import { describe, it, expect, vi } from "vitest";
import { tool, type ToolSet } from "ai";
import { z } from "zod";

import {
  TOOL_LIMITS,
  createToolRuntime,
  describeCall,
} from "@/lib/ai/chat/tool-runtime";

let seq = 0;
async function run(tools: ToolSet, name: string, input: unknown = {}) {
  const execute = tools[name].execute!;
  return execute(
    input as never,
    {
      toolCallId: `call_${++seq}`,
      messages: [],
    } as never,
  );
}

function fakeTools(result: () => unknown = () => ({ ok: true })) {
  const t = () =>
    tool({
      description: "test",
      inputSchema: z.object({ query: z.string().optional() }),
      execute: async () => result(),
    });
  return {
    get_check: t(),
    find_checks: t(),
    search_knowledge: t(),
    list_my_scans: t(),
  };
}

describe("tool runtime budget", () => {
  it("runs at most eight calls per reply", async () => {
    const rt = createToolRuntime(5);
    const tools = rt.wrap(fakeTools());
    const results = [];
    for (let i = 0; i < 10; i++) results.push(await run(tools, "get_check"));
    expect(results.slice(0, 8)).toEqual(Array(8).fill({ ok: true }));
    expect(results.slice(8)).toEqual(
      Array(2).fill({ error: "tool budget used" }),
    );
    expect(rt.audit.map((a) => a.outcome)).toEqual([
      ...Array(8).fill("ok"),
      "denied_budget",
      "denied_budget",
    ]);
  });

  it("stops running tools once the results add up to the character budget", async () => {
    const rt = createToolRuntime(5);
    const big = "x".repeat(40_000);
    const tools = rt.wrap(fakeTools(() => ({ text: big })));
    await run(tools, "get_check");
    await run(tools, "find_checks");
    expect(await run(tools, "get_check")).toEqual({
      error: "tool budget used",
    });
    expect(rt.audit[0].resultChars).toBeGreaterThan(40_000);
    expect(rt.audit[2]).toMatchObject({
      outcome: "denied_budget",
      resultChars: 0,
    });
  });

  it("holds each capped tool to its own limit", async () => {
    const rt = createToolRuntime(5);
    const tools = rt.wrap(fakeTools());
    for (let i = 0; i < 5; i++) await run(tools, "search_knowledge");
    expect(rt.audit.map((a) => a.outcome)).toEqual([
      ...Array(TOOL_LIMITS.perTool.search_knowledge).fill("ok"),
      "denied_budget",
    ]);
    // Other tools still have the rest of the reply's budget.
    expect(await run(tools, "get_check")).toEqual({ ok: true });
  });

  it("counts parallel calls before they finish", async () => {
    const rt = createToolRuntime(5);
    const tools = rt.wrap(fakeTools());
    const results = await Promise.all(
      Array.from({ length: 12 }, () => run(tools, "get_check")),
    );
    expect(
      results.filter((r) => JSON.stringify(r).includes("budget")),
    ).toHaveLength(4);
  });
});

describe("tool runtime outcomes", () => {
  it("answers a failed lookup with a plain error and records it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const rt = createToolRuntime(5);
    const tools = rt.wrap(
      fakeTools(() => {
        throw new Error("password authentication failed for user vulnradar");
      }),
    );
    expect(await run(tools, "get_check")).toEqual({ error: "lookup failed" });
    expect(rt.audit[0]).toMatchObject({ name: "get_check", outcome: "error" });
    vi.restoreAllMocks();
  });

  it("records a not-found result as such", async () => {
    const rt = createToolRuntime(5);
    const tools = rt.wrap(fakeTools(() => ({ found: false, note: "no" })));
    await run(tools, "get_check");
    expect(rt.audit[0].outcome).toBe("not_found");
  });

  it("keeps twenty entries at most", async () => {
    const rt = createToolRuntime(5);
    const tools = rt.wrap(fakeTools());
    for (let i = 0; i < 30; i++) await run(tools, "get_check");
    expect(rt.audit).toHaveLength(20);
  });

  it("records a call once, even if a timeout and a late return both report it", () => {
    const rt = createToolRuntime(5);
    const part = { toolCallId: "c1", toolName: "get_check", input: {} };
    rt.recordUnrun(part, "error");
    rt.recordUnrun(part, "invalid_input");
    expect(rt.audit).toEqual([expect.objectContaining({ outcome: "error" })]);
  });

  it("numbers steps from one, as the reader would count them", async () => {
    const rt = createToolRuntime(5);
    const tools = rt.wrap(fakeTools());
    rt.prepareStep({ stepNumber: 0 });
    await run(tools, "get_check");
    rt.prepareStep({ stepNumber: 2 });
    await run(tools, "get_check");
    expect(rt.audit.map((a) => a.step)).toEqual([1, 3]);
  });
});

describe("tool runtime last step", () => {
  it("takes the tools away on the last step only", () => {
    const rt = createToolRuntime(5);
    expect(rt.prepareStep({ stepNumber: 0 })).toEqual({});
    expect(rt.prepareStep({ stepNumber: 3 })).toEqual({});
    expect(rt.prepareStep({ stepNumber: 4 })).toEqual({ toolChoice: "none" });
  });
});

describe("describeCall", () => {
  it("keeps what was searched or opened, cut short", () => {
    expect(describeCall("search_knowledge", { query: "q".repeat(300) })).toBe(
      "q".repeat(120),
    );
    expect(describeCall("get_check", { id: "hsts-missing" })).toBe(
      "hsts-missing",
    );
    expect(describeCall("get_scan", { scan_id: "abc" })).toBe("abc");
    expect(describeCall("get_release_notes", { version: "4.0.0" })).toBe(
      "4.0.0",
    );
    expect(describeCall("read_knowledge", { ref: "docs/Setup" })).toBe(
      "docs/Setup",
    );
  });

  it("keeps nothing for the account listings or an odd input", () => {
    expect(
      describeCall("list_my_scans", { url_contains: "intranet.example" }),
    ).toBeUndefined();
    expect(describeCall("get_my_account", {})).toBeUndefined();
    expect(describeCall("get_check", { id: 42 })).toBeUndefined();
    expect(describeCall("get_check", null)).toBeUndefined();
  });
});
