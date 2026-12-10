import {
  CLOSED_TICKET_SLOT_HOURS,
  OPEN_TICKET_STATUSES,
  type TicketCategory,
  type TicketStatus,
} from "@/lib/support/ticket-constants";

/** One row of GET /support-tickets. */
export interface TicketListItem {
  id: number;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  created_at: string;
  last_message_at: string;
  message_count: number;
  /** True when this ticket was shared with the viewer by a teammate. */
  shared: boolean;
  shared_owner_name: string | null;
}

export interface ThreadMessage {
  id: number;
  isStaff: boolean;
  body: string;
  /** The language it was written in, when the thread crosses languages. */
  bodyLocale?: string | null;
  /** The same message in this reader's language, when it has one. */
  translation?: string | null;
  createdAt: string;
  authorName: string | null;
  /** The viewer authored this message. */
  mine: boolean;
}

export interface Thread {
  ticket: {
    id: number;
    subject: string;
    category: TicketCategory;
    status: TicketStatus;
    createdAt?: string;
  };
  messages: ThreadMessage[];
  viewerIsStaff: boolean;
  viewerIsOwner: boolean;
  /**
   * Whether this server can translate at all (an AI provider is set). False
   * hides the Translate button, which could only fail there.
   */
  translationAvailable?: boolean;
}

export const TICKET_TAB_IDS = ["open", "closed", "shared"] as const;
export type TicketTabId = (typeof TICKET_TAB_IDS)[number];

export const TICKET_TAB_LABELS: Record<TicketTabId, string> = {
  open: "Open",
  closed: "Resolved and closed",
  shared: "Shared with me",
};

/** The tab a ticket is listed under. */
export function ticketTab(
  t: Pick<TicketListItem, "shared" | "status">,
): TicketTabId {
  if (t.shared) return "shared";
  return OPEN_TICKET_STATUSES.includes(t.status) ? "open" : "closed";
}

export function tabCounts(
  tickets: readonly TicketListItem[],
): Record<TicketTabId, number> {
  const counts: Record<TicketTabId, number> = { open: 0, closed: 0, shared: 0 };
  for (const t of tickets) counts[ticketTab(t)] += 1;
  return counts;
}

/**
 * How many of the viewer's own tickets count toward the in-flight cap: every
 * open one, plus resolved or closed ones touched inside the slot window. The
 * server counts by updated_at; the list carries last_message_at, which only
 * differs for a status change with no message (a staff close), so the page
 * can read one short of the server and the server stays the authority.
 */
export function ticketsInFlight(
  tickets: readonly TicketListItem[],
  now: number,
): number {
  const windowMs = CLOSED_TICKET_SLOT_HOURS * 60 * 60 * 1000;
  return tickets.filter(
    (t) =>
      !t.shared &&
      (OPEN_TICKET_STATUSES.includes(t.status) ||
        now - Date.parse(t.last_message_at) < windowMs),
  ).length;
}

/** Status words are coloured by who owes the next move, not by severity. */
export const STATUS_WORD_TONE: Record<TicketStatus, string> = {
  open: "text-muted-foreground",
  awaiting_staff: "text-muted-foreground",
  awaiting_user: "text-primary",
  resolved: "text-[hsl(var(--success))]",
  closed: "text-muted-foreground",
};

/** What a screen reader hears once a status change has gone through. */
export const STATUS_ANNOUNCEMENT: Partial<Record<TicketStatus, string>> = {
  resolved: "Ticket marked resolved.",
  closed: "Ticket closed.",
  awaiting_staff: "Ticket reopened.",
};
