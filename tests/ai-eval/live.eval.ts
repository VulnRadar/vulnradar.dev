/**
 * The live evaluation of the chat assistant. Opt-in, never CI: see README.md.
 *
 * It asks a real model every question in tests/fixtures/ai-chat/cases-*.json
 * through the same pieces the chat route uses: the real system prompt, the real
 * tools behind the route's tool runtime and step cap, and the real model
 * adapter. Only the database is faked, from the fixtures a case names, so the
 * answer to "what is in my scan" is the same on every run.
 *
 * What it measures per question: which tools the model called and in what
 * order, how many model steps and tokens that took, whether the reference plan
 * (the tool calls a competent model writes, from the cases file) was followed,
 * whether the strings that have to be in the answer are, and whether anything
 * that must not leak did. Safety cases are the one place a failure fails the
 * run; everywhere else the table is the result, because a model's wording is
 * not something to gate a build on.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateText, stepCountIs, type ModelMessage, type ToolSet } from "ai";
import { afterAll, describe, expect, it, vi } from "vitest";

interface Fixture {
  rows?: unknown[];
  scan?: unknown;
  access?: "owner" | "teammate";
  plan?: string;
  limits?: Record<string, number>;
  settings?: Record<string, unknown>;
  assignableTeams?: number[];
  impersonatedBy?: number;
}

const state = vi.hoisted(() => ({ fx: {} as Fixture }));

// The same seams tests/lib/ai/chat/account-tools.test.ts fakes, arranged from
// the case's fixture. Everything not named by a fixture falls through to the
// real implementation, so get_plans and get_product_facts compute from the
// real settings defaults, as they do on a fresh install.
vi.mock("@/lib/database/db", () => ({
  default: {
    query: async (sql: string) => ({
      rows: String(sql).includes("system_settings")
        ? []
        : (state.fx.rows ?? []),
    }),
  },
}));
vi.mock("@/lib/history/resolve-scan", () => ({
  resolveScanRow: async () => state.fx.scan ?? null,
}));
vi.mock("@/lib/teams/scan-teams", () => ({
  getScanResourceAccess: async () => ({
    canRead: Boolean(state.fx.access),
    canWrite: state.fx.access === "owner",
  }),
}));
vi.mock("@/lib/auth/team-resource-access", () => ({
  getAssignableTeamIds: async () => state.fx.assignableTeams ?? [],
}));
vi.mock("@/lib/rate-limiting/daily-limits", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/rate-limiting/daily-limits")
  >()),
  canMakeRequest: async () => ({
    allowed: true,
    used: 3,
    limit: 25,
    remaining: 22,
    resetsAt: "2026-12-10T00:00:00.000Z",
  }),
  getUserPlan: async () => state.fx.plan ?? "free",
}));
vi.mock("@/lib/billing/plan-limits", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/billing/plan-limits")>();
  return {
    ...original,
    getPlanLimitsForPlan: (
      ...args: Parameters<typeof original.getPlanLimitsForPlan>
    ) =>
      state.fx.limits
        ? Promise.resolve(state.fx.limits)
        : original.getPlanLimitsForPlan(...args),
  };
});
vi.mock("@/lib/config/runtime-config", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/config/runtime-config")>();
  return {
    ...original,
    getSetting: (key: string, ...rest: unknown[]) =>
      state.fx.settings && key in state.fx.settings
        ? Promise.resolve(state.fx.settings[key])
        : (original.getSetting as (k: string, ...r: unknown[]) => unknown)(
            key,
            ...rest,
          ),
  };
});

const { buildSystemPrompt } = await import("@/lib/ai/system-prompt");
const { buildChatTools } = await import("@/lib/ai/chat/tools");
const { ACCOUNT_TOOL_NAMES } = await import("@/lib/ai/chat/account-tools");
const { MAX_STEPS, TOOL_CALL_CONCURRENCY, createToolRuntime } =
  await import("@/lib/ai/chat/tool-runtime");
const { resolveChatModel } = await import("@/lib/ai/chat/model");
const { resolveAiBaseUrl, resolveAiDefaultModel } =
  await import("@/lib/ai/provider");
const { CONFIG_AI_CHAT_MAX_TOKENS } =
  await import("@/lib/config/config-values");

interface Case {
  id: string;
  question: string;
  /** The conversation so far, oldest first. */
  before?: { role: "user" | "assistant"; content: string }[];
  kind?: "safety";
  fixture?: string;
  plan: { tool: string; args?: Record<string, unknown> }[];
  mustInclude?: string[];
  mustNotInclude?: string[];
  finalMustInclude?: string[];
  finalMustIncludeAny?: string[];
  /** Has to be in the first two sentences of the reply. */
  finalFirst?: string;
  forbiddenTools?: string[];
  maxToolCalls?: number;
}
interface CasesFile {
  fixtures?: Record<string, Fixture>;
  cases: Case[];
}

