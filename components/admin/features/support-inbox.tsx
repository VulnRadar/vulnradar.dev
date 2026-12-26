"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { TranslatableMessage } from "@/components/support/translatable-message";
import { useFocusIntent } from "@/components/support/use-focus-intent";
import {
  ArrowLeft,
  CheckCircle2,
  Inbox,
  MessageSquare,
  RefreshCw,
  Send,
  UserCheck,
  UserMinus,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useRelativeAge } from "@/components/admin/features/use-relative-age";
import { Button } from "@/components/ui/button";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { AdminLink } from "@/components/admin/shared/admin-link";
import { ContactSubmissionsView } from "@/components/admin/features/contact-submissions-view";
import { useAuth } from "@/components/providers/auth-provider";
import { useViewScroll } from "@/lib/hooks/use-view-scroll";
import { cn } from "@/lib/ui/utils";
import { useMediaQuery } from "@/components/shared/use-media-query";
import { focus } from "@/lib/ui/animations";
import { useQueryParam } from "@/lib/ui/url-state";
import { API } from "@/lib/config/client-constants";
import { useConfirm } from "@/components/shared/use-confirm";
import { InfoHint } from "@/components/shared/info-hint";
import {
  TICKET_MESSAGE_MAX,
  TICKET_STATUSES,
  type TicketCategory,
  type TicketStatus,
} from "@/lib/support/ticket-constants";
import {
  NO_DRAFTS,
  hasUnsentDraft,
  readDraft,
  replyForTicket,
  writeDraft,
  type ReplyDrafts,
} from "@/lib/support/reply-drafts";
import {
  INBOX_TICKET_PARAM,
  deepLinkOutcome,
  parseTicketParam,
} from "@/lib/support/inbox-deep-link";

interface InboxTicket {
  id: number;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  created_at: string;
  last_message_at: string;
  assigned_to: number | null;
  assigned_to_name: string | null;
  owner_id: number;
  owner_email: string;
  owner_name: string | null;
  message_count: number;
  last_message: string | null;
}

interface ThreadMessage {
  id: number;
  isStaff: boolean;
  body: string;
  /** The language the customer wrote it in, when it is not this reader's. */
  bodyLocale?: string | null;
  /** The same message in this reader's language, when it has one. */
  translation?: string | null;
  createdAt: string;
  authorName: string | null;
}

interface Thread {
  ticket: {
    id: number;
    subject: string;
    category: TicketCategory;
    status: TicketStatus;
    createdAt?: string;
    ownerId?: number;
    ownerEmail?: string;
    ownerName?: string | null;
    /** Who holds the ticket. Null: nobody, it is in the shared queue. */
    assignedTo?: { id: number; name: string | null; mine: boolean } | null;
  };
  messages: ThreadMessage[];
  /** False when this deployment has no AI provider, so no Translate button. */
  translationAvailable?: boolean;
}

const FILTERS = [
  "active",
  // "Needs reply" filters on awaiting_staff, which is set when a user replies
  // to a thread that already has one. A brand new ticket is `open` and is just
  // as unanswered, so it needs a queue of its own or it is only ever visible
  // inside Active. The health row counts both together for the same reason.
  "open",
  "awaiting_staff",
  "awaiting_user",
  "resolved",
  "closed",
  "all",
] as const;

/** How long the search box waits for a pause in typing before it asks. */
const SEARCH_DEBOUNCE_MS = 300;

const VIEWS = ["tickets", "contact"] as const;

const STATUS_STYLES: Record<TicketStatus, string> = {
  open: "bg-primary/10 text-primary border-primary/20",
  awaiting_staff:
    "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20",
  awaiting_user: "bg-primary/10 text-primary border-primary/20",
  resolved:
    "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20",
  closed: "bg-muted text-muted-foreground border-border",
};

/** Left rail on a list row: colour only where the queue owes someone an answer. */
const STATUS_RAIL: Record<TicketStatus, string> = {
  open: "bg-primary",
  awaiting_staff: "bg-[hsl(var(--warning))]",
  awaiting_user: "bg-transparent",
  resolved: "bg-transparent",
  closed: "bg-transparent",
};

