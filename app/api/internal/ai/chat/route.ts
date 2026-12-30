import {
  APICallError,
  RetryError,
  stepCountIs,
  streamText,
  ToolChoiceViolationError,
  type ModelMessage,
  type TextStreamPart,
  type ToolSet,
} from "ai";

import { buildSystemPrompt, sanitizeUserName } from "@/lib/ai/system-prompt";
import {
  LOCALE_COOKIE,
  LOCALE_ENGLISH_NAMES,
  isLocale,
  resolveLocale,
} from "@/lib/i18n/config";
import { buildRetrievedContextBlock } from "@/lib/ai/knowledge-retrieval";
import { resolveInstanceModel } from "@/lib/ai/instance-model";
import {
  resolveProviderName,
  resolveAiBaseUrl,
  isAnthropicProvider,
} from "@/lib/ai/provider";
import { recordProviderFailure } from "@/lib/ai/provider-failure";
import { logAiCall } from "@/lib/ai/call-log";
import { conversationModel, resolveChatModel } from "@/lib/ai/chat/model";
import { TRANSLATES_WITH } from "@/lib/ai/translate";
import { buildChatTools } from "@/lib/ai/chat/tools";
import { ACCOUNT_TOOL_NAMES } from "@/lib/ai/chat/account-tools";
import {
  MAX_STEPS,
  TOOL_CALL_CONCURRENCY,
  createToolRuntime,
} from "@/lib/ai/chat/tool-runtime";
import {
  CHAT_STREAM_CONTENT_TYPE,
  createTextJoiner,
  encodeChatEvent,
  type ChatStreamEvent,
} from "@/lib/ai/chat/stream-protocol";
import { getSession } from "@/lib/auth";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { retryIn } from "@/lib/api/retry-in";
import { getSettings } from "@/lib/config/runtime-config";
import pool from "@/lib/database/db";
import { getDailyLimit } from "@/lib/rate-limiting/daily-limits";
import { recordAiTokens } from "@/lib/billing/ai-usage";
import {
  firstReplyModel,
  isMessageIndex,
  isSessionId,
  recordChatEvent,
} from "@/lib/ai/chat/conversation";
import { estimateTokens } from "@/lib/scanner/github-repo-scan";

export const runtime = "nodejs";
// Reasoning plus up to MAX_STEPS tool round trips does not fit in 60s on a
// slow provider, and a cut-off reply is worse than a slow one.
export const maxDuration = 120;

const MAX_CONVERSATION_MESSAGES = 60;
/** Inside maxDuration, so a stuck provider or query ends with a clean error
 *  rather than the platform killing the function mid-reply. Every attempt of
 *  one reply shares the total. */
const TOTAL_MS = 100_000;
const STEP_MS = 45_000;
const TOOL_MS = 8_000;

/**
 * Endpoints that refused a tool-carrying request recently, by base URL and
 * model. Ollama with a model that has no tool template, an older LM Studio
 * build, a gateway that strips the field: they answer the first request with
 * a 400, and paying that failed round trip on every message would double the
 * latency of every reply on exactly the deployments least able to afford it.
 * Remembered per process, and only for a while, so a model swapped for one
 * that does support tools is picked up without a restart.
 */
const TOOLS_REFUSED_FOR_MS = 30 * 60 * 1000;
const toolsRefusedAt = new Map<string, number>();

/**
 * A failure that only suggests tools are the problem: a refusal after a tool
 * step (a provider that wants thought signatures or reasoning replayed), or a
 * model that prints its tool call as text. One reader can cause either on
 * purpose, so it switches tools off only when a second, different reader hits
 * it within the window.
 */
const STRIKE_WINDOW_MS = 10 * 60 * 1000;
const toolStrikes = new Map<string, { at: number; userId: number }>();

function strike(key: string, userId: number): boolean {
  const prev = toolStrikes.get(key);
  const now = Date.now();
  if (prev && now - prev.at <= STRIKE_WINDOW_MS && prev.userId !== userId) {
    toolStrikes.delete(key);
    toolsRefusedAt.set(key, now);
    return true;
  }
  toolStrikes.set(key, { at: now, userId });
  return false;
}

