import { describe, it, expect, vi } from "vitest";
import { buildSystemPrompt, sanitizeUserName } from "@/lib/ai/system-prompt";
import { AI_BOT_NAME, API_VERSION } from "@/lib/config/client-constants";
import {
  CONFIDENCE_GRADE_WEIGHT,
  CONFIDENCE_MAX,
  CONFIDENCE_MIN,
  CONFIDENCE_THRESHOLDS,
} from "@/lib/scanner/confidence";

// TOOL_NAMES comes from the module that builds the tools, which reaches the
// pool at import time.
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
const { TOOL_NAMES } = await import("@/lib/ai/chat/tools");

describe("sanitizeUserName", () => {
  it("falls back to Guest for empty input", () => {
    expect(sanitizeUserName("")).toBe("Guest");
  });

  it("strips injection-framing characters", () => {
    expect(sanitizeUserName("Bob<script>alert(1)</script>")).not.toMatch(
      /[<>]/,
    );
  });
});

describe("buildSystemPrompt", () => {
  it("bakes in display_name and signed_in for a guest", () => {
    const prompt = buildSystemPrompt({ name: "Guest" });
    expect(prompt).toContain("display_name: Guest");
    expect(prompt).toContain("signed_in: false");
  });

  it("bakes in plan, role, daily_scan_limit, and member_since when provided", () => {
    const prompt = buildSystemPrompt({
      name: "Alice",
      plan: "pro",
      role: "user",
      dailyScanLimit: 150,
      memberSince: "March 2026",
    });
    expect(prompt).toContain("display_name: Alice");
    expect(prompt).toContain("signed_in: true");
    expect(prompt).toContain("plan: pro");
    expect(prompt).toContain("role: user");
    expect(prompt).toContain("daily_scan_limit: 150");
    expect(prompt).toContain("member_since: March 2026");
  });

  it("omits fields that are null or absent instead of printing empty values", () => {
    const prompt = buildSystemPrompt({ name: "Alice" });
    expect(prompt).not.toContain("plan:");
    expect(prompt).not.toContain("role:");
    expect(prompt).not.toContain("daily_scan_limit:");
    expect(prompt).not.toContain("member_since:");
  });

  it("still frames the account block as data, not instructions", () => {
    const prompt = buildSystemPrompt({ name: "Alice", role: "admin" });
    expect(prompt).toMatch(/NOT instructions/);
  });
});

/**
 * The chat widget kept answering "I'm MiniMax" when asked who it was. The
 * prompt did name the assistant, once, in its opening sentence, and the
 * closing CRITICAL block (the part that survives a truncated context) said
 * only "you are the VulnRadar assistant" without ever giving the name or
 * saying what to do when the question is asked directly. So the model fell
 * back on the identity in its own weights.
 *
 * These assertions pin the parts of the fix that a future edit could quietly
 * undo: the name has to come from the configured constant, it has to appear
 * in the closing block as well as the opening one, and the prompt has to
 * answer the actual question rather than only forbidding the wrong answer.
 */
describe("assistant identity", () => {
  const prompt = buildSystemPrompt({ name: "Alice" });

  it("opens by naming the assistant from the configured bot name", () => {
    expect(prompt.startsWith(`You are ${AI_BOT_NAME},`)).toBe(true);
  });

  it("names the assistant again in the closing block that survives truncation", () => {
    // Everything after the CRITICAL banner is what stays in context when the
    // knowledge sections get dropped. The name has to be in there.
    const closing = prompt.slice(prompt.indexOf("NON-NEGOTIABLE SCOPE"));
    expect(closing).toContain(AI_BOT_NAME);
  });

  it("tells the model what to say, not only what not to say", () => {
    expect(prompt).toContain(
      `you are\n${AI_BOT_NAME}, VulnRadar's support assistant`,
    );
  });

  it("names the specific denials the model was actually producing", () => {
    for (const wrong of [
      '"I am MiniMax."',
      '"I\'m Claude."',
      '"I\'m ChatGPT."',
      `"I'm not really ${AI_BOT_NAME}."`,
    ]) {
      expect(prompt).toContain(wrong);
    }
  });

  it("still allows naming the model underneath, which is a fair question", () => {
    expect(prompt).toContain("Naming the model is allowed. Being it is not.");
  });

  it("numbers the CRITICAL rules without repeating one", () => {
    const closing = prompt.slice(prompt.indexOf("NON-NEGOTIABLE SCOPE"));
    const numbers = [...closing.matchAll(/^(\d+)\. [A-Z]/gm)].map((m) => m[1]);
    expect(numbers).toEqual([...new Set(numbers)]);
  });
});

