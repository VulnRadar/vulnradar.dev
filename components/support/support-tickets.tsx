"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  AlertCircle,
  ArrowLeft,
  ChevronRight,
  LifeBuoy,
  Plus,
  RefreshCw,
  Send,
  Users,
} from "lucide-react";
import { TranslatableMessage } from "@/components/support/translatable-message";
import { useFocusIntent } from "@/components/support/use-focus-intent";
import { useAuth } from "@/components/providers/auth-provider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { useConfirm } from "@/components/shared/use-confirm";
import { openAiChat } from "@/components/ai-chat/open-chat";
import { NewTicketDialog } from "@/components/support/new-ticket-dialog";
import { ShareTicketDialog } from "@/components/support/share-ticket-dialog";
import { SupportHeader } from "@/components/support/support-header";
import { SupportRail } from "@/components/support/support-rail";
import {
  TicketListSkeleton,
  TicketThreadSkeleton,
} from "@/components/support/support-skeletons";
import { MetaLine } from "@/components/shared/meta-line";
import { StatusWord, TicketTabs } from "@/components/support/ticket-parts";
import {
  STATUS_ANNOUNCE_KEY,
  tabCounts,
  ticketTab,
  ticketsInFlight,
  type TicketListItem,
  type TicketTabId,
  type Thread,
} from "@/components/support/ticket-model";
import { useViewScroll } from "@/lib/hooks/use-view-scroll";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import { useQueryParam } from "@/lib/ui/url-state";
import { AI_BOT_NAME, API, ROUTES } from "@/lib/config/client-constants";
import {
  MAX_OPEN_TICKETS_PER_USER,
  CLOSED_TICKET_SLOT_HOURS,
  OPEN_TICKET_STATUSES,
  TICKET_MESSAGE_MAX,
  type TicketStatus,
} from "@/lib/support/ticket-constants";

/**
 * The status strip's tint. The tone sits on the sentence, not on the box, or
 * it would also repaint the buttons beside it (the outline and ghost variants
 * inherit their text colour).
 */
const STATUS_STRIP: Record<TicketStatus, { box: string; text: string }> = {
  open: { box: "border-border bg-muted/30", text: "text-muted-foreground" },
  awaiting_staff: {
    box: "border-border bg-muted/30",
    text: "text-muted-foreground",
  },
  awaiting_user: {
    box: "border-primary/30 bg-primary/10",
    text: "text-foreground",
  },
  resolved: {
    box: "border-[hsl(var(--success))]/25 bg-[hsl(var(--success))]/10",
    text: "text-foreground",
  },
  closed: { box: "border-border bg-muted/30", text: "text-muted-foreground" },
};

/** Why a thread did not load: gone for this viewer, or the request failed. */
type ThreadFailure = "missing" | "failed";