/** How far into a reply a printed tool call is looked for. */
const SNIFF_CHARS = 300;

/** How a model without native tool calling writes a call anyway. */
function printsToolCall(text: string, names: readonly string[]): boolean {
  if (/<tool_call>|<function_call>|\[TOOL_CALLS\]|<\|python_tag\|>/.test(text))
    return true;
  const m = /\{\s*"name"\s*:\s*"([\w-]+)"/.exec(text);
  return !!m && names.includes(m[1]);
}

function toolsRecentlyRefused(key: string): boolean {
  const at = toolsRefusedAt.get(key);
  if (at === undefined) return false;
  if (Date.now() - at > TOOLS_REFUSED_FOR_MS) {
    toolsRefusedAt.delete(key);
    return false;
  }
  return true;
}

/** The provider's own error, out of the SDK's retry wrapper. */
function unwrap(err: unknown): unknown {
  return RetryError.isInstance(err) ? err.lastError : err;
}

/** The request itself was refused (shape, a field, a tool), as opposed to
 *  the provider being down or the key being wrong. Only these are worth
 *  retrying without tools and reasoning fields. */
function isRequestRejection(raw: unknown): boolean {
  const err = unwrap(raw);
  if (!APICallError.isInstance(err)) return false;
  const status = err.statusCode ?? 0;
  if ([400, 404, 422, 501].includes(status)) return true;
  return namesTools(err);
}

/**
 * Tell the audit log the provider failed the instance's chat key. Only a
 * failure the provider itself answered (or a connection that never formed) is
 * one: a thrown bug or a timeout is not, and neither is a request the provider
 * refused for its own shape, which the writer's classifier leaves out.
 */
function reportProviderFailure(raw: unknown, baseUrl: string): void {
  const err = unwrap(raw);
  if (!APICallError.isInstance(err)) return;
  void recordProviderFailure({
    feature: "chat",
    baseUrl,
    status: err.statusCode ?? null,
  });
}

/**
 * The refusal is about tools specifically. Only this is remembered for the
 * whole process: a bare 400 can be caused by one reader's message (a context
 * length, a content filter), and remembering that would let one person's
 * request switch tools off for every other reader for half an hour.
 */
function isToolRefusal(raw: unknown): boolean {
  const err = unwrap(raw);
  return APICallError.isInstance(err) && namesTools(err);
}

function namesTools(err: APICallError): boolean {
  return /\b(tools?|functions?|function_call(?:ing)?|tool_choice)\b/i.test(
    `${err.message} ${err.responseBody ?? ""}`,
  );
}

function userFacingError(raw: unknown): string {
  const err = unwrap(raw);
  if (APICallError.isInstance(err)) {
    const status = err.statusCode ?? 0;
    if (status === 429)
      return "The AI provider is limiting requests right now. Try again in a minute.";
    if (status === 401 || status === 403)
      return "The AI provider refused this deployment's credentials. An administrator needs to check the AI settings.";
  }
  if (err instanceof Error && /timeout|timed out|aborted/i.test(err.message))
    return "The AI provider took too long to answer. Try again.";
  return "The AI provider is temporarily unavailable. Please try again.";
}

/**
 * What a provider error says, fit for the error log: the status, the
 * provider's own error type or code, and a short, redacted message. Never the
 * raw body. Providers echo parts of the request back in validation errors,
 * which here means a reader's own words, and the log is read by staff.
 */
function errorDetail(raw: unknown): string {
  const err = unwrap(raw);
  if (APICallError.isInstance(err)) {
    let kind = "";
    let message = err.message;
    try {
      const body = JSON.parse(String(err.responseBody ?? "")) as {
        error?: { type?: string; code?: string | number; message?: string };
      };
      kind = [body.error?.type, body.error?.code].filter(Boolean).join("/");
      if (body.error?.message) message = body.error.message;
    } catch {
      // Not JSON: the SDK's own message is all there is.
    }
    return `HTTP ${err.statusCode ?? "?"}${kind ? ` ${kind}` : ""}: ${redact(message)}`;
  }
  return redact(err instanceof Error ? err.message : String(err));
}

function redact(text: string): string {
  return text
    .replace(/(["'`])[^"'`]{24,}\1/g, "$1[quoted]$1")
    .replace(/[A-Za-z0-9_\-+/=]{32,}/g, "[redacted]")
    .slice(0, 200);
}

// Reasoning written inline by older replies, still in a browser's saved
// conversation. It is never sent back: it was never meant to be read, and
// replaying it spent the turn budget on text nobody asked for.
const THINK_BLOCK_RE = /<think>[\s\S]*?(?:<\/think>|$)/g;

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * The client's history, reduced to what the model may see: user and
 * assistant strings, no reasoning, and nothing that claims to be a context
 * block. Those used to be pasted in by the widget and are now built only
 * here, so a client-sent one is either a stale saved conversation or someone
 * trying to buy the old, larger context budget by typing the tag.
 */
function sanitizeHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: ChatTurn[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") continue;
    const { role, content } = m as { role?: unknown; content?: unknown };
    if (
      (role !== "user" && role !== "assistant") ||
      typeof content !== "string"
    )
      continue;
    const text =
      role === "assistant"
        ? content.replace(THINK_BLOCK_RE, "").trim()
        : content;
    if (!text.trim() || text.trimStart().startsWith("<context")) continue;
    turns.push({ role, content: text });
  }
  // A conversation opens with the reader, whatever the saved copy starts with.
  while (turns.length && turns[0].role === "assistant") turns.shift();
  return turns;
}

/**
 * Newest first, skipping (not stopping at) a turn that does not fit, and
 * always keeping the newest. Bounds what one request forwards to a provider
 * this route pays for: only the last message is length-checked, so without it
 * a caller could send a huge backlog on every request.
 */
function fitToBudget(turns: ChatTurn[], maxChars: number): ChatTurn[] {
  const recent = turns.slice(-MAX_CONVERSATION_MESSAGES);
  const kept: ChatTurn[] = [];
  let budget = maxChars;
  for (let i = recent.length - 1; i >= 0; i--) {
    budget -= recent[i].content.length;
    if (budget < 0 && kept.length > 0) continue;
    kept.unshift(recent[i]);
  }
  while (kept.length && kept[0].role === "assistant") kept.shift();
  return kept;
}

type Part = TextStreamPart<ToolSet>;

/**
 * Pull parts until the reply has visibly started (text or a tool call), it
 * has finished, or it has failed. The response status is decided here: a
 * provider that refuses the request outright gets a real error status, as it
 * always did, instead of a 200 whose body happens to say it failed.
 */
async function prime(stream: AsyncIterable<Part>): Promise<{
  it: AsyncIterator<Part>;
  buffered: Part[];
  error: unknown;
}> {
  const it = stream[Symbol.asyncIterator]();
  const buffered: Part[] = [];
  try {
    while (true) {
      const { value, done } = await it.next();
      if (done) return { it, buffered, error: null };
      if (value.type === "error") return { it, buffered, error: value.error };
      buffered.push(value);
      if (
        value.type === "text-delta" ||
        value.type === "tool-call" ||
        value.type === "finish"
      )
        return { it, buffered, error: null };
    }
  } catch (err) {
    return { it, buffered, error: err };
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return Response.json(
      { error: "Sign in to use the AI assistant." },
      { status: 401 },
    );
  }

  const rl = await checkRateLimit({
    key: `ai-chat:${session.userId}`,
    ...RATE_LIMITS.aiChat,
  });
  if (!rl.allowed) {
    return Response.json(
      {
        error: `Too many AI requests. Try again in ${retryIn(rl.retryAfterSeconds)}.`,
      },
      { status: 429 },
    );
  }

  // The ban, the reader's own off switch, and the small account facts the
  // system prompt carries, in one round trip.
  const userRow = await pool.query<{
    ai_chat_banned: boolean;
    ai_disabled: boolean | null;
    plan: string | null;
    created_at: string;
    locale: string | null;
  }>(
    `SELECT u.ai_chat_banned, c.ai_disabled, u.plan, u.created_at, u.locale
       FROM users u
       LEFT JOIN user_ai_configs c ON c.user_id = u.id
      WHERE u.id = $1`,
    [session.userId],
  );
  const userRecord = userRow.rows[0];
  if (userRecord?.ai_chat_banned) {
    return Response.json(
      {
        error: "Your account has been restricted from using the AI assistant.",
      },
      { status: 403 },
    );
  }
  // The widget hides itself for this, but the preference is the reader's, and
  // a hidden button is not the same as the feature being off.
  if (userRecord?.ai_disabled) {
    return Response.json(
      {
        error:
          "You turned the AI assistant off. Turn it back on under Profile, AI settings.",
      },
      { status: 403 },
    );
  }

  const baseUrl = resolveAiBaseUrl();
  const apiKey = process.env.AI_API_KEY ?? "";
  const configuredModel = await resolveInstanceModel(baseUrl);
  const {
    AI_CHAT_MAX_TOKENS: maxTokens,
    AI_CHAT_MAX_INPUT_LENGTH: maxInputLength,
  } = await getSettings([
    "AI_CHAT_MAX_TOKENS",
    "AI_CHAT_MAX_INPUT_LENGTH",
  ] as const);
  const { AI_CHAT_TOOLS: toolsSetting } = await getSettings([
    "AI_CHAT_TOOLS",
  ] as const);

  if (!baseUrl) {
    return Response.json(
      {
        error:
          "AI is not configured. Set AI_BASE_URL (e.g. http://localhost:11434/v1 for Ollama) and AI_MODEL in your .env file.",
      },
      { status: 503 },
    );
  }

  let body: { messages?: unknown; sessionId?: unknown; messageIndex?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
  if (rawMessages.length === 0) {
    return Response.json(
      { error: "messages array is required." },
      { status: 400 },
    );
  }

  // The client caps the textarea at the same length; this is the enforcement.
  // Only the newest message is checked: everything before it was the newest
  // message of its own request once.
  const last = rawMessages[rawMessages.length - 1] as { content?: unknown };
  if (
    typeof last?.content === "string" &&
    last.content.length > maxInputLength
  ) {
    return Response.json(
      {
        error: `Message exceeds maximum length of ${maxInputLength} characters.`,
      },
      { status: 400 },
    );
  }

  const turns = fitToBudget(
    sanitizeHistory(rawMessages),
    Math.max(maxInputLength, 20_000) * 6,
  );
  const question = turns[turns.length - 1];
  if (!question || question.role !== "user") {
    return Response.json(
      { error: "The last message must be from the user." },
      { status: 400 },
    );
  }

  // Staff impersonating a reader must not learn, or send to the provider, the
  // reader's plan, quota or join date, so none of the three is looked up.
  const staff = Boolean(session.impersonatedBy);
  const resolvedDailyLimit = staff ? null : await getDailyLimit(session.userId);
  const promptFacts = {
    name: session.name ? sanitizeUserName(session.name) : "User",
    plan: staff ? null : (userRecord?.plan ?? null),
    role: session.role,
    dailyScanLimit:
      resolvedDailyLimit === null
        ? null
        : Number.isFinite(resolvedDailyLimit)
          ? resolvedDailyLimit
          : ("unlimited" as const),
    memberSince:
      !staff && userRecord?.created_at
        ? new Date(userRecord.created_at).toLocaleDateString("en-US", {
            year: "numeric",
            month: "long",
          })
        : null,
    // The language this account reads the site in, rather than whatever the
    // question happened to be typed in.
    language: isLocale(userRecord?.locale)
      ? LOCALE_ENGLISH_NAMES[userRecord.locale]
      : null,
  };

  // Picked once per conversation: the recorded first reply wins, and until
  // there is one it follows the site language and the first question, taken
  // from the history before fitToBudget can drop it.
  const siteLocale = isLocale(userRecord?.locale)
    ? userRecord.locale
    : resolveLocale({
        cookie: req.headers
          .get("cookie")
          ?.match(new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE}=([^;]*)`))?.[1],
        acceptLanguage: req.headers.get("accept-language"),
      });
  const modelId = conversationModel({
    configured: configuredModel,
    earlier:
      configuredModel in TRANSLATES_WITH && isSessionId(body.sessionId)
        ? await firstReplyModel(body.sessionId, session.userId).catch(
            () => null,
          )
        : null,
    locale: siteLocale,
    firstMessage: sanitizeHistory(rawMessages)[0]?.content ?? "",
  });

  const providerName = resolveProviderName(baseUrl);
  const isAnthropic = isAnthropicProvider(baseUrl);
  const host = (() => {
    try {
      return new URL(baseUrl).host;
    } catch {
      return "invalid-url";
    }
  })();
  const capabilityKey = `${baseUrl}|${modelId}`;
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort(), { once: true });
  const deadline = Date.now() + TOTAL_MS;

  // While staff impersonate a reader, the reader's own scans and account stay
  // out of the chat: reading them would send that data to the provider as a
  // side effect of a support session.
  const runtime = createToolRuntime(MAX_STEPS);
  const allTools: ToolSet = buildChatTools(session.userId, {
    impersonatedBy: session.impersonatedBy,
  });
  const chatTools = runtime.wrap(
    session.impersonatedBy
      ? Object.fromEntries(
          Object.entries(allTools).filter(
            ([name]) =>
              !(ACCOUNT_TOOL_NAMES as readonly string[]).includes(name),
          ),
        )
      : allTools,
  );
  const chatToolNames = Object.keys(chatTools);

  /**
   * One attempt at the reply. With tools the model looks things up itself;
   * without them (an endpoint that refused tools) the old keyword retrieval
   * pastes the best matching excerpts in before the question instead.
   * `lastStep` repeats the tool run's final, tool-free request on its own.
   */
  function attempt(
    useTools: boolean,
    reasoning: boolean,
    lastStep?: ModelMessage[],
  ) {
    const system = buildSystemPrompt(promptFacts, {
      tools: useTools || !!lastStep,
    });
    const messages: ModelMessage[] =
      lastStep ?? turns.map((t) => ({ role: t.role, content: t.content }));
    if (!useTools && !lastStep) {
      // The last two questions, not one: "how do I fix that?" names nothing,
      // and the turn before it is what "that" was.
      const query = turns
        .filter((t) => t.role === "user")
        .slice(-2)
        .map((t) => t.content)
        .join("\n");
      const retrieved = query
        ? buildRetrievedContextBlock(query, { minMatchedTerms: 2 })
        : null;
      if (retrieved)
        messages.splice(Math.max(0, messages.length - 1), 0, {
          role: "user",
          content: retrieved,
        });
    }
    const inputChars =
      system.length +
      messages.reduce((n, m) => n + String(m.content).length, 0);
    const { model, providerOptions, level } = resolveChatModel({
      baseUrl: baseUrl!,
      apiKey,
      model: modelId,
      maxTokens,
      reasoning,
    });
    // Its own signal, so a reply abandoned for a retry stops spending tokens.
    const own = new AbortController();
    const result = streamText({
      model,
      // The system prompt is the same on every turn, so on Anthropic it is a
      // cache hit after the first message of a conversation.
      system: isAnthropic
        ? {
            role: "system",
            content: system,
            providerOptions: {
              anthropic: { cacheControl: { type: "ephemeral" } },
            },
          }
        : system,
      messages,
      ...(useTools
        ? {
            tools: chatTools,
            stopWhen: stepCountIs(MAX_STEPS),
            prepareStep: runtime.prepareStep,
            toolCallConcurrency: TOOL_CALL_CONCURRENCY,
          }
        : // No tools are sent; "none" makes the SDK fail a call made anyway
          // instead of ending the reply silently on it.
          lastStep
          ? { toolChoice: "none" as const }
          : {}),
      maxOutputTokens: maxTokens,
      providerOptions: providerOptions as never,
      abortSignal: AbortSignal.any([abort.signal, own.signal]),
      timeout: {
        totalMs: Math.max(1_000, deadline - Date.now()),
        stepMs: STEP_MS,
        toolMs: TOOL_MS,
      },
      maxRetries: 1,
      // The SDK prints every error with its stack by default. This route logs
      // one line per failure itself, with the user and endpoint attached.
      onError: () => {},
    });
    return { result, inputChars, level, stop: () => own.abort() };
  }

  // "off" for a model the operator knows cannot use tools; "on" to keep
  // offering them even after a refusal (the refusal is still survived for that
  // one message); "auto" learns from refusals.
  let useTools =
    toolsSetting === "off"
      ? false
      : toolsSetting === "on" || !toolsRecentlyRefused(capabilityKey);
  // Reasoning stays on with tools off (an operator's "off" is about tools);
  // only a retry after a refusal drops it, since the refusal may have been
  // about one of those fields rather than the tools.
  let current = attempt(useTools, true);
  let primed = await prime(current.result.fullStream);

  if (primed.error && useTools && isRequestRejection(primed.error)) {
    console.error(
      toolsSetting === "on"
        ? `[AI chat] ${host} (${modelId}) refused a request with tools; answered this message without them. AI_CHAT_TOOLS is "on", so the next one will offer them again: ${errorDetail(primed.error)}`
        : isToolRefusal(primed.error)
          ? `[AI chat] ${host} (${modelId}) refused tools; answering without them for ${TOOLS_REFUSED_FOR_MS / 60_000} minutes: ${errorDetail(primed.error)}`
          : `[AI chat] ${host} (${modelId}) refused a request; retried this message without tools or reasoning fields: ${errorDetail(primed.error)}`,
    );
    if (toolsSetting !== "on" && isToolRefusal(primed.error))
      toolsRefusedAt.set(capabilityKey, Date.now());
    useTools = false;
    current = attempt(false, false);
    primed = await prime(current.result.fullStream);
  }

  if (primed.error) {
    if (abort.signal.aborted) return new Response(null, { status: 499 });
    console.error(
      `[AI chat] request failed for user ${session.userId} via ${host} (${modelId}): ${errorDetail(primed.error)}`,
    );
    reportProviderFailure(primed.error, baseUrl);
    return Response.json(
      { error: userFacingError(primed.error) },
      { status: 502 },
    );
  }

  const encoder = new TextEncoder();
  const userId = session.userId;
  const toolsHeader = useTools ? "on" : "off";

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let { it, buffered } = primed;
      let { inputChars } = current;
      let abandonedChars = 0;
      let withTools = useTools;
      const send = (event: ChatStreamEvent) => {
        try {
          controller.enqueue(encoder.encode(encodeChatEvent(event)));
        } catch {
          // The reader went away; keep draining so usage is still recorded.
        }
      };
      let chars = 0;
      // The start of a reply that may call tools is held back until it is
      // clearly an answer and not a tool call the model printed as text.
      let held = "";
      const joiner = createTextJoiner();
      let sniffing = withTools;
      let printed = false;
      let usageTokens: number | null = null;
      let usage: { inputTokens?: number; outputTokens?: number } = {};
      let finishReason: string | undefined;
      let failure: unknown = null;
      const tools: string[] = [];
      let steps = 0;

      const release = () => {
        sniffing = false;
        if (!held) return;
        chars += held.length;
        send({ type: "text", text: held });
        held = "";
      };

      const handle = (part: Part) => {
        switch (part.type) {
          case "start-step":
            steps++;
            joiner.step();
            break;
          case "text-start":
            joiner.block(part.id);
            break;
          case "text-delta": {
            if (!part.text) break;
            const text = joiner.text(part.text);
            if (sniffing) {
              held += text;
              if (printsToolCall(held, chatToolNames)) printed = true;
              else if (held.length >= SNIFF_CHARS) release();
              break;
            }
            chars += text.length;
            send({ type: "text", text });
            break;
          }
          case "tool-call":
            release();
            tools.push(part.toolName);
            send({ type: "tool", name: part.toolName });
            if (part.invalid) runtime.recordUnrun(part, "invalid_input");
            break;
          case "tool-error":
            runtime.recordUnrun(part, "error");
            break;
          case "finish": {
            finishReason = part.finishReason;
            const u = part.totalUsage;
            const total =
              u?.totalTokens ??
              (u?.inputTokens != null || u?.outputTokens != null
                ? (u.inputTokens ?? 0) + (u.outputTokens ?? 0)
                : undefined);
            if (typeof total === "number" && total > 0) usageTokens = total;
            usage = {
              inputTokens: u?.inputTokens ?? undefined,
              outputTokens: u?.outputTokens ?? undefined,
            };
            logAiCall(
              "AI-CHAT",
              modelId,
              current.level,
              {
                input: u?.inputTokens ?? null,
                cached: u?.inputTokenDetails?.cacheReadTokens ?? null,
                output: u?.outputTokens ?? null,
                thinking: u?.outputTokenDetails?.reasoningTokens ?? null,
              },
              steps,
            );
            break;
          }
          case "error":
            failure = part.error;
            break;
          default:
            // Reasoning parts end here: they are never forwarded.
            break;
        }
      };

      const drain = async () => {
        try {
          for (const part of buffered) {
            handle(part);
            if (printed) return;
          }
          while (!failure && !printed) {
            const { value, done } = await it.next();
            if (done) return;
            handle(value);
          }
        } catch (err) {
          failure = err;
        }
      };
      await drain();

      // Tools were offered, nothing has reached the reader yet, and the reply
      // failed in a way that points at tools: the provider refused a step
      // after a tool result, or the model printed its call instead of making
      // it. Answer this message without tools, as the first-step retry does.
      const retry =
        withTools && chars === 0 && !abort.signal.aborted
          ? printed
            ? "printed a tool call as text"
            : failure && isRequestRejection(failure)
              ? "refused a request after a tool step"
              : null
          : null;
      if (retry) {
        const remembered =
          toolsSetting !== "on" && strike(capabilityKey, userId);
        console.error(
          `[AI chat] ${host} (${modelId}) ${retry}; answered this message without tools${remembered ? `, and will for ${TOOLS_REFUSED_FOR_MS / 60_000} minutes (a second reader hit it)` : ""}${failure ? `: ${errorDetail(failure)}` : ""}`,
        );
        current.stop();
        // A refusal may be about a reasoning field the adapter replays; a
        // printed call says nothing about reasoning, so that keeps it.
        // The abandoned attempt never reaches its finish part, so its tokens
        // are estimated here or the operator's chat counter would miss them.
        abandonedChars += inputChars + held.length;
        current = attempt(false, printed);
        steps = 0;
        inputChars = current.inputChars;
        withTools = false;
        sniffing = false;
        printed = false;
        held = "";
        joiner.reset();
        failure = null;
        finishReason = undefined;
        const next = await prime(current.result.fullStream);
        if (next.error) failure = next.error;
        else {
          ({ it, buffered } = next);
          await drain();
        }
      }

      // The last step went out with no tools and the provider called one
      // anyway, which the SDK treats as a failed reply. Send that same
      // tool-free request once more on its own, so the answer is still built
      // from what the lookups returned. One call, no tools, counted below.
      const lastStep = runtime.lastStepMessages;
      if (
        lastStep &&
        ToolChoiceViolationError.isInstance(failure) &&
        !abort.signal.aborted
      ) {
        console.error(
          `[AI chat] ${host} (${modelId}) called a tool on the last step, which had none; asked once more for an answer in words`,
        );
        current.stop();
        // The failed run never reaches its finish part, so it is estimated as
        // its first request plus its last one, the size of the retry's.
        const recovery = attempt(false, true, lastStep);
        abandonedChars += inputChars + recovery.inputChars;
        current = recovery;
        steps = 0;
        inputChars = current.inputChars;
        withTools = false;
        failure = null;
        finishReason = undefined;
        const next = await prime(current.result.fullStream);
        if (next.error) failure = next.error;
        else {
          ({ it, buffered } = next);
          await drain();
        }
      }
      release();

      const clientGone = abort.signal.aborted;
      let eventError: string | null = null;
      if (failure && !clientGone) {
        eventError = errorDetail(failure);
        console.error(
          `[AI chat] stream ended abnormally for user ${userId} via ${host} (${modelId}) after ${chars} chars, tools [${tools.join(", ")}]: ${errorDetail(failure)}`,
        );
        reportProviderFailure(failure, baseUrl);
        send({
          type: "error",
          message:
            chars > 0
              ? "The reply stopped early because of an error, so it may be incomplete. Ask again to retry."
              : userFacingError(failure),
        });
      } else if (chars === 0 && !clientGone) {
        // A finished reply with no words: reasoning that never closed, a
        // length cut inside it, or a model that only ever called tools.
        eventError = "empty reply";
        console.error(
          `[AI chat] empty reply for user ${userId} via ${host} (${modelId}), finish=${finishReason ?? "none"}, tools [${tools.join(", ")}]`,
        );
        send({
          type: "error",
          message:
            finishReason === "length"
              ? "The answer ran out of room before it started. Ask a narrower question."
              : "No answer came back. Try asking again.",
        });
      } else if (finishReason === "length" && !clientGone) {
        send({
          type: "error",
          message:
            "The reply hit its length limit. Ask for the rest if you need it.",
          reason: "length",
        });
      }
      send({ type: "done" });

      // Always recorded: chat runs on the operator's key whatever the reader
      // has configured for the metered features, and the counter exists so
      // the operator can see what chat costs. Never charges credits.
      const tokens =
        (usageTokens ?? estimateTokens(inputChars + chars)) +
        (abandonedChars ? estimateTokens(abandonedChars) : 0);
      try {
        // Its own kind: chat is free, so it must not count against the
        // verification allowance the quota check reads.
        await recordAiTokens(userId, tokens, undefined, false, "chat");
      } catch (err) {
        console.error(
          "[AI chat] Failed to record token usage (non-fatal):",
          err instanceof Error ? err.message : err,
        );
      }
      // The widget names the conversation and where this reply sits in it, so
      // Admin > AI Chats can show, next to each reply, which model wrote it,
      // what it looked up and how it ended. A request without them (an API
      // caller) is simply not recorded.
      if (isSessionId(body.sessionId) && isMessageIndex(body.messageIndex)) {
        await recordChatEvent({
          sessionId: body.sessionId,
          userId,
          messageIndex: body.messageIndex,
          model: modelId,
          provider: providerName,
          usage: {
            ...usage,
            totalTokens: tokens,
            estimated: usageTokens === null || abandonedChars > 0,
            ...(runtime.audit.length ? { toolAudit: runtime.audit } : {}),
          },
          finishReason: clientGone ? "cancelled" : (finishReason ?? null),
          toolCalls: tools,
          error: eventError,
        });
      }
      try {
        controller.close();
      } catch {
        // Already closed by a cancel.
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": CHAT_STREAM_CONTENT_TYPE,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      // nginx buffers proxied responses by default, which would hold the whole
      // reply at the proxy and deliver it in one lump. Harmless elsewhere.
      "X-Accel-Buffering": "no",
      "X-AI-Model": modelId,
      "X-AI-Provider-Name": providerName,
      "X-AI-Tools": toolsHeader,
    },
  });
}