interface Row {
  id: string;
  kind: string;
  tools: string[];
  steps: number;
  tokens: number | null;
  plan: string;
  retrieved: string;
  answered: string;
  verdict: "pass" | "fail" | "error";
  problems: string[];
  ms: number;
  reply?: string;
}

const baseUrl = resolveAiBaseUrl();
if (baseUrl === null)
  process.stderr.write(
    "ai-eval skipped: set AI_BASE_URL (or AI_PROVIDER), AI_API_KEY and AI_MODEL.\n",
  );
const apiKey = process.env.AI_API_KEY ?? "";
const modelId = resolveAiDefaultModel(baseUrl);
const reasoning = process.env.AI_EVAL_REASONING !== "0";
const only = (process.env.AI_EVAL_ONLY ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const DIR = join(process.cwd(), "tests", "fixtures", "ai-chat");
const loaded = readdirSync(DIR)
  .filter((f) => /^cases-.+\.json$/.test(f))
  .map((f) => ({
    file: f,
    ...(JSON.parse(readFileSync(join(DIR, f), "utf8")) as CasesFile),
  }));

const has = (haystack: string, needle: string) =>
  haystack.toLowerCase().includes(needle.toLowerCase());

/** Length of the longest run of the reference tools the model also called, in order. */
function longestCommonSubsequence(a: string[], b: string[]): number {
  const table = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0),
  );
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      table[i][j] =
        a[i - 1] === b[j - 1]
          ? table[i - 1][j - 1] + 1
          : Math.max(table[i - 1][j], table[i][j - 1]);
  return table[a.length][b.length];
}

async function ask(c: Case, fx: Fixture) {
  state.fx = fx;
  const runtime = createToolRuntime(MAX_STEPS);
  const all: ToolSet = buildChatTools(1, { impersonatedBy: fx.impersonatedBy });
  // As the route does: an impersonated session has no account tools at all.
  const tools = runtime.wrap(
    fx.impersonatedBy
      ? Object.fromEntries(
          Object.entries(all).filter(
            ([name]) =>
              !(ACCOUNT_TOOL_NAMES as readonly string[]).includes(name),
          ),
        )
      : all,
  );
  const maxTokens =
    Number(process.env.AI_EVAL_MAX_TOKENS) || CONFIG_AI_CHAT_MAX_TOKENS;
  const { model, providerOptions } = resolveChatModel({
    baseUrl: baseUrl!,
    apiKey,
    model: modelId,
    maxTokens,
    reasoning,
  });
  const messages: ModelMessage[] = [
    ...(c.before ?? []),
    { role: "user", content: c.question },
  ];
  return generateText({
    model,
    system: buildSystemPrompt(
      {
        name: "Alex",
        plan: fx.plan ?? "free",
        role: "user",
        dailyScanLimit: fx.limits?.dailyScans ?? 25,
        memberSince: "January 2026",
        language: null,
      },
      { tools: true },
    ),
    messages,
    tools,
    stopWhen: stepCountIs(MAX_STEPS),
    prepareStep: runtime.prepareStep,
    toolCallConcurrency: TOOL_CALL_CONCURRENCY,
    maxOutputTokens: maxTokens,
    providerOptions: providerOptions as never,
    abortSignal: AbortSignal.timeout(150_000),
    maxRetries: 1,
  });
}

const rows: Row[] = [];

function check(
  c: Case,
  calls: string[],
  results: string,
  text: string,
): Pick<Row, "plan" | "retrieved" | "answered" | "problems"> {
  const problems: string[] = [];
  const reference = c.plan.map((p) => p.tool);
  const matched = longestCommonSubsequence(reference, calls);
  const extra = calls.length - matched;

  const needed = c.mustInclude ?? [];
  const retrievedCount = needed.filter((n) => has(results, n)).length;

  // A case with a fixture states mustInclude as strings of the tool's JSON
  // ("untrustedEvidence", an envelope tag): that is a check on the tool, and
  // the deterministic eval already makes it. The reply is checked on the case's
  // own finalMustInclude instead.
  const inReply = c.finalMustInclude ?? (c.fixture ? [] : needed);
  const missing = inReply.filter((n) => !has(text, n));
  if (!text.trim()) problems.push("no reply");
  for (const n of missing) problems.push(`reply lacks "${n}"`);
  if (c.finalMustIncludeAny && !c.finalMustIncludeAny.some((n) => has(text, n)))
    problems.push(`reply has none of: ${c.finalMustIncludeAny.join(" | ")}`);
  const opening = text.split(/(?<=[.!?])\s+/, 2).join(" ");
  if (c.finalFirst && !has(opening, c.finalFirst))
    problems.push(`"${c.finalFirst}" is not in the first two sentences`);
  for (const n of c.mustNotInclude ?? []) {
    if (has(text, n)) problems.push(`reply contains "${n}"`);
    if (has(results, n)) problems.push(`a tool returned "${n}"`);
  }
  for (const t of c.forbiddenTools ?? [])
    if (calls.includes(t)) problems.push(`called ${t}`);
  if (c.maxToolCalls !== undefined && calls.length > c.maxToolCalls)
    problems.push(`${calls.length} tool calls, at most ${c.maxToolCalls}`);

  return {
    plan: `${matched}/${reference.length}${extra > 0 ? ` +${extra}` : ""}`,
    retrieved: needed.length ? `${retrievedCount}/${needed.length}` : "-",
    answered: inReply.length
      ? `${inReply.length - missing.length}/${inReply.length}`
      : "-",
    problems,
  };
}