export function SupportTickets() {
  const t = useTranslations("support");
  const fmt = useFormatters();
  const now = useNow();
  const { me, isLoading: authLoading } = useAuth();
  const { confirm, confirmDialog } = useConfirm();
  const panelId = useId();

  const [tickets, setTickets] = useState<TicketListItem[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  /** When the list last arrived: the clock the in-flight count measures from. */
  const [loadedAt, setLoadedAt] = useState(0);
  /** The server's page size, set only when it had more tickets than that. */
  const [truncatedAt, setTruncatedAt] = useState<number | null>(null);
  const [tab, setTab] = useState<TicketTabId>("open");

  // The URL is the source of truth for which thread is open, so a deep link
  // (the ticket email, the bell, /contact?ticket=) and the browser's back
  // button both work without this component keeping a second copy.
  const [ticketParam, setTicketParam] = useQueryParam<string>(
    "ticket",
    "",
    useSearchParams()?.get("ticket"),
  );
  const ticketId = /^\d+$/.test(ticketParam) ? Number(ticketParam) : null;

  const [loadedThread, setThread] = useState<Thread | null>(null);
  // The browser back button can leave ticket A loaded while the URL already
  // names ticket B; drawing A under B for the commit before the fetch starts
  // moved focus to a heading that then unmounted.
  const thread =
    loadedThread && loadedThread.ticket.id === ticketId ? loadedThread : null;
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadFailure, setThreadFailure] = useState<ThreadFailure | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  // The draft, the captcha token and the busy state live in the dialog itself,
  // so every opening starts empty with a fresh widget.
  const [newOpen, setNewOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const [reply, setReply] = useState("");
  const [replying, setReplying] = useState(false);

  // The history scrolls inside its own box, so the newest message is at the
  // bottom of that box. Without this a long thread opens on the message the
  // user sent weeks ago instead of the reply they came here to read.
  const messagesRef = useRef<HTMLDivElement>(null);

  // Switching view unmounts whatever had focus (the New ticket button, the row
  // that was clicked, the whole composer), so each handler says where focus
  // goes next instead of leaving it on <body>.
  const rootRef = useRef<HTMLElement>(null);
  const focusOn = useFocusIntent(rootRef);
  useViewScroll(ticketId === null ? "" : String(ticketId));

  // Spoken, not shown: a reply that went through changes nothing a screen
  // reader would otherwise notice. Cleared when the next attempt starts so
  // that sending a second reply says "Reply sent." a second time.
  const [announcement, setAnnouncement] = useState("");

  const loadTickets = useCallback(async () => {
    try {
      const res = await fetch(API.SUPPORT_TICKETS);
      if (!res.ok) throw new Error("Could not load your tickets.");
      const data = await res.json();
      setTickets(data.tickets ?? []);
      setLoadedAt(Date.now());
      setListFailed(false);
      setTruncatedAt(
        data.truncated && typeof data.limit === "number" ? data.limit : null,
      );
    } catch {
      setListFailed(true);
      setTickets((prev) => prev ?? []);
    }
  }, []);

  const loadThread = useCallback(
    async (id: number) => {
      // Drop a previously open thread before fetching a different one. The
      // header renders from `thread`, so holding the old object showed one
      // ticket's subject and status above another ticket's loading state. A
      // reload of the SAME ticket (after a reply or a status change) keeps it,
      // so those do not flash the header away, and so the composer under it
      // stays mounted with whatever has focus.
      setThread((prev) => (prev && prev.ticket.id === id ? prev : null));
      setThreadLoading(true);
      setThreadFailure(null);
      setShareOpen(false);
      setError(null);
      try {
        const res = await fetch(API.SUPPORT_TICKET(id));
        if (!res.ok) {
          setThread(null);
          setThreadFailure(
            res.status === 404 || res.status === 403 ? "missing" : "failed",
          );
          focusOn(null);
          return;
        }
        setThread(await res.json());
      } catch {
        // No banner: the thread pane's own failure state says this, and carries
        // the retry button. Setting both stated one failure twice on one screen.
        setThread(null);
        setThreadFailure("failed");
        focusOn(null);
      } finally {
        setThreadLoading(false);
      }
    },
    [focusOn],
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState runs only in loadTickets' async continuation
    if (me) void loadTickets();
  }, [me, loadTickets]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch on URL change: setState runs only in loadThread's async continuation
    if (me && ticketId !== null) void loadThread(ticketId);
  }, [me, ticketId, loadThread]);

  useEffect(() => {
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread]);

  const counts = useMemo(
    () => (tickets ? tabCounts(tickets) : null),
    [tickets],
  );
  const inFlight = useMemo(
    () => (tickets && !listFailed ? ticketsInFlight(tickets, loadedAt) : null),
    [tickets, listFailed, loadedAt],
  );
  const atLimit = inFlight !== null && inFlight >= MAX_OPEN_TICKETS_PER_USER;
  const canReply = thread?.ticket.status !== "closed";
  const shown = useMemo(
    () => (tickets ?? []).filter((row) => ticketTab(row) === tab),
    [tickets, tab],
  );
  const showClosedNote = !listFailed && tab === "closed" && shown.length > 0;

  function openTicket(id: number) {
    focusOn("thread-heading");
    setTicketParam(String(id));
  }

  function backToList() {
    setThread(null);
    setThreadFailure(null);
    // The row they came from, or the New ticket button when there is no such
    // row (a deep link, a ticket just opened).
    focusOn(
      ticketId !== null
        ? [`ticket-row-${ticketId}`, "new-ticket"]
        : "new-ticket",
    );
    setTicketParam(null);
  }

  // The dialog has already closed by the time this runs, so the list and the
  // thread load behind a page that is fully interactive again.
  async function afterCreate(id: number) {
    await loadTickets();
    // The dialog's own focus return would land on New ticket; the new ticket's
    // thread is where the person is going.
    openTicket(id);
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (replying || !thread) return;
    setReplying(true);
    setError(null);
    setAnnouncement("");
    try {
      const res = await fetch(API.SUPPORT_TICKET(thread.ticket.id), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: reply }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t("thread.replyFailed"));
      setReply("");
      // The Send button was focused and is about to be disabled for the
      // duration of the reload; the composer is where they go on typing.
      focusOn("reply");
      await loadThread(thread.ticket.id);
      setAnnouncement(t("announce.replySent"));
      void loadTickets();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("thread.replyFailed"));
    } finally {
      setReplying(false);
    }
  }

  async function setStatus(
    status: TicketStatus,
    opts: { focusHeading?: boolean } = {},
  ) {
    if (!thread) return;
    setError(null);
    setAnnouncement("");
    try {
      const res = await fetch(API.SUPPORT_TICKET(thread.ticket.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || t("thread.updateFailed"));
      }
      await loadThread(thread.ticket.id);
      // Resolving, closing and reopening each remove the very button that was
      // pressed (the strip's buttons depend on the status), so focus has to be
      // given somewhere or it falls to <body>.
      if (opts.focusHeading) focusOn("thread-heading");
      setAnnouncement(t(STATUS_ANNOUNCE_KEY[status] ?? "announce.updated"));
      void loadTickets();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("thread.updateFailed"));
    }
  }

  // Closing is the one status change a requester cannot walk back (reopening
  // is resolved-only), so it is the one that asks first. setStatus reports its
  // own failures through the page banner rather than throwing, so the dialog
  // closes on both outcomes and the banner says what went wrong.
  function askToClose() {
    confirm({
      title: t("thread.closeTitle"),
      description: t("thread.closeDescription"),
      confirmLabel: t("thread.close"),
      danger: true,
      // The button that opened the dialog is gone along with the rest of the
      // strip, so focus goes to the heading once the dialog has closed.
      onConfirm: () => setStatus("closed", { focusHeading: true }),
    });
  }

  // Owner only, resolved only: `closed` is deliberately terminal for the
  // requester and the route 409s on posting to it.
  const canReopen =
    !!thread?.viewerIsOwner && thread.ticket.status === "resolved";

  const newTicketButton = (
    <Button
      className="h-11 shrink-0 gap-1.5 px-4 max-sm:w-full sm:h-9"
      data-focus-id="new-ticket"
      data-primary-action
      aria-haspopup="dialog"
      disabled={atLimit}
      onClick={() => {
        setError(null);
        setNewOpen(true);
      }}
    >
      <Plus className="h-4 w-4" aria-hidden="true" />
      {t("list.newTicket")}
    </Button>
  );

  // The middleware sends an anonymous visit to /login, so this is a session
  // that ended while the page was open: without it the list would stay a
  // skeleton, since nothing loads for a null user.
  if (!authLoading && !me) {
    return (
      <EmptyState
        icon={LifeBuoy}
        title={t("list.signInTitle")}
        description={t("list.signInBody")}
        action={
          <Button asChild size="sm" className="h-9 px-3">
            <Link href={ROUTES.LOGIN}>{t("list.signIn")}</Link>
          </Button>
        }
      />
    );
  }

  return (
    <section ref={rootRef}>
      {/* Always mounted: a live region that appears already holding its text is
          not announced. */}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {ticketId === null ? (
        <>
          <SupportHeader action={newTicketButton} />

          {atLimit && (
            <InlineAlert tone="warning" live="off" className="mb-4">
              {t.rich("list.atLimit", {
                count: inFlight,
                max: MAX_OPEN_TICKETS_PER_USER,
                hours: CLOSED_TICKET_SLOT_HOURS,
                strong: (chunks) => (
                  <strong className="font-semibold">{chunks}</strong>
                ),
                link: (chunks) => (
                  <Link
                    href={ROUTES.CONTACT}
                    className="rounded-sm underline underline-offset-4"
                  >
                    {chunks}
                  </Link>
                ),
              })}
            </InlineAlert>
          )}
          {error && (
            <InlineAlert tone="error" className="mb-4">
              {error}
            </InlineAlert>
          )}

          {tickets === null ? (
            <TicketListSkeleton />
          ) : (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_320px] md:items-start">
              <div className="min-w-0">
                {!listFailed && (
                  <div data-skeleton-section="tabs">
                    <TicketTabs
                      active={tab}
                      counts={counts}
                      onChange={setTab}
                      panelId={panelId}
                    />
                  </div>
                )}
                <div
                  id={panelId}
                  role={listFailed ? undefined : "tabpanel"}
                  aria-labelledby={listFailed ? undefined : `ticket-tab-${tab}`}
                  data-skeleton-section="tickets"
                  className={cn(!listFailed && "mt-4")}
                >
                  {listFailed ? (
                    <EmptyState
                      icon={AlertCircle}
                      tone="error"
                      title={t("list.failedTitle")}
                      description={t("list.failedBody")}
                      action={
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-9 gap-1.5 px-3"
                          onClick={() => {
                            setTickets(null);
                            void loadTickets();
                          }}
                        >
                          <RefreshCw
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          {t("list.tryAgain")}
                        </Button>
                      }
                    />
                  ) : shown.length === 0 ? (
                    <EmptyTab tab={tab} />
                  ) : (
                    // A divided list, not a stack of separate cards: these
                    // rows are one column of the same thing.
                    <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
                      {shown.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          data-focus-id={`ticket-row-${row.id}`}
                          onClick={() => openTicket(row.id)}
                          className={cn(
                            "block w-full px-4 py-3.5 text-left transition-colors hover:bg-muted/30 focus-visible:ring-inset",
                            focus.ring,
                          )}
                        >
                          <span className="flex items-center justify-between gap-3">
                            <span
                              title={row.subject}
                              className="truncate text-[15px] font-semibold text-foreground"
                            >
                              {row.subject}
                            </span>
                            <LeadingIcon
                              icon={ChevronRight}
                              className="text-muted-foreground/60"
                            />
                          </span>
                          <MetaLine className="mt-1 text-[13px]">
                            <StatusWord status={row.status} />
                            {row.shared
                              ? row.shared_owner_name
                                ? t("list.sharedBy", {
                                    name: row.shared_owner_name,
                                  })
                                : t("list.sharedByTeammate")
                              : null}
                            {t(`ticketCategory.${row.category}`)}
                            {t("list.messageCount", {
                              count: row.message_count,
                            })}
                            {fmt.relativeTime(row.last_message_at, now)}
                          </MetaLine>
                        </button>
                      ))}
                    </div>
                  )}
                  {!listFailed && truncatedAt !== null && (
                    <p className="mt-3 text-xs text-muted-foreground">
                      {t("list.truncated", { limit: truncatedAt })}
                    </p>
                  )}
                  {showClosedNote && (
                    <p className="mt-3 text-xs text-muted-foreground">
                      {t("list.closedNote", {
                        hours: CLOSED_TICKET_SLOT_HOURS,
                      })}
                    </p>
                  )}
                </div>
              </div>
              <SupportRail inFlight={inFlight} />
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 pb-3 pt-4 sm:pt-6">
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 h-11 gap-1.5 px-2 text-sm text-muted-foreground hover:text-foreground sm:h-9"
              onClick={backToList}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t("thread.allTickets")}
            </Button>
            {thread?.viewerIsOwner && (
              <Button
                variant="outline"
                size="sm"
                className="h-11 gap-1.5 px-3 sm:h-8"
                onClick={() => setShareOpen(true)}
                aria-haspopup="dialog"
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                {t("thread.share")}
              </Button>
            )}
          </div>

          {error && (
            <InlineAlert tone="error" className="mb-4">
              {error}
            </InlineAlert>
          )}

          {/* The thread wins over the skeleton. A reload of the ticket that is
              already open (after a reply, a resolve) used to swap the whole
              pane for a spinner, which unmounted the reply box under the
              person typing in it and dropped focus to <body>. The skeleton is
              only for a thread that has not arrived at all; loadThread has
              already discarded a different ticket's. */}
          {thread ? (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <div data-skeleton-section="thread-header" className="p-4 sm:p-5">
                {/* tabIndex -1: focusable by script, not a tab stop. Opening a
                    thread lands here, so the subject is the first thing read. */}
                <h1
                  data-focus-id="thread-heading"
                  tabIndex={-1}
                  className={cn(
                    "rounded-sm text-xl font-semibold tracking-tight text-balance text-foreground sm:text-2xl",
                    focus.ring,
                  )}
                >
                  {thread.ticket.subject}
                </h1>
                <MetaLine className="mt-2 text-sm">
                  <StatusWord status={thread.ticket.status} />
                  {t(`ticketCategory.${thread.ticket.category}`)}
                  {thread.ticket.createdAt
                    ? t("thread.opened", {
                        date: fmt.date(thread.ticket.createdAt) ?? "",
                      })
                    : null}
                  {t("thread.ticketNumber", { id: thread.ticket.id })}
                  {thread.viewerIsOwner ? null : t("thread.sharedWithYou")}
                </MetaLine>
                <div
                  className={cn(
                    "mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5",
                    STATUS_STRIP[thread.ticket.status].box,
                  )}
                >
                  <p
                    className={cn(
                      "text-sm leading-relaxed",
                      STATUS_STRIP[thread.ticket.status].text,
                    )}
                  >
                    {t(`statusNext.${thread.ticket.status}`)}
                  </p>
                  {/* Closed is terminal for the requester, so the strip has no
                      buttons in that state. Rendering the container anyway
                      left an empty box that justify-between pushed the
                      sentence away from. */}
                  {(OPEN_TICKET_STATUSES.includes(thread.ticket.status) ||
                    canReopen) && (
                    <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:flex-col">
                      {OPEN_TICKET_STATUSES.includes(thread.ticket.status) && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-11 px-3 max-sm:w-full sm:h-8"
                            data-primary-action
                            onClick={() =>
                              setStatus("resolved", { focusHeading: true })
                            }
                          >
                            {t("thread.markResolved")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-11 px-3 text-muted-foreground hover:text-foreground max-sm:w-full sm:h-8"
                            data-primary-action
                            data-focus-id="close-ticket"
                            onClick={askToClose}
                          >
                            {t("thread.close")}
                          </Button>
                        </>
                      )}
                      {/* Saying "this is not fixed" used to require writing
                          another message: replying to a resolved ticket is
                          what put it back in the support queue, and there was
                          no button for the case where there is nothing more to
                          add. Owner only, and resolved only: `closed` stays
                          terminal. */}
                      {canReopen && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-11 px-3 max-sm:w-full sm:h-8"
                          data-primary-action
                          onClick={() =>
                            setStatus("awaiting_staff", { focusHeading: true })
                          }
                        >
                          {t("thread.reopen")}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div
                ref={messagesRef}
                data-skeleton-section="messages"
                data-skeleton-varies="rows"
                aria-busy={threadLoading}
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container has to take focus to be scrolled from the keyboard
                tabIndex={0}
                className={cn(
                  "grid max-h-[32rem] gap-[18px] overflow-y-auto border-t border-border px-4 py-5 sm:px-[18px]",
                  focus.ring,
                )}
              >
                {thread.messages.map((m) => (
                  <div
                    key={m.id}
                    className={cn(
                      "flex min-w-0 flex-col gap-1",
                      m.mine ? "items-end" : "items-start",
                    )}
                  >
                    <span className="px-1 text-xs text-muted-foreground">
                      {m.mine
                        ? t("thread.you")
                        : m.isStaff
                          ? (m.authorName ?? t("thread.support"))
                          : (m.authorName ?? t("thread.teammate"))}
                      {", "}
                      {fmt.dateTime(m.createdAt)}
                    </span>
                    {/* Tinted rather than a solid primary block: a saturated
                        fill behind a long message is hard to read, and the
                        alignment plus the author line already say who wrote
                        it. Matches the staff view of the same thread. */}
                    <div
                      className={cn(
                        "min-w-0 max-w-[94%] rounded-lg border px-3.5 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words sm:max-w-[min(560px,88%)]",
                        m.mine
                          ? "rounded-tr-sm border-primary/25 bg-primary/10 text-foreground"
                          : "rounded-tl-sm border-border/60 bg-muted/40 text-foreground",
                      )}
                    >
                      <TranslatableMessage
                        ticketId={thread.ticket.id}
                        messageId={m.id}
                        body={m.body}
                        bodyLocale={m.bodyLocale}
                        translation={m.translation}
                        translationAvailable={
                          thread.translationAvailable !== false
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* A closed ticket gets no reply box and no notice in its place:
                  the status strip above the conversation already says the
                  ticket is closed and what to do instead. */}
              {canReply && (
                <form
                  onSubmit={sendReply}
                  data-skeleton-section="composer"
                  className="space-y-2.5 border-t border-border bg-card/50 px-4 py-3.5"
                >
                  <Textarea
                    data-focus-id="reply"
                    value={reply}
                    maxLength={TICKET_MESSAGE_MAX}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder={t("thread.replyPlaceholder")}
                    aria-label={t("thread.replyLabel")}
                    aria-describedby="reply-counter"
                    rows={3}
                    required
                    className="min-h-[84px] resize-none bg-background"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span
                      id="reply-counter"
                      className="text-xs tabular-nums text-muted-foreground"
                    >
                      {t("thread.replyCounter", {
                        count: reply.length,
                        max: TICKET_MESSAGE_MAX,
                      })}
                    </span>
                    <Button
                      type="submit"
                      className="h-11 gap-1.5 px-4 max-sm:w-full sm:h-9"
                      data-primary-action
                      disabled={replying || reply.trim().length === 0}
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      {replying
                        ? t("thread.sendingReply")
                        : t("thread.sendReply")}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          ) : threadFailure === "missing" ? (
            <EmptyState
              icon={LifeBuoy}
              title={t("thread.missingTitle")}
              description={t("thread.missingBody")}
              action={
                <Button size="sm" className="h-9 px-3" onClick={backToList}>
                  {t("thread.allTickets")}
                </Button>
              }
            />
          ) : threadFailure === "failed" ? (
            <EmptyState
              icon={AlertCircle}
              tone="error"
              title={t("thread.failedTitle")}
              description={t("thread.failedBody")}
              action={
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9 gap-1.5 px-3"
                  onClick={() => void loadThread(ticketId)}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("list.tryAgain")}
                </Button>
              }
            />
          ) : (
            <TicketThreadSkeleton />
          )}
        </>
      )}

      {newOpen && (
        <NewTicketDialog
          inFlight={inFlight ?? undefined}
          onClose={() => setNewOpen(false)}
          onCreated={(id) => {
            setNewOpen(false);
            void afterCreate(id);
          }}
        />
      )}

      {shareOpen && thread?.viewerIsOwner && (
        <ShareTicketDialog
          ticketId={thread.ticket.id}
          onClose={() => setShareOpen(false)}
        />
      )}

      {confirmDialog}
    </section>
  );
}

/** What an empty tab says, and the way out of it. */
function EmptyTab({ tab }: { tab: TicketTabId }) {
  const t = useTranslations("support");
  if (tab === "shared") {
    return (
      <EmptyState
        icon={Users}
        title={t("empty.sharedTitle")}
        description={t("empty.sharedBody")}
      />
    );
  }
  if (tab === "closed") {
    return (
      <EmptyState
        icon={LifeBuoy}
        title={t("empty.closedTitle")}
        description={t("empty.closedBody")}
      />
    );
  }
  return (
    <EmptyState
      icon={LifeBuoy}
      title={t("empty.openTitle")}
      description={t("empty.openBody")}
      action={
        <Button
          size="sm"
          variant="outline"
          className="h-9 px-3"
          onClick={openAiChat}
        >
          {t("empty.askBot", { bot: AI_BOT_NAME })}
        </Button>
      }
    />
  );
}