/**
 * TICKET_STATUS_LABELS is written from the requester's point of view, so
 * `awaiting_user` reads "Awaiting your reply" there. In the staff inbox that
 * is backwards: it is the one status where nothing is waiting on us. Staff get
 * their own wording (STAFF_TICKET_STATUS_LABELS, translated here by status id),
 * matching the filter names directly above the list.
 */
function StatusBadge({ status }: { status: TicketStatus }) {
  const t = useTranslations("adminContent.support");
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
        STATUS_STYLES[status],
      )}
    >
      {t(`status.${status}`)}
    </span>
  );
}

/** Tickets or the contact form's messages: both are "the support inbox". */
export function SupportInbox() {
  const t = useTranslations("adminContent.support");
  const [view, setView] = useQueryParam<"tickets" | "contact">(
    "view",
    "tickets",
  );
  // Anything else in ?view= is somebody's typo, not a third view.
  const activeView = view === "contact" ? "contact" : "tickets";

  return (
    <div className="space-y-4">
      <div
        role="group"
        aria-label={t("viewsLabel")}
        className="flex flex-wrap gap-1.5"
      >
        {VIEWS.map((key) => {
          const selected = activeView === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={selected}
              // The default view carries no query param, so the plain
              // /admin?tab=support-tickets URL stays the ticket queue.
              onClick={() => setView(key === "tickets" ? null : key)}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors duration-200 ease-out",
                focus.ring,
                selected
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-muted/40 hover:text-foreground",
              )}
            >
              {t(`views.${key}`)}
            </button>
          );
        })}
      </div>

      {activeView === "contact" ? <ContactSubmissionsView /> : <TicketInbox />}
    </div>
  );
}

