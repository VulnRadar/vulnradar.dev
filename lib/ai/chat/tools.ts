import {
  ACCOUNT_TOOL_NAMES,
  buildAccountTools,
} from "@/lib/ai/chat/account-tools";
import {
  KNOWLEDGE_TOOL_NAMES,
  buildKnowledgeTools,
} from "@/lib/ai/chat/knowledge-tools";
import { FACT_TOOL_NAMES, buildFactTools } from "@/lib/ai/chat/facts-tools";

/**
 * What Vera can look up for itself.
 *
 * The assistant used to know only what the keyword search had pasted into the
 * conversation before its turn, so a question the search did not match was
 * answered from nothing, and a follow-up about a scan the user had loaded
 * three turns ago was answered from a context block that had long since been
 * trimmed. Each tool reads one thing precisely, when the model decides it
 * needs it. These tools are the only way the chat reaches the product's data:
 * a message that starts with a slash is plain text like any other.
 *
 * The tools live in three modules by what they read, so each can grow without
 * editing the others: knowledge-tools.ts (docs, checks, release notes),
 * account-tools.ts (the signed-in reader's own scans, plan and quota) and
 * facts-tools.ts (answers computed in code). This file only composes them and
 * re-exports the functions the tests call directly.
 */

export {
  KNOWLEDGE_SOURCES,
  findChecksTool,
  getCheck,
  getReleaseNotes,
  searchKnowledge,
} from "@/lib/ai/chat/knowledge-tools";
export {
  getMyAccount,
  getMyStats,
  getScan,
  listMyScans,
} from "@/lib/ai/chat/account-tools";

export const TOOL_NAMES = [
  ...KNOWLEDGE_TOOL_NAMES,
  ...ACCOUNT_TOOL_NAMES,
  ...FACT_TOOL_NAMES,
] as const;
export type ChatToolName = (typeof TOOL_NAMES)[number];

/** `session.impersonatedBy` turns every account lookup off (owner decision T9). */
export function buildChatTools(
  userId: number,
  session: { impersonatedBy?: number | null },
) {
  return {
    ...buildKnowledgeTools(),
    ...buildAccountTools(userId, session),
    // An impersonating staff member must not see which plan the reader is on.
    ...buildFactTools(session.impersonatedBy ? undefined : userId),
  } satisfies Record<ChatToolName, unknown>;
}
