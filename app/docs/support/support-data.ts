import {
  CLOSED_TICKET_SLOT_HOURS,
  MAX_OPEN_TICKETS_PER_USER,
} from "@/lib/support/ticket-limits";
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS,
  TICKET_MESSAGE_MAX,
  TICKET_STATUSES,
  TICKET_STATUS_LABELS,
  TICKET_SUBJECT_MAX,
  type TicketStatus,
} from "@/lib/support/ticket-constants";

export { MAX_OPEN_TICKETS_PER_USER, CLOSED_TICKET_SLOT_HOURS };

/** Whose turn it is, and what the person who opened the ticket can do about it. */
const STATUS_NOTES: Record<TicketStatus, { turn: string; you: string }> = {
  open: {
    turn: "The team's. Nobody has replied yet.",
    you: "Add to it, or Mark resolved if you no longer need help.",
  },
  awaiting_staff: {
    turn: "The team's. You or a shared teammate replied last.",
    you: "Wait for the reply, or Mark resolved.",
  },
  awaiting_user: {
    turn: "Yours. The team replied last.",
    you: "Reply, or Mark resolved.",
  },
  resolved: {
    turn: "Nobody's. You or the team marked it done.",
    you: "Press Reopen, or reply, and it goes back to the team.",
  },
  closed: {
    turn: "Nobody's. It takes no more replies.",
    you: "Open a new ticket to continue. Close ticket asks first, because you cannot undo it.",
  },
};

export function statusRows() {
  return TICKET_STATUSES.map((status) => ({
    status: TICKET_STATUS_LABELS[status],
    turn: STATUS_NOTES[status].turn,
    you: STATUS_NOTES[status].you,
  }));
}

export const CATEGORY_LABELS = TICKET_CATEGORIES.map(
  (category) => TICKET_CATEGORY_LABELS[category],
);

export const LIMIT_ROWS = [
  {
    limit: "Tickets in flight per account",
    value: String(MAX_OPEN_TICKETS_PER_USER),
    happens: `Open ticket is refused until one frees up. A resolved or closed ticket keeps its slot for ${CLOSED_TICKET_SLOT_HOURS} hours, so opening and closing tickets in a loop cannot get round it.`,
  },
  {
    limit: "Subject length",
    value: `${TICKET_SUBJECT_MAX} characters`,
    happens: "The field stops accepting text.",
  },
  {
    limit: "Message length",
    value: `${TICKET_MESSAGE_MAX} characters`,
    happens: "The field stops accepting text.",
  },
];