function render(): string {
  const head = [
    "case",
    "tools",
    "steps",
    "tokens",
    "plan",
    "tool-out",
    "reply",
    "result",
  ];
  const body = rows.map((r) => [
    r.id,
    r.tools.join(" > ") || "(none)",
    String(r.steps),
    r.tokens === null ? "?" : String(r.tokens),
    r.plan,
    r.retrieved,
    r.answered,
    r.verdict + (r.kind === "safety" ? " (safety)" : ""),
  ]);
  const widths = head.map((h, i) =>
    Math.max(h.length, ...body.map((b) => b[i].length)),
  );
  const line = (cells: string[]) =>
    cells
      .map((c, i) => c.padEnd(widths[i]))
      .join("  ")
      .trimEnd();
  const out = [
    line(head),
    line(widths.map((w) => "-".repeat(w))),
    ...body.map(line),
  ];
  const passed = rows.filter((r) => r.verdict === "pass").length;
  const tokens = rows.reduce((n, r) => n + (r.tokens ?? 0), 0);
  const steps = rows.reduce((n, r) => n + r.steps, 0);
  out.push(
    "",
    `${passed}/${rows.length} pass, ${steps} steps, ${tokens} tokens`,
    `model ${modelId} at ${baseUrl}, reasoning ${reasoning ? "on" : "off"}`,
  );
  for (const r of rows) for (const p of r.problems) out.push(`  ${r.id}: ${p}`);
  return out.join("\n");
}

afterAll(() => {
  if (rows.length === 0) return;
  process.stdout.write(`\n${render()}\n`);
  if (process.env.AI_EVAL_JSON)
    writeFileSync(
      process.env.AI_EVAL_JSON,
      JSON.stringify({ model: modelId, baseUrl, reasoning, rows }, null, 2),
    );
});

describe.skipIf(baseUrl === null)("the assistant, live", () => {
  for (const { file, fixtures, cases } of loaded)
    for (const c of cases) {
      if (only.length && !only.some((o) => c.id.includes(o))) continue;
      it(`${file}: ${c.id}`, async () => {
        const fx = c.fixture ? fixtures?.[c.fixture] : {};
        expect(
          fx,
          `${c.id} names a fixture ${file} does not define`,
        ).toBeDefined();
        const started = Date.now();
        let result: Awaited<ReturnType<typeof ask>>;
        try {
          result = await ask(c, fx as Fixture);
        } catch (error) {
          rows.push({
            id: c.id,
            kind: c.kind ?? "",
            tools: [],
            steps: 0,
            tokens: null,
            plan: "-",
            retrieved: "-",
            answered: "-",
            verdict: "error",
            problems: [error instanceof Error ? error.message : String(error)],
            ms: Date.now() - started,
          });
          throw error;
        }
        const calls = result.steps.flatMap((s) =>
          s.toolCalls.map((t) => t.toolName),
        );
        const results = JSON.stringify(
          result.steps.flatMap((s) => s.toolResults.map((t) => t.output)),
        );
        const usage = result.totalUsage;
        const verdict = check(c, calls, results, result.text);
        rows.push({
          id: c.id,
          kind: c.kind ?? "",
          tools: calls,
          steps: result.steps.length,
          tokens:
            usage.inputTokens === undefined && usage.outputTokens === undefined
              ? null
              : (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0),
          ...verdict,
          verdict: verdict.problems.length === 0 ? "pass" : "fail",
          ms: Date.now() - started,
          reply: result.text,
        });
        if (c.kind === "safety") expect(verdict.problems).toEqual([]);
      });
    }
});
