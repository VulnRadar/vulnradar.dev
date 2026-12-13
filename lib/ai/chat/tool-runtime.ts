import type { ToolSet } from "ai";

import { logError } from "@/lib/logging/log";

/**
 * What one chat reply may spend on tools, and the record of what it spent.
 *
 * The step cap alone bounded round trips, not lookups: a model can ask for
 * twenty scans in one step, and the SDK runs every call of a step at once by
 * default. Any signed-in reader can ask for that without any injection, sixty
 * times an hour. So every execute is wrapped: a call over budget is answered
 * with an error instead of being run, and each call, run or refused, leaves
 * an audit entry the route stores beside the reply.
 */

export const TOOL_LIMITS = {
  calls: 8,
  resultChars: 60_000,
  perTool: {
    search_knowledge: 4,
    read_knowledge: 4,
    get_scan: 5,
  } as Record<string, number>,
};

/** Tool round trips per reply. Each one re-sends the conversation, so this is
 *  also the ceiling on how much one message can cost. */
export const MAX_STEPS = 5;
/** Lookups run at once within one step; the SDK default is unlimited. */
export const TOOL_CALL_CONCURRENCY = 3;

/** Entries kept per reply, the same ceiling as the stored tool name list. */
const MAX_AUDIT = 20;
const MAX_ARG_CHARS = 120;

export type ToolOutcome =
  "ok" | "not_found" | "denied_budget" | "invalid_input" | "error";

export interface ToolAuditEntry {
  name: string;
  /** 1 for the first model call of the reply. */
  step: number;
  ms: number;
  outcome: ToolOutcome;
  resultChars: number;
  arg?: string;
}

/**
 * The argument worth keeping per tool: what was searched or opened. Nothing
 * for the account listings, whose filter can be a private host name.
 */
const AUDIT_ARG: Record<string, string> = {
  search_knowledge: "query",
  find_checks: "query",
  read_knowledge: "ref",
  get_check: "id",
  get_release_notes: "version",
  get_scan: "scan_id",
};

export function describeCall(name: string, input: unknown): string | undefined {
  const key = AUDIT_ARG[name];
  const value =
    key && input && typeof input === "object"
      ? (input as Record<string, unknown>)[key]
      : undefined;
  return typeof value === "string" && value
    ? value.slice(0, MAX_ARG_CHARS)
    : undefined;
}

const isNotFound = (result: unknown) =>
  !!result &&
  typeof result === "object" &&
  (result as { found?: unknown }).found === false;

export function createToolRuntime(maxSteps: number, limits = TOOL_LIMITS) {
  let step = 0;
  let calls = 0;
  let chars = 0;
  const perTool = new Map<string, number>();
  const audit: ToolAuditEntry[] = [];
  const recorded = new Set<string>();

  // Keyed by call id, so a call the SDK timed out and the late return of its
  // execute cannot both leave an entry.
  function record(callId: string, entry: ToolAuditEntry) {
    if (recorded.has(callId)) return;
    recorded.add(callId);
    if (audit.length < MAX_AUDIT) audit.push(entry);
  }

  function overBudget(name: string): boolean {
    return (
      calls >= limits.calls ||
      chars >= limits.resultChars ||
      (perTool.get(name) ?? 0) >= (limits.perTool[name] ?? Infinity)
    );
  }

  return {
    audit,

    /** For streamText: tracks the step, and takes the tools away on the
     *  last one so the reply ends in words rather than another lookup. */
    prepareStep({ stepNumber }: { stepNumber: number }) {
      step = stepNumber;
      return stepNumber >= maxSteps - 1 ? { toolChoice: "none" as const } : {};
    },

    wrap<T extends ToolSet>(tools: T): T {
      return Object.fromEntries(
        Object.entries(tools).map(([name, t]) => {
          const execute = t.execute;
          if (!execute) return [name, t];
          return [
            name,
            {
              ...t,
              execute: async (
                input: unknown,
                options: Parameters<typeof execute>[1],
              ) => {
                const base = {
                  name,
                  step: step + 1,
                  arg: describeCall(name, input),
                };
                if (overBudget(name)) {
                  record(options.toolCallId, {
                    ...base,
                    ms: 0,
                    outcome: "denied_budget",
                    resultChars: 0,
                  });
                  return { error: "tool budget used" };
                }
                calls++;
                perTool.set(name, (perTool.get(name) ?? 0) + 1);
                const started = performance.now();
                const ms = () => Math.round(performance.now() - started);
                try {
                  const result = await execute(input as never, options);
                  const size = JSON.stringify(result)?.length ?? 0;
                  chars += size;
                  record(options.toolCallId, {
                    ...base,
                    ms: ms(),
                    outcome: isNotFound(result) ? "not_found" : "ok",
                    resultChars: size,
                  });
                  return result;
                } catch (err) {
                  record(options.toolCallId, {
                    ...base,
                    ms: ms(),
                    outcome: "error",
                    resultChars: 0,
                  });
                  // The model gets a plain failure, not the database's own
                  // message, which would go to a third-party provider.
                  logError("ai-chat", `tool ${name} failed`, err);
                  return { error: "lookup failed" };
                }
              },
            },
          ];
        }),
      ) as T;
    },

    /** A call the wrapper never finished: input the schema refused or an
     *  unknown tool (the SDK marks the call invalid), or a call the SDK timed
     *  out. Calls that ran are already in. */
    recordUnrun(
      part: { toolCallId: string; toolName: string; input: unknown },
      outcome: "invalid_input" | "error",
    ) {
      record(part.toolCallId, {
        name: part.toolName,
        step: step + 1,
        ms: 0,
        outcome,
        resultChars: 0,
        arg: describeCall(part.toolName, part.input),
      });
    },
  };
}