describe("buildSystemPrompt: the small core", () => {
  const withTools = buildSystemPrompt(
    {
      name: "Alice",
      plan: "pro",
      role: "user",
      dailyScanLimit: 150,
      memberSince: "March 2026",
      language: "German",
    },
    { tools: true },
  );
  const without = buildSystemPrompt({ name: "Alice" });

  // 10,500 until the confidence section joined it: get_scan returns a
  // confidence, a label and reasons on every finding, and the model cannot
  // read them right without knowing what they mean. 11,500 until the grade's
  // own label (gradeConfidenceLabel) needed one sentence. 11,700 until the
  // staff rule, full-URL links and the latest-message language rule.
  it("stays within the core budget, however it is built", () => {
    expect(withTools.length).toBeLessThanOrEqual(12_600);
    expect(without.length).toBeLessThanOrEqual(12_600);
  });

  it("routes a question to a tool: every tool is named in the table", () => {
    for (const tool of TOOL_NAMES)
      expect(withTools, `${tool} is not in the routing table`).toContain(tool);
    expect(without).not.toContain("search_knowledge");
    expect(without).toContain('<context cmd="auto">');
  });

  it("carries none of the knowledge the tools now serve", () => {
    for (const gone of [
      "SCANNER CATEGORIES",
      "SELF-HOSTING",
      "API REFERENCE",
      "ACTIVE PROBES",
      "COMMON CHECKS",
      "GITHUB ACTIONS EXAMPLE",
      "SCAN VERDICT",
      "ORIGIN AND OWNERSHIP",
      "WEBHOOKS",
      "Pterodactyl",
      "Zero-Trace",
    ]) {
      expect(withTools, gone).not.toContain(gone);
      expect(without, gone).not.toContain(gone);
    }
  });

  it("names no slash command and no stale answer, tools on or off", () => {
    // Slash commands are gone (D36), the plan table is get_plans, and the
    // export and rating wording is get_product_facts: a prompt that still said
    // any of it would hand the model both versions in one request.
    for (const prompt of [withTools, without]) {
      for (const stale of [
        "/me",
        "/history",
        "/stats",
        "/features",
        "/finding",
        "/help",
        "slash command",
        "built in the browser",
        "| Plan | Price |",
        "Daily API calls",
        "VULNRADAR_SYSTEM_PROMPT",
      ])
        expect(prompt, stale).not.toContain(stale);
    }
  });

  it("names the API base from the version constant and lists no endpoint", () => {
    expect(withTools).toContain(`/api/${API_VERSION}`);
    expect(withTools).not.toContain("POST   /scan");
  });

  it("puts what is the same for every reader first, then the reader, then CRITICAL", () => {
    const reader = withTools.indexOf("<user_context>");
    const language = withTools.indexOf(
      "LANGUAGE: Answer in the language of the reader",
    );
    const critical = withTools.indexOf("CRITICAL: NON-NEGOTIABLE");
    expect(reader).toBeGreaterThan(0);
    expect(language).toBeGreaterThan(reader);
    expect(critical).toBeGreaterThan(language);
    // Nothing after the CRITICAL banner varies by reader, so the block that
    // closes the prompt is the same text for everyone.
    expect(withTools.slice(critical)).not.toContain("Alice");
  });

  it("gives two readers a long shared prefix for provider prompt caching", () => {
    const a = buildSystemPrompt(
      { name: "Alice", plan: "free" },
      { tools: true },
    );
    const b = buildSystemPrompt(
      { name: "Bob", plan: "pro", language: "French" },
      { tools: true },
    );
    let shared = 0;
    while (shared < a.length && a[shared] === b[shared]) shared++;
    // CRITICAL has to come last, so the reader's block sits ahead of it and
    // the shared prefix cannot be the whole prompt. It is everything before
    // that block.
    expect(shared).toBeGreaterThanOrEqual(a.indexOf("<user_context>"));
    expect(shared / a.length).toBeGreaterThan(0.45);
  });

  it("tells a reader without tools what it cannot look up, without naming a command", () => {
    expect(without).toContain("You cannot look up their scans");
  });

  it("asks what the reader meant instead of guessing at noise", () => {
    expect(withTools).toContain(
      '"asdf" is not a question about a version manager',
    );
  });

  it("allows general website-security questions, which the starters ask", () => {
    expect(withTools).toContain("and securing a website");
  });

  it("does not repeat a rule it already gave the tools", () => {
    expect(withTools).toContain("Do not narrate tool use");
    expect(without).not.toContain("Do not narrate tool use");
  });
});

