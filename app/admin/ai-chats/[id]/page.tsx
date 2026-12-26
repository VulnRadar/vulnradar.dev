"use client";

import { use, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import {
  AlertTriangle,
  MessageCircle,
  RefreshCw,
  ShieldOff,
  ThumbsDown,
  ThumbsUp,
  User,
  UserX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppPageShell } from "@/components/shared/app-page-shell";
import {
  EmptyState,
  StatusPill,
  UserAvatar,
  type AdminStatusTone,
} from "@/components/admin/shared";
import { MessageContent } from "@/components/ai-chat/message-content";
import {
  ConversationHeader,
  ConversationSkeleton,
} from "@/components/admin/ai-chats/conversation-skeleton";
import { cn } from "@/lib/ui/utils";
import { API } from "@/lib/config/client-constants";
import type { ToolAuditEntry, ToolOutcome } from "@/lib/ai/chat/tool-runtime";

interface PageProps {
  params: Promise<{ id: string }>;
}

type ConversationMessage = { role: "user" | "assistant"; content: string };

type ReplyFeedback = {
  messageIndex: number;
  rating: number;
  comment: string | null;
};

type ReplyEvent = {
  messageIndex: number;
  model: string | null;
  provider: string | null;
  usage: {
    totalTokens?: number;
    estimated?: boolean;
    toolAudit?: ToolAuditEntry[];
  } | null;
  finishReason: string | null;
  toolCalls: string[];
  error: string | null;
};

type ConversationDetail = {
  id: number;
  sessionId: string;
  userId: number | null;
  userName: string | null;
  userEmail: string | null;
  userAvatarUrl: string | null;
  messages: ConversationMessage[];
  createdAt: string;
  lastMessageAt: string;
  feedback?: ReplyFeedback[];
  events?: ReplyEvent[];
};

/** Each outcome in words as well as colour, so the chip reads without it. */
const OUTCOME: Record<ToolOutcome, AdminStatusTone> = {
  ok: "ok",
  not_found: "neutral",
  denied_budget: "warn",
  invalid_input: "warn",
  error: "crit",
};

/**
 * What the transcript cannot say on its own: which model wrote a reply, what
 * it looked up first, how it ended, and whether the reader found it useful.
 * Only replies the current widget sent carry an event; older ones show none.
 */
function ReplyMeta({
  event,
  feedback,
}: {
  event?: ReplyEvent;
  feedback?: ReplyFeedback;
}) {
  const t = useTranslations("adminActivity.chats");
  const fmt = useFormatters();
  if (!event && !feedback) return null;
  const tokens = event?.usage?.totalTokens;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
      {feedback && (
        <StatusPill
          tone={feedback.rating > 0 ? "ok" : "warn"}
          icon={feedback.rating > 0 ? ThumbsUp : ThumbsDown}
        >
          {feedback.rating > 0 ? t("helpful") : t("notHelpful")}
        </StatusPill>
      )}
      {event?.error && (
        <StatusPill tone="crit" icon={AlertTriangle}>
          {event.error}
        </StatusPill>
      )}
      {event?.model && <span className="font-mono">{event.model}</span>}
      {event?.usage?.toolAudit?.length ? (
        <>
          <span>{t("lookedUp")}</span>
          {event.usage.toolAudit.map((call, i) => {
            const outcome = OUTCOME[call.outcome] ? call.outcome : "error";
            return (
              <StatusPill key={i} tone={OUTCOME[outcome]}>
                <span className="font-mono">{call.name}</span>
                {outcome !== "ok" && `: ${t(`outcome.${outcome}`)}`}
              </StatusPill>
            );
          })}
        </>
      ) : (
        // Replies recorded before the audit existed carry names only.
        event &&
        event.toolCalls.length > 0 && (
          <span>
            {t("lookedUpTools", { tools: event.toolCalls.join(", ") })}
          </span>
        )
      )}
      {typeof tokens === "number" && (
        <span className="tabular-nums">
          {t(event?.usage?.estimated ? "tokensEstimated" : "tokens", {
            count: fmt.number(tokens) ?? "",
          })}
        </span>
      )}
      {event?.finishReason && event.finishReason !== "stop" && !event.error && (
        <span>{t("ended", { reason: event.finishReason })}</span>
      )}
      {feedback?.comment && (
        <span className="basis-full text-foreground">
          &ldquo;{feedback.comment}&rdquo;
        </span>
      )}
    </div>
  );
}

function MessageBubble({ message }: { message: ConversationMessage }) {
  const isUser = message.role === "user";
  return (
    <div className={cn("flex", isUser ? "justify-end" : "justify-start")}>
      {/* Same bubble as the support inbox thread: rounded-lg with one
          squared corner for the tail, and a tinted fill rather than a solid
          bg-primary. A whole conversation of solid brand-blue blocks is hard
          to read and makes the transcript compete with the page around it,
          which is the opposite of what an operator reading someone else's
          chat needs. rounded-2xl was also a rung off the ladder. */}
      <div
        className={cn(
          "max-w-[85%] sm:max-w-[70%] rounded-lg border px-4 py-3 text-sm leading-relaxed wrap-break-word",
          isUser
            ? "rounded-tr-sm border-primary/25 bg-primary/10 text-foreground"
            : "rounded-tl-sm border-border/60 bg-muted/40 text-foreground",
        )}
      >
        <MessageContent content={message.content} role={message.role} />
      </div>
    </div>
  );
}

