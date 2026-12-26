import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ToolOutcome } from "@/lib/ai/chat/tool-runtime";
import en from "@/lib/i18n/messages/en/adminActivity.json";

const source = readFileSync(
  join(process.cwd(), "app", "admin", "ai-chats", "[id]", "page.tsx"),
  "utf8",
);

describe("AI conversation page: tool calls", () => {
  it("names every audit outcome in words, not only by colour", () => {
    // An answered call is the plain chip: the page adds no word to it.
    const outcomes: Record<Exclude<ToolOutcome, "ok">, string> = {
      not_found: "not found",
      denied_budget: "over budget",
      invalid_input: "bad input",
      error: "failed",
    };
    expect(en.chats.outcome).toEqual(outcomes);
    expect(source).toContain("t(`outcome.${outcome}`)");
  });

  it("shows chips from the audit and still renders rows recorded before it", () => {
    expect(source).toContain("event?.usage?.toolAudit?.length");
    expect(source).toContain(
      't("lookedUpTools", { tools: event.toolCalls.join(", ") })',
    );
    expect(en.chats.lookedUpTools).toBe("Looked up: {tools}");
  });
});