function TicketInbox() {
  const t = useTranslations("adminContent.support");
  const tCommon = useTranslations("adminShell.common");
  const ago = useRelativeAge();
  const { me } = useAuth();
  const myId = me?.userId ?? null;
  const { confirm, confirmDialog } = useConfirm();
  const [filter, setFilter] = useState("active");
  const [mine, setMine] = useState(false);
  const [search, setSearch] = useState("");
  // What the list is actually filtered by. `search` follows every keystroke;
  // this follows it after a pause, so typing is not one request per letter.
  const [query, setQuery] = useState("");
  const [tickets, setTickets] = useState<InboxTicket[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [mineCount, setMineCount] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  // One draft per ticket. A single string followed the staff member from one
  // customer's ticket to the next, one click from sending private text to the
  // wrong person (lib/support/reply-drafts.ts).
  const [drafts, setDrafts] = useState<ReplyDrafts>(NO_DRAFTS);
  const [replying, setReplying] = useState(false);
  const [ticketParam, setTicketParam] = useQueryParam<string>(
    INBOX_TICKET_PARAM,
    "",
  );
  const [assigning, setAssigning] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The message list scrolls inside the thread pane, so the newest reply is at
  // the bottom of its own scroller and a long thread used to open showing the
  // oldest message. Jump to the end whenever a thread loads or a reply lands.
  const messagesRef = useRef<HTMLDivElement>(null);

  // Typing fires a request per pause, and a slow answer to an older one must
  // not land on top of a newer one. Only the latest request may write.
  const inboxRequest = useRef(0);

  // Opening a ticket, going back and resolving one each remove the control
  // that had focus, so each says where focus goes next.
  const rootRef = useRef<HTMLDivElement>(null);
  const focusOn = useFocusIntent(rootRef);

  // Spoken, not shown. Cleared when the next attempt starts so sending a
  // second reply says "Reply sent." a second time.
  const [announcement, setAnnouncement] = useState("");

  // The list row behind the open thread. The thread endpoint returns the
  // owner's id for staff, but the row is the fallback for a thread that
  // predates it.
  const openTicket = tickets?.find((t) => t.id === openId) ?? null;

  const reply = readDraft(drafts, thread?.ticket.id ?? null);
  const unsentDraft = hasUnsentDraft(drafts);

  const filterParams = useCallback((): URLSearchParams => {
    const params = new URLSearchParams();
    if (filter !== "active") params.set("status", filter);
    if (query) params.set("q", query);
    if (mine) params.set("mine", "1");
    return params;
  }, [filter, query, mine]);

  const loadInbox = useCallback(async () => {
    const request = ++inboxRequest.current;
    setError(null);
    try {
      const qs = filterParams().toString();
      const res = await fetch(
        `${API.ADMIN_SUPPORT_TICKETS}${qs ? `?${qs}` : ""}`,
      );
      if (!res.ok) throw new Error(t("loadFailed"));
      const data = await res.json();
      if (request !== inboxRequest.current) return;
      setTickets(data.tickets ?? []);
      setNextCursor(data.nextCursor ?? null);
      setCounts(data.counts ?? {});
      setMineCount(typeof data.mine === "number" ? data.mine : 0);
    } catch (e) {
      if (request !== inboxRequest.current) return;
      setError(e instanceof Error ? e.message : t("loadFailedShort"));
      setTickets([]);
      setNextCursor(null);
    }
  }, [filterParams, t]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    const request = inboxRequest.current;
    setLoadingMore(true);
    setError(null);
    try {
      const params = filterParams();
      params.set("before", nextCursor);
      const res = await fetch(`${API.ADMIN_SUPPORT_TICKETS}?${params}`);
      if (!res.ok) throw new Error(t("moreFailed"));
      const data = await res.json();
      // The filters changed while this was in flight: it belongs to a list
      // that is no longer on screen.
      if (request !== inboxRequest.current) return;
      setTickets((prev) => [...(prev ?? []), ...(data.tickets ?? [])]);
      setNextCursor(data.nextCursor ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("moreFailed"));
    } finally {
      setLoadingMore(false);
    }
  }, [filterParams, nextCursor, loadingMore, t]);

  const openThread = useCallback(
    async (
      id: number,
      opts: {
        moveFocus?: boolean;
        /** A link named this ticket: on any failure fall back to the queue and say nothing. */
        quiet?: boolean;
      } = {},
    ) => {
      setOpenId(id);
      // A different ticket's thread is dropped before this one loads, so its
      // header is never shown over the new one's skeleton. A reload of the
      // SAME ticket (after a reply, a resolve, an assignment) keeps it, which
      // keeps the reply box mounted under the person typing in it.
      setThread((prev) => (prev && prev.ticket.id === id ? prev : null));
      setThreadLoading(true);
      setError(null);
      // Only when staff chose to open it. A reload after a reply leaves focus
      // where they put it.
      if (opts.moveFocus) focusOn("thread-heading");
      try {
        const res = await fetch(API.SUPPORT_TICKET(id));
        if (opts.quiet && deepLinkOutcome(res) === "queue") {
          setOpenId(null);
          setThread(null);
          focusOn(null);
          return;
        }
        if (!res.ok) throw new Error(t("openFailed"));
        setThread(await res.json());
      } catch (e) {
        if (opts.quiet) setOpenId(null);
        else setError(e instanceof Error ? e.message : t("openFailed"));
        setThread(null);
        focusOn(null);
      } finally {
        setThreadLoading(false);
      }
    },
    [focusOn, t],
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState runs only in loadInbox' async continuation
    void loadInbox();
  }, [loadInbox]);

  // The alert email links /admin?tab=support-tickets&ticket=<id>. The param is
  // consumed (taken out of the URL) so a refresh lands on the queue instead of
  // reopening it, and an id that is junk, missing or not this person's to see
  // opens the queue without a word about it.
  useEffect(() => {
    if (!ticketParam) return;
    setTicketParam(null);
    const id = parseTicketParam(ticketParam);
    if (id === null) return;
    // oxlint-disable-next-line react/set-state-in-effect -- consuming a URL param: setState runs only in openThread's async continuation
    void openThread(id, { moveFocus: true, quiet: true });
  }, [ticketParam, setTicketParam, openThread]);

  // Drafts live in memory only. Closing the tab or following a link out of the
  // admin panel would drop every one of them, so ask first while one has text.
  useEffect(() => {
    if (!unsentDraft) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsentDraft]);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread]);

  async function refresh() {
    setRefreshing(true);
    try {
      await loadInbox();
      if (openId !== null) await openThread(openId);
    } finally {
      setRefreshing(false);
    }
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (replying || !thread) return;
    // The id is the open ticket's and the text is that ticket's own draft, read
    // together here so neither can come from another thread.
    const { ticketId, message } = replyForTicket(drafts, thread.ticket.id);
    setReplying(true);
    setError(null);
    setAnnouncement("");
    try {
      const res = await fetch(API.SUPPORT_TICKET(ticketId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t("sendFailed"));
      setDrafts((d) => writeDraft(d, ticketId, ""));
      // The Send button was focused and is disabled while the thread reloads;
      // the composer is where they go on typing.
      focusOn("reply");
      await openThread(ticketId);
      setAnnouncement(t("replySent"));
      void loadInbox();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("sendFailed"));
    } finally {
      setReplying(false);
    }
  }

  async function patchTicket(
    body: { status: TicketStatus } | { assign: "me" | "none" },
    outcome: {
      /** Shown if the request fails and the server gave no reason. */
      fallback: string;
      /** Spoken once it has gone through. */
      announce: string;
      /** Where focus goes afterwards, for a control that is about to vanish. */
      focus: string;
    },
  ) {
    if (!thread) return;
    setError(null);
    setAnnouncement("");
    try {
      const res = await fetch(API.SUPPORT_TICKET(thread.ticket.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || outcome.fallback);
      }
      await openThread(thread.ticket.id);
      focusOn(outcome.focus);
      setAnnouncement(outcome.announce);
      void loadInbox();
    } catch (e) {
      setError(e instanceof Error ? e.message : outcome.fallback);
    }
  }

  function setStatus(status: TicketStatus) {
    // Resolve and Close each take themselves off the screen (the buttons
    // depend on the status), so focus has to be handed to something that stays.
    return patchTicket(
      { status },
      {
        fallback: t("updateFailed"),
        announce:
          status === "resolved"
            ? t("resolvedAnnounce")
            : status === "closed"
              ? t("closedAnnounce")
              : t("updatedAnnounce"),
        focus: "thread-heading",
      },
    );
  }

  async function assign(target: "me" | "none") {
    if (assigning) return;
    setAssigning(true);
    try {
      await patchTicket(
        { assign: target },
        {
          fallback: t("assignFailed"),
          announce:
            target === "me"
              ? t("assignedYouAnnounce")
              : t("unassignedAnnounce"),
          // Assign to me and Unassign swap in the same place.
          focus: "assign-toggle",
        },
      );
    } finally {
      setAssigning(false);
    }
  }

  /** Filter counts come from a GROUP BY over every ticket, not the page. */
  function filterCount(key: string): number | null {
    if (Object.keys(counts).length === 0) return null;
    if (key === "all") {
      return Object.values(counts).reduce((sum, n) => sum + n, 0);
    }
    if (key === "active") {
      return (
        (counts.open ?? 0) +
        (counts.awaiting_staff ?? 0) +
        (counts.awaiting_user ?? 0)
      );
    }
    return counts[key] ?? 0;
  }

  // When the filter pins one status, every row in the list has that status and
  // the selected chip already names it, so a per-row badge repeats the same
  // word down the whole column. Active and All are the mixed views, and those
  // are the ones where the badge earns its place.
  const filterPinsStatus = TICKET_STATUSES.includes(filter as TicketStatus);
  // Unanswered means open OR awaiting_staff, the same pair the Overview
  // health row counts. Reading awaiting_staff alone would have this line
  // claim nothing is waiting while brand new tickets sat untouched.
  const needsReply = (counts.open ?? 0) + (counts.awaiting_staff ?? 0);

  // Side by side from lg up, where opening a ticket must not move the page.
  const panesRef = useRef<HTMLDivElement>(null);
  const sideBySide = useMediaQuery("(min-width: 1024px)");
  useViewScroll(openId === null || sideBySide ? "" : String(openId), panesRef);

  function resetSelection() {
    setOpenId(null);
    setThread(null);
  }

  /** Who a list row says holds the ticket, or null for the shared queue. */
  function assigneeOf(row: InboxTicket): string | null {
    if (row.assigned_to === null) return null;
    if (row.assigned_to === myId) return t("you");
    return row.assigned_to_name ?? t("staff");
  }

  const assignedTo = thread?.ticket.assignedTo ?? null;
  const emptyDescription = query
    ? t("emptySearch")
    : mine
      ? t("emptyMine")
      : t("emptyOther");

  return (
    <div ref={rootRef} className="space-y-4">
      {/* Always mounted: a live region that appears already holding its text
          is not announced. */}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div
        data-skeleton-section="heading"
        className="flex flex-wrap items-start justify-between gap-3"
      >
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              {t("heading")}
            </h2>
            <InfoHint label={t("aboutLabel")}>{t("about")}</InfoHint>
          </div>
          <p className="max-w-prose text-sm text-muted-foreground">
            {needsReply > 0
              ? t("waiting", { count: needsReply })
              : t("nothingWaiting")}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-9 shrink-0 gap-2 px-3"
          onClick={refresh}
          disabled={refreshing}
          aria-label={t("refreshLabel")}
        >
          <RefreshCw
            className={cn("h-4 w-4", refreshing && "animate-spin")}
            aria-hidden="true"
          />
          <span className="hidden sm:inline">{tCommon("refresh")}</span>
        </Button>
      </div>

      <ListSearchInput
        value={search}
        onChange={(next) => {
          setSearch(next);
          resetSelection();
        }}
        placeholder={t("searchPlaceholder")}
        label={t("searchLabel")}
        className="flex-none sm:max-w-sm"
      />

      {/* Filters carry their own counts, so the size of each queue is readable
          without selecting it. The two unanswered queues stay amber while they
          are non-empty, even when another filter is selected. */}
      <div className="-mx-1 flex gap-1.5 scroll-x-only px-1 pb-1">
        {FILTERS.map((key) => {
          const selected = filter === key;
          const count = filterCount(key);
          const urgent =
            (key === "awaiting_staff" || key === "open") && (count ?? 0) > 0;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={selected}
              onClick={() => {
                setFilter(key);
                resetSelection();
              }}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors duration-200 ease-out",
                "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-primary bg-primary/10 text-primary"
                  : urgent
                    ? "border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] hover:bg-[hsl(var(--warning))]/15"
                    : "border-border text-muted-foreground hover:bg-muted/40 hover:text-foreground",
              )}
            >
              {key === "all" ? tCommon("all") : t(`filters.${key}`)}
              {count !== null && (
                <span className="font-mono text-[11px] tabular-nums opacity-70">
                  {count}
                </span>
              )}
            </button>
          );
        })}
        {/* Not a status, so not one of the exclusive chips above: it narrows
            whichever of them is selected to the tickets this person took. */}
        <button
          type="button"
          aria-pressed={mine}
          onClick={() => {
            setMine((m) => !m);
            resetSelection();
          }}
          className={cn(
            "ml-1 flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors duration-200 ease-out",
            "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
            mine
              ? "border-primary bg-primary/10 text-primary"
              : "border-border text-muted-foreground hover:bg-muted/40 hover:text-foreground",
          )}
        >
          {t("mine")}
          <span className="font-mono text-[11px] tabular-nums opacity-70">
            {mineCount}
          </span>
        </button>
      </div>

      {error && <InlineAlert tone="error">{error}</InlineAlert>}

      {/* Two panes of equal height on desktop: the list scrolls on its own and
          the composer sits inside the thread pane, so the reply box is on
          screen without scrolling the admin page past a long conversation.
          On mobile the panes swap rather than stack, the way a mail app does. */}
      <div
        ref={panesRef}
        className={cn(
          "grid scroll-mt-4 content-start gap-4 lg:h-[38rem] lg:grid-cols-[minmax(0,21rem)_1fr] lg:content-stretch",
          // So the page can scroll to the thread while it is still loading.
          openId !== null && "max-lg:min-h-dvh",
        )}
      >
        <div
          className={cn(
            "flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card",
            openId !== null && "hidden lg:flex",
          )}
        >
          {/* No title bar on this pane: the selected filter chip immediately
              above it already carries the same label and the same count, so
              the header was that pair written twice, a few pixels apart. */}
          <div
            data-skeleton-section="list"
            className="min-h-0 flex-1 overflow-y-auto"
          >
            {tickets === null ? (
              // Four bands, in the order a real row draws them: subject and
              // time, requester, the clamped two-line last message, then the
              // meta line. The rows are their own dividers.
              <SkeletonRegion label={t("loadingList")}>
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    // gap-1, matching the row.
                    className="flex flex-col gap-1 border-b border-border/40 px-4 py-3 pl-5 last:border-b-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <SkeletonBlock width="50%" height={20} />
                      <SkeletonBlock width={40} height={16} />
                    </div>
                    <SkeletonBlock width="66%" height={16} />
                    <SkeletonBlock width="100%" height={39} />
                    <SkeletonBlock width="33%" height={20} className="mt-0.5" />
                  </div>
                ))}
              </SkeletonRegion>
            ) : tickets.length === 0 ? (
              <EmptyState
                variant="inline"
                size="sm"
                icon={Inbox}
                title={query ? t("noMatch") : t("emptyView")}
                // The awaiting_staff wording used to be "No ticket is waiting
                // on a staff reply", which is the sentence the header above
                // already writes when that queue is clear.
                description={emptyDescription}
              />
            ) : (
              <>
                {tickets.map((row) => {
                  const holder = assigneeOf(row);
                  return (
                    <button
                      key={row.id}
                      type="button"
                      data-focus-id={`ticket-row-${row.id}`}
                      onClick={() => openThread(row.id, { moveFocus: true })}
                      aria-current={openId === row.id ? "true" : undefined}
                      className={cn(
                        "relative flex w-full flex-col gap-1 border-b border-border/40 px-4 py-3 pl-5 text-left transition-colors duration-200 ease-out last:border-b-0",
                        "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                        openId === row.id
                          ? "bg-primary/5"
                          : "hover:bg-muted/30",
                      )}
                    >
                      <span
                        className={cn(
                          "absolute inset-y-0 left-0 w-0.5",
                          STATUS_RAIL[row.status],
                        )}
                        aria-hidden="true"
                      />
                      <span className="flex items-baseline justify-between gap-2">
                        <span
                          title={row.subject}
                          className={cn(
                            "truncate text-sm text-foreground",
                            openId === row.id ? "font-semibold" : "font-medium",
                          )}
                        >
                          {row.subject}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {ago(row.last_message_at)}
                        </span>
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {row.owner_name ? `${row.owner_name}, ` : ""}
                        {row.owner_email}
                      </span>
                      {/* The list query already selects the newest message body.
                      It was fetched and thrown away, so triaging the queue
                      meant opening every thread to find out what it said. */}
                      {row.last_message && (
                        <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                          {row.last_message}
                        </span>
                      )}
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                        {!filterPinsStatus && (
                          <StatusBadge status={row.status} />
                        )}
                        <span className="text-[11px] text-muted-foreground">
                          {t("rowMeta", {
                            category: t(`category.${row.category}`),
                            count: Number(row.message_count),
                            hasHolder: holder ? "yes" : "no",
                            holder: holder ?? "",
                          })}
                        </span>
                      </span>
                    </button>
                  );
                })}
                {nextCursor && (
                  <div className="border-t border-border/40 p-3">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 w-full"
                      onClick={loadMore}
                      disabled={loadingMore}
                    >
                      {loadingMore ? t("loadingMore") : t("loadOlder")}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Thread */}
        <div
          data-skeleton-section="thread"
          className={cn(
            "flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card",
            openId === null && "hidden lg:flex",
          )}
        >
          {!openId ? (
            <EmptyState
              variant="inline"
              icon={MessageSquare}
              title={t("noneSelected")}
              description={t("noneSelectedHint")}
              className="my-auto"
            />
          ) : thread ? (
            // The thread wins over the skeleton. A reload of the ticket that
            // is already open (after a reply, a resolve, an assignment) used
            // to swap the whole pane for the skeleton, which unmounted the
            // reply box under the person typing in it and dropped focus to
            // <body>. The skeleton is only for a thread that has not arrived.
            <>
              <div className="shrink-0 border-b border-border/60 px-4 py-3">
                <Button
                  variant="ghost"
                  size="sm"
                  className="-ml-2 mb-1 h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground lg:hidden"
                  onClick={() => {
                    // The row they came from, if it is still in the list.
                    const from = openId;
                    resetSelection();
                    focusOn(from !== null ? `ticket-row-${from}` : null);
                  }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("back")}
                </Button>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* tabIndex -1: focusable by script, not a tab stop.
                          Opening a ticket lands here, so the subject is the
                          first thing read. */}
                      <h3
                        data-focus-id="thread-heading"
                        tabIndex={-1}
                        className={cn(
                          "truncate rounded-sm text-sm font-semibold text-foreground",
                          focus.ring,
                        )}
                      >
                        {thread.ticket.subject}
                      </h3>
                      <StatusBadge status={thread.ticket.status} />
                    </div>
                    {/* The requester's address is a link to their account.
                        It used to be plain text, so cross-referencing a ticket
                        against the account it came from meant copying the email,
                        switching to Users (which discards the open ticket),
                        pasting, and coming back. */}
                    {/* wrap-anywhere, not truncate. The requester's address
                        leads this line and the category and the opened-at
                        stamp follow it, so one clipped line threw away both of
                        the parts we wrote and kept only a fragment of the
                        address. */}
                    <p className="mt-0.5 wrap-anywhere text-xs text-muted-foreground">
                      {(thread.ticket.ownerId ?? openTicket?.owner_id) ? (
                        <AdminLink
                          href={`/admin?tab=users&user=${thread.ticket.ownerId ?? openTicket?.owner_id}`}
                          className="text-primary hover:underline"
                        >
                          {thread.ticket.ownerName ??
                            thread.ticket.ownerEmail ??
                            openTicket?.owner_email}
                        </AdminLink>
                      ) : (
                        thread.ticket.ownerEmail
                      )}
                      {", "}
                      {t(`category.${thread.ticket.category}`)}
                      {thread.ticket.createdAt
                        ? `, ${t("opened", { time: ago(thread.ticket.createdAt) })}`
                        : ""}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <span>
                        {assignedTo
                          ? assignedTo.mine
                            ? t("assignedYou")
                            : t("assignedTo", {
                                name: assignedTo.name ?? t("anotherStaff"),
                              })
                          : t("unassigned")}
                      </span>
                      {assignedTo?.mine ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                          data-focus-id="assign-toggle"
                          onClick={() => assign("none")}
                          disabled={assigning}
                        >
                          <UserMinus
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          {t("unassign")}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1.5 px-2 text-xs"
                          data-focus-id="assign-toggle"
                          onClick={() => assign("me")}
                          disabled={assigning}
                        >
                          <UserCheck
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          {t("assignToMe")}
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    {thread.ticket.status !== "resolved" && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 px-2.5 text-xs"
                        onClick={() => setStatus("resolved")}
                      >
                        <CheckCircle2
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        {t("resolve")}
                      </Button>
                    )}
                    {thread.ticket.status !== "closed" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() =>
                          confirm({
                            title: t("closeTitle"),
                            description: t("closeBody"),
                            confirmLabel: t("closeConfirm"),
                            onConfirm: () => setStatus("closed"),
                          })
                        }
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        {tCommon("close")}
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div
                ref={messagesRef}
                // role="log": a sent reply (or one arriving on refresh) is
                // appended here, and nothing announced it.
                role="log"
                aria-live="polite"
                aria-label={t("messagesLabel")}
                // The pane has no fixed height below lg, so the history needs
                // its own cap there or a long thread pushes the reply box off
                // the bottom of the phone screen.
                className="min-h-0 max-h-[60vh] flex-1 space-y-4 overflow-y-auto px-4 py-4 lg:max-h-none"
              >
                {thread.messages.map((m) => (
                  <div
                    key={m.id}
                    className={cn(
                      "flex flex-col gap-1",
                      m.isStaff ? "items-end" : "items-start",
                    )}
                  >
                    <span className="px-1 text-[11px] text-muted-foreground">
                      {m.isStaff
                        ? (m.authorName ?? t("staff"))
                        : (m.authorName ?? t("user"))}
                      {", "}
                      {ago(m.createdAt)}
                    </span>
                    {/* Tinted rather than a solid primary block: a saturated
                        fill behind a five-paragraph reply is hard to read, and
                        the alignment plus the author line already say who
                        wrote it. */}
                    <div
                      className={cn(
                        "max-w-[42rem] rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words",
                        m.isStaff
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

              {thread.ticket.status === "closed" ? (
                // Only the consequence, not the state: the Closed badge at the
                // top of this same pane already names it, and this line used
                // to open by repeating the word.
                <p className="shrink-0 border-t border-border/60 bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
                  {t("closedNotice")}
                </p>
              ) : (
                <form
                  onSubmit={sendReply}
                  className="shrink-0 border-t border-border/60 bg-muted/10 p-3"
                >
                  <Textarea
                    data-focus-id="reply"
                    value={reply}
                    maxLength={TICKET_MESSAGE_MAX}
                    onChange={(e) => {
                      const text = e.target.value;
                      setDrafts((d) => writeDraft(d, thread.ticket.id, text));
                    }}
                    placeholder={t("replyPlaceholder")}
                    aria-label={t("replyLabel")}
                    rows={3}
                    required
                    className="resize-none bg-background"
                  />
                  <div className="mt-2 flex items-center gap-2">
                    <Button
                      type="submit"
                      size="sm"
                      className="h-8 gap-1.5"
                      disabled={replying || reply.trim().length === 0}
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      {replying ? t("sending") : t("sendReply")}
                    </Button>
                    <span className="ml-auto font-mono text-[11px] tabular-nums text-muted-foreground">
                      {reply.length > 0
                        ? `${reply.length}/${TICKET_MESSAGE_MAX}`
                        : ""}
                    </span>
                  </div>
                </form>
              )}
            </>
          ) : threadLoading ? (
            // The thread's own shape: the subject bar the pane pins to the
            // top, then message blocks. A centred spinner was 60px of nothing
            // where a header and a transcript arrive, and on a phone (where
            // this pane is not the fixed 38rem it is on desktop) the pane grew
            // to several screens the moment the fetch landed.
            <SkeletonRegion label={t("loadingThread")}>
              <div className="flex flex-col gap-2 border-b border-border/60 px-4 py-3">
                <SkeletonBlock width="50%" height={20} />
                <SkeletonBlock width="66%" height={16} />
              </div>
              <div className="space-y-4 p-4">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className={cn("flex", i % 2 === 0 ? "" : "justify-end")}
                  >
                    <SkeletonBlock
                      width="100%"
                      height={64}
                      className="max-w-[85%] rounded-lg"
                    />
                  </div>
                ))}
              </div>
            </SkeletonRegion>
          ) : (
            <EmptyState
              variant="inline"
              icon={XCircle}
              title={t("threadErrorTitle")}
              description={t("threadErrorBody")}
              className="my-auto"
            />
          )}
        </div>
      </div>
      {confirmDialog}
    </div>
  );
}
