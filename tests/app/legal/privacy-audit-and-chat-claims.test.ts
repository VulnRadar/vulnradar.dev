import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";

/**
 * What the privacy policy says about the audit log, the extension's lookups
 * and the AI chat, held to the code that does it. The retention windows are
 * rendered from settings, never typed, so the tests check the keys are read
 * (and compiled for the knowledge file) rather than a number.
 */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const policy = read("app/legal/privacy/page.tsx").replace(/\s+/g, " ");

describe("privacy policy audit log retention", () => {
  it("reads both windows from the settings the cleanup pass reads", () => {
    for (const key of [
      "CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS",
      "CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS",
    ] as const) {
      expect(SETTINGS_REGISTRY[key]).toBeDefined();
      expect(policy).toContain(`"${key}"`);
    }
    expect(policy).toContain("Routine events are kept {systemEventDays} days");
    expect(policy).toContain("critical events {auditLogDays} days");
  });

  it("keeps the archive promise for staff actions and says system events are not archived", () => {
    expect(policy).toContain("permanent, indefinite compliance archive");
    expect(policy).toMatch(/These are not archived\./);
  });

  it("says a deleted staff member's actions stay as Former staff member", () => {
    expect(policy).toContain(
      "under the name &quot;Former staff member&quot;, with no name, address or id",
    );
    expect(read("lib/auth/account-deletion.ts")).toContain(
      "'Former staff member'",
    );
  });

  it("says the user's own security events are in their export, by name and time", () => {
    expect(policy).toContain("in your data export by name and time only");
    expect(read("app/api/internal/data-request/route.ts")).toContain(
      "securityEvents: securityEventsData.rows",
    );
  });

  it("is compiled into the legal knowledge with the same default", () => {
    const script = read("scripts/knowledge/compile-legal-knowledge.mjs");
    expect(script).toContain(
      'systemEventDays: "CONFIG_CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS"',
    );
    expect(read("lib/config/config-values.ts")).toMatch(
      /CONFIG_CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS\s*=\s*\d+/,
    );
  });
});

describe("privacy policy extension addresses", () => {
  it("narrows what Site Alerts sends to the URL without query string or fragment", () => {
    expect(policy).toContain(
      "The hostname and the URL without its query string or fragment of pages you open",
    );
    expect(policy).toContain(
      "A Site Alerts lookup drops the query string and the fragment",
    );
  });

  it("no longer says the extension sends the hostname and URL, unqualified", () => {
    expect(policy).not.toMatch(/only sends the hostname and URL,/);
    expect(policy).not.toMatch(/The hostname and URL of pages you open/);
  });
});

describe("privacy policy AI chat", () => {
  it("lists what the assistant looks up, matching the tools it has", () => {
    const tools = read("lib/ai/chat/account-tools.ts");
    for (const name of [
      "list_my_scans",
      "get_my_account",
      "get_my_stats",
      "list_my_api_keys",
      "list_my_domains",
    ]) {
      expect(tools).toContain(name);
    }
    expect(policy).toContain("your recent scans and their findings");
    expect(policy).toContain("your plan and today&apos;s scan quota");
    expect(policy).toContain(
      "the name, prefix and state of your API keys (never the key itself)",
    );
    expect(policy).toContain("your verified domains");
    expect(policy).toContain("while a staff member is signed in as you");
  });

  it("says chat always uses the operator's key", () => {
    expect(policy).toContain("always runs on the key the operator configured");
    expect(policy).toContain("it always uses the operator&apos;s key");
    // The route never resolves a user-configured provider.
    expect(read("app/api/internal/ai/chat/route.ts")).not.toContain(
      "user-ai-config",
    );
  });

  it("says the tool-call record is deleted with the conversation and exported", () => {
    expect(policy).toContain("That record is deleted with the conversation");
    expect(read("lib/database/schema/02-features.mjs")).toMatch(
      /conversation_id INTEGER NOT NULL REFERENCES ai_conversations\(id\) ON DELETE CASCADE/,
    );
    expect(read("app/api/internal/data-request/route.ts")).toContain(
      "e.tool_calls",
    );
  });
});