export default function AdminConversationPage({ params }: PageProps) {
  const { id } = use(params);
  const t = useTranslations("adminActivity");
  const fmt = useFormatters();
  const stamp = (iso: string) => fmt.dateTime(iso) ?? t("unknownDate");
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [notFound, setNotFound] = useState(false);
  // A request that failed for any reason other than a 403 or a 404. It used to
  // fall into "Conversation not found", which told the operator the chat had
  // been cleaned up when the server had simply errored.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setForbidden(false);
      setNotFound(false);
      setFailed(false);
      setDetail(null);
      try {
        const res = await fetch(`${API.AI_CONVERSATIONS}?id=${id}`);
        if (cancelled) return;
        if (res.status === 403) {
          setForbidden(true);
          return;
        }
        if (res.status === 404) {
          setNotFound(true);
          return;
        }
        if (!res.ok) {
          setFailed(true);
          return;
        }
        const data = (await res.json()) as ConversationDetail;
        if (cancelled) return;
        setDetail(data);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  return (
    // The shared shell, not a fourth hand-written copy of min-h-screen +
    // Header + a measured main + Footer. The copy that stood here is what let
    // this route's fallback and this page disagree about their own chrome.
    <AppPageShell maxWidth="max-w-4xl" padding="py-8">
      <ConversationHeader />

      {loading && <ConversationSkeleton />}

      {!loading && forbidden && (
        <EmptyState
          icon={ShieldOff}
          tone="error"
          title={t("chats.deniedTitle")}
          description={t("chats.deniedHelp")}
          className="py-24"
        />
      )}

      {!loading && notFound && (
        <EmptyState
          icon={MessageCircle}
          title={t("chats.missingTitle")}
          description={t("chats.missingHelp")}
          className="py-24"
        />
      )}

      {!loading && failed && (
        <EmptyState
          icon={AlertTriangle}
          tone="error"
          title={t("chats.failedTitle")}
          description={t("chats.failedHelp")}
          className="py-24"
          action={
            <Button
              variant="outline"
              size="sm"
              className="h-9 gap-2"
              onClick={() => setAttempt((n) => n + 1)}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {t("chats.tryAgain")}
            </Button>
          }
        />
      )}

      {!loading && detail && (
        <div className="space-y-6">
          <div
            data-skeleton-section="user"
            className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-xl border border-border/50 bg-card/50"
          >
            <div className="flex items-center gap-3 flex-1 min-w-0">
              {detail.userId ? (
                <UserAvatar
                  name={detail.userName}
                  email={detail.userEmail || `user-${detail.userId}`}
                  avatarUrl={detail.userAvatarUrl}
                />
              ) : (
                <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <UserX
                    className="h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                </div>
              )}
              <div className="min-w-0">
                <p
                  title={detail.userName || detail.userEmail || undefined}
                  className="text-sm font-medium truncate flex items-center gap-1.5"
                >
                  {detail.userName || detail.userEmail || (
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      <User className="h-3 w-3" aria-hidden="true" />
                      {t("chats.guest")}
                    </span>
                  )}
                </p>
                {detail.userEmail && (
                  <p
                    title={detail.userEmail}
                    className="text-xs text-muted-foreground truncate font-mono"
                  >
                    {detail.userEmail}
                  </p>
                )}
              </div>
            </div>
            {/* formatTimestamp, not toLocaleString(undefined): every other
                  admin surface pins en-US, so this page was the only one that
                  rendered a different date grammar depending on the reader's
                  browser locale. */}
            {/* sm:shrink-0, not shrink-0. Below sm this column is a stacked
                  row and the session id is one opaque token, so a shrink-0
                  column pushed the card wider than the page. */}
            <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground sm:text-right sm:shrink-0">
              <span>
                {t.rich("chats.started", {
                  date: stamp(detail.createdAt),
                  v: (chunks) => (
                    <span className="text-foreground tabular-nums">
                      {chunks}
                    </span>
                  ),
                })}
              </span>
              <span>
                {t.rich("chats.lastMessage", {
                  date: stamp(detail.lastMessageAt),
                  v: (chunks) => (
                    <span className="text-foreground tabular-nums">
                      {chunks}
                    </span>
                  ),
                })}
              </span>
              <span className="font-mono text-xs wrap-anywhere">
                {t("chats.session", { id: detail.sessionId })}
              </span>
            </div>
          </div>

          <div data-skeleton-section="messages" className="flex flex-col gap-3">
            {detail.messages.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-12">
                {t("chats.noMessages")}
              </p>
            ) : (
              detail.messages.map((message, i) => (
                <div key={i}>
                  <MessageBubble message={message} />
                  {message.role === "assistant" && (
                    <ReplyMeta
                      event={detail.events
                        ?.filter((e) => e.messageIndex === i)
                        .at(-1)}
                      feedback={detail.feedback?.find(
                        (f) => f.messageIndex === i,
                      )}
                    />
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </AppPageShell>
  );
}
