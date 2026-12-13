import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ToolOutcome } from "@/lib/ai/chat/tool-runtime";

const source = readFileSync(
  join(process.cwd(), "app", "admin", "ai-chats", "[id]", "page.tsx"),
  "utf8",
);

describe("AI conversation page: tool calls", () => {
  it("names every audit outcome in words, not only by colour", () => {
    const outcomes: Record<ToolOutcome, string> = {
      ok: "ok:",
      not_found: '"not found"',
      denied_budget: '"over budget"',
      invalid_input: '"bad input"',
      error: '"failed"',
    };
    for (const text of Object.values(outcomes)) expect(source).toContain(text);
  });

  it("shows chips from the audit and still renders rows recorded before it", () => {
    expect(source).toContain("event?.usage?.toolAudit?.length");
    expect(source).toContain('Looked up: {event.toolCalls.join(", ")}');
  });
});
