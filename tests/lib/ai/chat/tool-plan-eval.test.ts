/**
 * Can the chat's tools answer the questions it is asked?
 *
 * Every tests/fixtures/ai-chat/cases-*.json is a list of questions with the
 * tool calls a competent model writes for each (the plan) and the strings that
 * have to be, and must not be, in what those calls return. This runs each plan
 * through the real tools: the arguments are checked against the tool's own
 * input schema, so a renamed or removed argument fails here and not in
 * production; the tool runs for real, with the database faked at pool.query;
 * and the result is checked for the answer, for anything that must not leak,
 * and for size.
 *
 * It does not test a model. It proves the tools CAN answer: if a case passes
 * here and the assistant still gets it wrong, the model or the prompt is the
 * place to look, not the retrieval. One cases file per cluster, so clusters
 * that land together never edit the same file.
 *
 * A case is skipped, not failed, when it needs a tool that does not exist yet
 * (its plan names one) or a fixture this file has no entry for. That is how a
 * case can be written before the tool it describes.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { buildIndex } from "../../../../scripts/knowledge/compile-knowledge-index.mjs";
import type { KnowledgeIndex } from "@/lib/ai/knowledge-retrieval";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { buildChatTools } = await import("@/lib/ai/chat/tools");
const { __resetKnowledgeIndexForTests, __setKnowledgeIndexForTests } =
  await import("@/lib/ai/knowledge-retrieval");

interface PlannedCall {
  tool: string;
  args: Record<string, unknown>;
}
interface EvalCase {
  id: string;
  question: string;
  plan: PlannedCall[];
  mustInclude?: string[];
  mustNotInclude?: string[];
  requires?: string;
  fixture?: string;
  /** Overrides the per-tool size budget for this case. */
  maxChars?: number;
}

/**
 * Database setups by the name a case gives its `fixture`. A case whose fixture
 * is not here is skipped. Each entry arranges what pool.query answers.
 */
const FIXTURES: Record<string, () => void> = {};

/**
 * The most JSON characters one call of a tool may return, so a lookup cannot
 * cost the next model step more than a reply's worth of tokens. A tool that is
 * not listed is not size-checked. These are the caps the tools enforce:
 * search_knowledge's whole result, a read_knowledge part of 6,000 characters
 * plus the escaping JSON adds, and a release-notes part of 4,000 plus the
 * version lists.
 */
const SIZE_BUDGETS: Record<string, number> = {
  search_knowledge: 5_500,
  read_knowledge: 7_500,
  get_release_notes: 6_000,
};

const DIR = join(process.cwd(), "tests", "fixtures", "ai-chat");
const files = readdirSync(DIR).filter((f) => /^cases-.+\.json$/.test(f));
const tools = buildChatTools(1, {}) as unknown as Record<
  string,
  {
    inputSchema: {
      safeParse(value: unknown): {
        success: boolean;
        data?: unknown;
        error?: unknown;
      };
    };
    execute: (input: unknown, options: unknown) => Promise<unknown>;
  }
>;

beforeAll(() => {
  __setKnowledgeIndexForTests(buildIndex() as KnowledgeIndex);
  return () => __resetKnowledgeIndexForTests();
});

const skipReason = (c: EvalCase): string | null => {
  if (c.plan.length === 0) return "no tool plan (a prompt-level case)";
  const missing = c.plan.find((p) => !(p.tool in tools));
  if (missing)
    return `needs ${missing.tool}${c.requires ? ` (${c.requires})` : ""}`;
  if (c.fixture && !(c.fixture in FIXTURES)) return "no fixture handler";
  return null;
};

describe("the cases files", () => {
  it("exist, and every case has an id, a question and a plan", () => {
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const { cases } = JSON.parse(readFileSync(join(DIR, file), "utf8")) as {
        cases: EvalCase[];
      };
      expect(cases.length, file).toBeGreaterThan(0);
      const ids = new Set<string>();
      for (const c of cases) {
        expect(c.id, file).toBeTruthy();
        expect(ids.has(c.id), `${file}: duplicate id ${c.id}`).toBe(false);
        ids.add(c.id);
        expect(c.question.length, c.id).toBeGreaterThan(0);
        expect(Array.isArray(c.plan), c.id).toBe(true);
      }
    }
  });

  it("is not all skipped: the knowledge cases run on the tools that exist today", () => {
    const { cases } = JSON.parse(
      readFileSync(join(DIR, "cases-knowledge.json"), "utf8"),
    ) as { cases: EvalCase[] };
    expect(cases.filter((c) => skipReason(c) === null)).toHaveLength(
      cases.length,
    );
  });
});

for (const file of files) {
  if (!existsSync(join(DIR, file))) continue;
  const { cases } = JSON.parse(readFileSync(join(DIR, file), "utf8")) as {
    cases: EvalCase[];
  };
  describe(file, () => {
    for (const c of cases) {
      const reason = skipReason(c);
      it.skipIf(reason !== null)(`${c.id}: ${c.question}`, async () => {
        mockQuery.mockReset();
        mockQuery.mockResolvedValue({ rows: [] });
        if (c.fixture) FIXTURES[c.fixture]();

        let text = "";
        for (const call of c.plan) {
          const parsed = tools[call.tool].inputSchema.safeParse(call.args);
          expect(
            parsed.success,
            `${call.tool}(${JSON.stringify(call.args)}) does not satisfy the tool's input schema`,
          ).toBe(true);
          const result = JSON.stringify(
            await tools[call.tool].execute(parsed.data, {
              toolCallId: `eval-${c.id}`,
              messages: [],
            }),
          );
          const budget = c.maxChars ?? SIZE_BUDGETS[call.tool];
          if (budget !== undefined)
            expect(
              result.length,
              `${call.tool} returned ${result.length} chars, over its ${budget} budget`,
            ).toBeLessThanOrEqual(budget);
          text += result;
        }

        // Booleans, not toContain on the text: a failed toContain prints the
        // whole result, which is tens of thousands of characters.
        const lower = text.toLowerCase();
        for (const needle of c.mustInclude ?? [])
          expect(
            lower.includes(needle.toLowerCase()),
            `the results do not contain "${needle}"`,
          ).toBe(true);
        for (const needle of c.mustNotInclude ?? [])
          expect(
            lower.includes(needle.toLowerCase()),
            `the results contain "${needle}"`,
          ).toBe(false);
      });
    }
  });
}
