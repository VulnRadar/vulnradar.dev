import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

import {
  createChatEventDecoder,
  createTextJoiner,
  encodeChatEvent,
  TOOL_ACTIVITY_LABELS,
} from "@/lib/ai/chat/stream-protocol";

const { TOOL_NAMES } = await import("@/lib/ai/chat/tools");

describe("chat stream protocol", () => {
  it("round-trips events split across arbitrary chunk boundaries", () => {
    const wire =
      encodeChatEvent({ type: "tool", name: "get_scan" }) +
      encodeChatEvent({ type: "text", text: "Hello\nworld" }) +
      encodeChatEvent({ type: "done" });
    const decoder = createChatEventDecoder();
    const out = [];
    for (let i = 0; i < wire.length; i += 7)
      out.push(...decoder.feed(wire.slice(i, i + 7)));
    out.push(...decoder.flush());
    expect(out).toEqual([
      { type: "tool", name: "get_scan" },
      { type: "text", text: "Hello\nworld" },
      { type: "done" },
    ]);
  });

  it("skips a line that is not an event instead of throwing", () => {
    const decoder = createChatEventDecoder();
    expect(decoder.feed('garbage\n{"type":"done"}\n')).toEqual([
      { type: "done" },
    ]);
  });

  it("has an activity label for every tool the server can call", () => {
    for (const name of TOOL_NAMES)
      expect(TOOL_ACTIVITY_LABELS[name]).toBeTruthy();
  });
});

describe("createTextJoiner", () => {
  function join(parts: Array<["step"] | ["block", string] | ["text", string]>) {
    const j = createTextJoiner();
    let out = "";
    for (const p of parts) {
      if (p[0] === "step") j.step();
      else if (p[0] === "block") j.block(p[1]);
      else out += j.text(p[1]);
    }
    return out;
  }

  it("puts a space between two text blocks of one step", () => {
    expect(
      join([
        ["step"],
        ["block", "a"],
        ["text", "I'll"],
        ["block", "b"],
        ["text", "look that up."],
      ]),
    ).toBe("I'll look that up.");
  });

  it("puts a blank line between the text of two steps", () => {
    expect(
      join([
        ["step"],
        ["block", "0"],
        ["text", "for you."],
        ["step"],
        ["block", "0"],
        ["text", "Change them"],
      ]),
    ).toBe("for you.\n\nChange them");
  });

  it("adds nothing when either side already has whitespace, or inside a block", () => {
    expect(
      join([
        ["step"],
        ["block", "a"],
        ["text", "One "],
        ["text", "two"],
        ["step"],
        ["block", "a"],
        ["text", "\nthree"],
      ]),
    ).toBe("One two\nthree");
  });

  it("adds nothing before the first text, and starts over on reset", () => {
    const j = createTextJoiner();
    j.step();
    j.block("a");
    expect(j.text("Hi")).toBe("Hi");
    j.reset();
    j.step();
    j.block("b");
    expect(j.text("again")).toBe("again");
  });
});