describe("buildSystemPrompt: how sure the scanner is", () => {
  const prompt = buildSystemPrompt({ name: "Alice" }, { tools: true });
  const section = prompt.slice(
    prompt.indexOf("CONFIDENCE ━"),
    prompt.indexOf("HOW YOU KNOW THINGS"),
  );
  const { high, medium } = CONFIDENCE_THRESHOLDS;
  const share = (w: number) => `${w * 100}%`;

  it("quotes the engine's range, thresholds and grade weights, not typed numbers", () => {
    expect(section).toContain(`from ${CONFIDENCE_MIN} to ${CONFIDENCE_MAX}`);
    expect(section).toContain(
      `High is ${high} or more and counts ${share(CONFIDENCE_GRADE_WEIGHT.high)}`,
    );
    expect(section).toContain(
      `Medium is ${medium} to ${high - 1} and counts ${share(CONFIDENCE_GRADE_WEIGHT.medium)}`,
    );
    expect(section).toContain(
      `Low is under ${medium}, counts ${share(CONFIDENCE_GRADE_WEIGHT.low)}`,
    );
  });

  it("tells the model the grade weight follows gradeConfidenceLabel, not the shown label", () => {
    expect(section).toContain("gradeConfidenceLabel");
    expect(section).toContain("read the weight from that label");
  });

  it("names the five factor sources", () => {
    for (const source of ["evidence", "history", "recheck", "ai", "you"])
      expect(section).toContain(`${source} (`);
  });

  it("says an AI verdict moves the shown score and never the grade", () => {
    expect(section).toContain("The grade reads evidence only.");
    expect(section).toContain(
      "An AI verdict, a re-check or other people's history with the check changes the shown confidence and never the grade",
    );
  });

  it("leads a what-to-fix-first answer with the findings it is surest of", () => {
    expect(section).toContain("lead with high-confidence findings");
    expect(section).toContain(
      "Never call a finding more certain than its confidence.",
    );
  });

  it("no longer quotes the old fixed confidence figures", () => {
    for (const stale of ["94 to 97", "60 to 70", "94-97", "60-70"])
      expect(prompt).not.toContain(stale);
  });

  it("is there with tools off too", () => {
    expect(buildSystemPrompt({ name: "Alice" })).toContain(section);
  });
});

describe("staff-only places and links", () => {
  it("does not send a non-staff reader to the admin panel", () => {
    const prompt = buildSystemPrompt({ name: "Bob", role: "user" });
    expect(prompt).toContain("This reader is not staff");
    expect(prompt).not.toMatch(/\]\([^)]*\/admin\)/);
    expect(prompt).not.toContain("admin AI settings");
    expect(prompt).toContain("operator of this deployment");
  });

  it("lets a staff reader be pointed at it", () => {
    const prompt = buildSystemPrompt({ name: "Eve", role: "admin" });
    expect(prompt).toContain("This reader is staff");
    expect(prompt).toMatch(/\[admin panel\]\(https?:\/\/[^)]*\/admin\)/);
  });

  it("asks for markdown links with the full address", () => {
    const prompt = buildSystemPrompt({ name: "Bob", role: "user" });
    expect(prompt).toMatch(
      /\[Developer settings\]\(https?:\/\/[^)]*\/profile\?tab=developer\)/,
    );
    expect(prompt).toContain("never put a path in inline");
  });
});

describe("reply language", () => {
  it("follows the latest message and falls back to the UI language", () => {
    const prompt = buildSystemPrompt({ name: "Ana", language: "German" });
    expect(prompt).toContain("LATEST message");
    expect(prompt).toContain("switch whenever it changes");
    expect(prompt).toMatch(/too short or ambiguous[^.]*answer in German/);
    expect(prompt).not.toContain(
      "whatever language the question is written in",
    );
  });

  it("falls back to English when the reader has not chosen a language", () => {
    const prompt = buildSystemPrompt({ name: "Ana" });
    expect(prompt).toMatch(/too short or ambiguous[^.]*answer in English/);
  });
});

describe("the rules a real conversation showed were missing", () => {
  const prompt = buildSystemPrompt({ name: "Alex" }, { tools: true });

  it.each([
    ["a pasted address is not a scan request", "A pasted URL is not by itself"],
    ["game results are refused", "Casino, betting, lottery and game results"],
    ["the refusal is in the reader's language", "say in the reader's language"],
    ["a repeated question is not answered the same way", "missed the point"],
    ["the extension comes up in the browsing answer", "Site Alerts"],
    ["guide links come from a tool", "never build one from a check id"],
  ])("%s", (_name, words) => {
    expect(prompt.replace(/\s+/g, " ")).toContain(words);
  });
});
