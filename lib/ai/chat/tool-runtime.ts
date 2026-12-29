import type { ModelMessage, ToolResultPart, ToolSet } from "ai";

import { neutraliseFence } from "@/lib/ai/chat/untrusted";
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

const LAST_STEP_NOTE =
  "[Server note: the lookups for this reply are used up. Answer the question now, in words, from the results above. If they do not cover it, say what is missing.]";

function resultText(part: ToolResultPart): string {
  const { output } = part;
  // Account tools already hand the model a fenced envelope of their own.
  if (output.type === "text") return output.value;
  const body =
    output.type === "error-text"
      ? output.value
      : "value" in output
        ? JSON.stringify(output.value)
        : output.type;
  // The name of a call the SDK found invalid is whatever the model wrote.
  const name = part.toolName.replace(/[^\w-]/g, "");
  return `<tool_result tool="${name}" trust="data">${neutraliseFence(body ?? "null")}</tool_result>`;
}

/**
 * The conversation with every tool call and result turned into plain text,
 * for a request that offers no tools: Anthropic-style APIs refuse tool_use
 * and tool_result blocks when no tools are defined. Results go in as the
 * reader's side of the conversation, inside the same tool_result envelope the
 * prompt already tells the model is data.
 */
export function answerOnlyMessages(messages: ModelMessage[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  const push = (role: "user" | "assistant", text: string) => {
    if (!text) return;
    const prev = out[out.length - 1];
    if (prev?.role === role && typeof prev.content === "string")
      prev.content = `${prev.content}\n\n${text}`;
    else out.push({ role, content: text });
  };
  for (const m of messages) {
    if (m.role === "assistant")
      push(
        "assistant",
        typeof m.content === "string"
          ? m.content
          : m.content
              .map((p) => (p.type === "text" ? p.text : ""))
              .join("")
              .trim(),
      );
    else if (m.role === "tool")
      push(
        "user",
        m.content
          .map((p) => (p.type === "tool-result" ? resultText(p) : ""))
          .filter(Boolean)
          .join("\n\n"),
      );
    else if (m.role === "user" && typeof m.content === "string")
      push("user", m.content);
    else out.push(m);
  }
  push("user", LAST_STEP_NOTE);
  return out;
}

/** What a call already made in this reply gets instead of the same result
 *  again. The first one is still in front of the model. */
const REPEATED_CALL = {
  note: "Same call as before in this reply. Use the result you already have.",
};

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
  const made = new Set<string>();
  let lastStepMessages: ModelMessage[] | null = null;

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

    /** For streamText: tracks the step, and sends the last one with no tools
     *  at all and the lookups so far as plain text, so the reply ends in
     *  words. toolChoice "none" alone was ignored by some providers, and the
     *  SDK then failed the whole reply. */
    prepareStep({
      stepNumber,
      messages = [],
    }: {
      stepNumber: number;
      messages?: ModelMessage[];
    }) {
      step = stepNumber;
      if (stepNumber < maxSteps - 1) return {};
      lastStepMessages = answerOnlyMessages(messages);
      return {
        activeTools: [],
        toolChoice: "none" as const,
        messages: lastStepMessages,
      };
    },

    /** What the last step was sent, for one text-only retry when a provider
     *  answers it with a tool call anyway. Null until the last step runs. */
    get lastStepMessages() {
      return lastStepMessages;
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
                const call = `${name} ${JSON.stringify(input)}`;
                if (made.has(call)) {
                  record(options.toolCallId, {
                    ...base,
                    ms: 0,
                    outcome: "ok",
                    resultChars: JSON.stringify(REPEATED_CALL).length,
                  });
                  return REPEATED_CALL;
                }
                if (overBudget(name)) {
                  record(options.toolCallId, {
                    ...base,
                    ms: 0,
                    outcome: "denied_budget",
                    resultChars: 0,
                  });
                  return { error: "tool budget used" };
                }
                made.add(call);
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
                  made.delete(call);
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
