/**
 * What POST /api/v3/ai/chat streams back: one JSON object per line.
 *
 * It streamed plain text before, which had room for exactly one thing, the
 * answer. With tools the reader also needs to see that something is
 * happening while Vera looks a scan up, and an error that happens after the
 * first word has nowhere to go in a plain-text body except into the answer
 * itself. Reasoning is not an event: the route never sends it.
 *
 * Client-safe: imported by the chat widget and the route alike.
 */

export type ChatStreamEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string }
  /** `reason: "length"` is a reply that hit its length limit; any other
   *  error after the first word is a reply that broke off. */
  | { type: "error"; message: string; reason?: "length" }
  | { type: "done" };

export const CHAT_STREAM_CONTENT_TYPE = "application/x-ndjson; charset=utf-8";

export function encodeChatEvent(event: ChatStreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/**
 * Joins the text blocks of one reply. A provider can end a text block or a
 * tool step without the space the next one needs, which printed
 * "I'lllook that up for you.Change them". A boundary gets a space inside a
 * step and a blank line between steps, unless either side already has
 * whitespace.
 */
export function createTextJoiner() {
  let last = "";
  let pending = "";
  let blockId: string | undefined;
  return {
    step() {
      if (last) pending = "\n\n";
      blockId = undefined;
    },
    block(id: string) {
      if (last && !pending && blockId !== undefined && id !== blockId)
        pending = " ";
      blockId = id;
    },
    text(text: string): string {
      const out =
        pending && !/\s$/.test(last) && !/^\s/.test(text)
          ? pending + text
          : text;
      if (text) pending = "";
      last = out.slice(-1) || last;
      return out;
    },
    reset() {
      last = "";
      pending = "";
      blockId = undefined;
    },
  };
}

/**
 * Incremental decoder. Feed it each decoded chunk as it arrives; it returns
 * the complete events in that chunk and holds a partial line for the next.
 */
export function createChatEventDecoder() {
  let buffer = "";
  function parse(line: string): ChatStreamEvent | null {
    if (!line.trim()) return null;
    try {
      const value = JSON.parse(line) as ChatStreamEvent;
      return value && typeof value.type === "string" ? value : null;
    } catch {
      return null;
    }
  }
  return {
    feed(chunk: string): ChatStreamEvent[] {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      return lines.map(parse).filter((e): e is ChatStreamEvent => e !== null);
    },
    flush(): ChatStreamEvent[] {
      const last = parse(buffer);
      buffer = "";
      return last ? [last] : [];
    },
  };
}

/** The line shown while a tool runs. Keyed by tool name; an unknown name
 *  (a newer server than the cached widget) falls back to the generic one. */
export const TOOL_ACTIVITY_LABELS: Record<string, string> = {
  search_knowledge: "Searching the docs",
  read_knowledge: "Reading the docs",
  find_checks: "Finding checks",
  get_check: "Reading the check",
  get_release_notes: "Reading the changelog",
  get_plans: "Checking the plans",
  get_product_facts: "Looking up product facts",
  list_my_scans: "Looking through your scans",
  get_scan: "Opening the scan",
  get_my_account: "Checking your account",
  get_my_stats: "Counting your scans",
  list_my_api_keys: "Checking your API keys",
  list_my_domains: "Checking your domains",
};

export const TOOL_ACTIVITY_FALLBACK = "Looking that up";
