import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

/**
 * What the chat's tools are allowed to be: read-only lookups for the reader
 * who is signed in, and nothing else.
 *
 * Every tool result is text the model reads next to text a scanned page or
 * another person wrote, so the assistant can be talked into calling any tool
 * with any arguments. That is survivable only while no tool can change
 * anything, reach the network, act for an identity the model names, or reach
 * into the admin side. A tool that needs any of those is a separate decision,
 * with a confirmation outside the model, not an edit that slips past here.
 */

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const CHAT_DIR = join(process.cwd(), "lib", "ai", "chat");
const read = (file: string) => readFileSync(join(CHAT_DIR, file), "utf8");

// The modules the registry composes, and any other file in lib/ai/chat that
// defines a tool, so a new tool module is covered without an edit here.
const registry = read("tools.ts");
const composed = [
  ...registry.matchAll(/from "@\/lib\/ai\/chat\/([\w-]+)"/g),
].map((m) => `${m[1]}.ts`);
const defining = readdirSync(CHAT_DIR).filter(
  (file) =>
    file.endsWith(".ts") &&
    /import \{[^}]*\btool\b[^}]*\} from "ai"/.test(read(file)),
);
const TOOL_MODULES = [...new Set(["tools.ts", ...composed, ...defining])];

describe("the chat tool modules", () => {
  it("are found: the registry and the three modules it composes at least", () => {
    for (const file of [
      "tools.ts",
      "knowledge-tools.ts",
      "account-tools.ts",
      "facts-tools.ts",
    ])
      expect(TOOL_MODULES).toContain(file);
  });

  it.each(TOOL_MODULES)("%s writes nothing to the database", (file) => {
    expect(read(file)).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER)\b/);
  });

  it.each(TOOL_MODULES)("%s makes no network request", (file) => {
    expect(read(file)).not.toMatch(/(^|[^\w.])fetch\(|safeFetch|node:https?\b/);
  });

  it.each(TOOL_MODULES)("%s imports nothing from the admin side", (file) => {
    expect(read(file)).not.toMatch(/from "(@\/|\.\.\/)+lib\/admin\//);
  });
});

describe("the tool inputs", () => {
  it("take no identity: the session user is the only one a tool can act for", async () => {
    const { buildChatTools } = await import("@/lib/ai/chat/tools");
    const tools = buildChatTools(1, {});
    expect(Object.keys(tools).length).toBeGreaterThan(0);
    for (const [name, def] of Object.entries(tools)) {
      const schema = z.toJSONSchema(def.inputSchema as z.ZodType) as {
        properties?: Record<string, unknown>;
      };
      for (const property of Object.keys(schema.properties ?? {}))
        expect(property, name).not.toMatch(/user|account|email|owner|team/i);
    }
  });
});
