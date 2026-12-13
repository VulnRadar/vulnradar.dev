"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TURNSTILE_ENABLED } from "@/lib/config/client-constants";
import { TurnstileWidget } from "@/components/shared/turnstile-widget";
import { InlineAlert } from "@/components/shared/inline-alert";
import { EditDialog } from "@/components/shared/edit-dialog";
import {
  CLOSED_TICKET_SLOT_HOURS,
  MAX_OPEN_TICKETS_PER_USER,
  TICKET_CATEGORIES,
  TICKET_SUBJECT_MAX,
  TICKET_MESSAGE_MAX,
  type TicketCategory,
} from "@/lib/support/ticket-constants";
import {
  EMPTY_TICKET_DRAFT,
  createTicket,
  newTicketCanSave,
  newTicketDirty,
  type NewTicketDraft,
} from "@/components/support/ticket-dialog-logic";

/** Mono 11px counter beside a field, "32 / 200". */
function Counter({ value, max }: { value: number; max: number }) {
  const fmt = useFormatters();
  return (
    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
      {fmt.number(value)} / {fmt.number(max)}
    </span>
  );
}

/**
 * Opening a ticket. Mounted only while it is open, so every opening starts
 * with empty fields and a fresh captcha widget.
 *
 * `inFlight` is how many of the viewer's tickets count toward the cap, when
 * the caller knows (the contact page does not load the list). At the cap the
 * dialog says so up front and holds Open ticket closed: the server would
 * refuse it anyway, and finding that out after typing a message is the worse
 * way round.
 */
export function NewTicketDialog({
  onClose,
  onCreated,
  inFlight,
}: {
  onClose: () => void;
  onCreated: (id: number) => void;
  inFlight?: number;
}) {
  const t = useTranslations("support");
  const [draft, setDraft] = useState<NewTicketDraft>(EMPTY_TICKET_DRAFT);
  const patch = (next: Partial<NewTicketDraft>) =>
    setDraft((prev) => ({ ...prev, ...next }));
  const atLimit =
    inFlight !== undefined && inFlight >= MAX_OPEN_TICKETS_PER_USER;

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="md"
      title={t("newTicket.title")}
      description={t("newTicket.description")}
      saveLabel={t("newTicket.save")}
      savingLabel={t("newTicket.saving")}
      dirty={newTicketDirty(draft)}
      canSave={!atLimit && newTicketCanSave(draft, TURNSTILE_ENABLED)}
      onSave={async () => {
        const result = await createTicket(draft, TURNSTILE_ENABLED);
        if (!result.ok) return result.error ?? t("newTicket.failed");
        onCreated(result.id);
      }}
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <Label htmlFor="ticket-subject">{t("newTicket.subject")}</Label>
            <Counter value={draft.subject.length} max={TICKET_SUBJECT_MAX} />
          </div>
          <Input
            id="ticket-subject"
            value={draft.subject}
            maxLength={TICKET_SUBJECT_MAX}
            onChange={(e) => patch({ subject: e.target.value })}
            placeholder={t("newTicket.subjectPlaceholder")}
            autoFocus
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ticket-category">{t("newTicket.category")}</Label>
          <select
            id="ticket-category"
            value={draft.category}
            onChange={(e) =>
              patch({ category: e.target.value as TicketCategory })
            }
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-base shadow-sm focus-visible:outline-hidden focus-visible:border-foreground/35 md:text-sm"
          >
            {TICKET_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`ticketCategory.${c}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ticket-message">{t("newTicket.message")}</Label>
          <Textarea
            id="ticket-message"
            value={draft.message}
            maxLength={TICKET_MESSAGE_MAX}
            onChange={(e) => patch({ message: e.target.value })}
            placeholder={t("newTicket.messagePlaceholder")}
            aria-describedby="ticket-message-hint"
            rows={5}
            required
          />
          <div className="flex items-baseline justify-between gap-3">
            <p
              id="ticket-message-hint"
              className="text-xs text-muted-foreground"
            >
              {t("newTicket.hint")}
            </p>
            <Counter value={draft.message.length} max={TICKET_MESSAGE_MAX} />
          </div>
        </div>
        {inFlight !== undefined &&
          (atLimit ? (
            <InlineAlert tone="warning" live="off">
              {t("newTicket.atLimit", {
                count: inFlight,
                max: MAX_OPEN_TICKETS_PER_USER,
              })}
            </InlineAlert>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("newTicket.inFlight", {
                count: inFlight,
                max: MAX_OPEN_TICKETS_PER_USER,
                hours: CLOSED_TICKET_SLOT_HOURS,
              })}
            </p>
          ))}
        {/* The widget is 300px wide and the body is narrower than that on the
            smallest phones; scrolling beats cutting it off. Plain
            justify-center would push half the overflow past the left edge,
            where no scroll reaches it, so the centring is the safe kind. */}
        <div className="flex max-w-full justify-center-safe overflow-x-auto sm:justify-start">
          <TurnstileWidget
            onVerify={(token) => patch({ turnstileToken: token })}
            onExpire={() => patch({ turnstileToken: null })}
            className="cf-turnstile"
          />
        </div>
      </div>
    </EditDialog>
  );
}
