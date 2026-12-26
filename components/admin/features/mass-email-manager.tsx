"use client";

import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Eye,
  FileEdit,
  FileText,
  Loader2,
  Mail,
  MailCheck,
  MailOpen,
  RefreshCw,
  Send,
  Trash2,
  Users,
} from "lucide-react";
import { useState, useEffect, useId, useCallback } from "react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";

import { cn } from "@/lib/ui/utils";
import {
  API,
  APP_NAME,
  APP_URL,
  LOGO_URL,
} from "@/lib/config/client-constants";
import { getPaidPlans } from "@/lib/billing/catalog";
import {
  SaveConfirmationModal,
  type ChangeItem,
} from "@/components/shared/save-confirmation-modal";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  SkeletonRegion,
  AdminPanelHeader,
  EmptyState,
  RowListSkeleton,
  StatStrip,
  StatusPill,
  Toast,
  generateEmailPreviewHtml,
} from "@/components/admin/shared";
import type { ToastState } from "@/components/admin/types";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { supportEmail } from "@/lib/config/support-email";
import {
  CampaignTemplatePicker,
  type SavedTemplate,
} from "./campaign-template-picker";

export interface Broadcast {
  id: string;
  title: string;
  status: string;
  created_at: string;
  sent_at?: string;
  created_by_name?: string;
  sent_by_name?: string;
  segment_filter?: { segment?: string; preference_col?: string } | null;
  /** Delivery rows written so far, and what became of them. */
  recipients?: number;
  sent_count?: number;
  failed_count?: number;
  pending_count?: number;
  /** status, except 'sending' while a send or resend is being delivered. */
  state?: "draft" | "sending" | "sent";
}

/** The route's audience action: who a send started now would mail. */
export interface AudienceCounts {
  audience: number;
  newRecipients: number;
  failed: number;
  alreadySent: number;
  pending: number;
  toReach: number;
}

type BroadcastT = ReturnType<typeof useTranslations<"adminContent.broadcast">>;

const PLAN_NAMES: Record<string, string> = Object.fromEntries(
  getPaidPlans().map((p) => [p.id, p.name]),
);

const SEGMENTS = [
  "all",
  "premium",
  "free",
  ...Object.keys(PLAN_NAMES),
  "specific",
];

/** A segment's label, or undefined for one this build does not know. A plan is
 *  named after itself, in every language. */
function segmentLabel(t: BroadcastT, segment: string): string | undefined {
  if (segment in PLAN_NAMES) return PLAN_NAMES[segment];
  return SEGMENTS.includes(segment) ? t(`segments.${segment}`) : undefined;
}

/** The DB enum was rendered straight into the row with `capitalize`, so the
 *  column showed the column value rather than a label anyone chose. */
function statusLabel(t: BroadcastT, status: string): string {
  return status === "draft" || status === "sent"
    ? t(`statuses.${status}`)
    : status;
}

// "none" still sends no preference_col, but it is not "no filter": the server
// gates every audience except a single named address on Product Updates, the
// column a broadcast's Unsubscribe link turns off. The label used to read
// "everyone in segment", which is the bug it described.
export const CATEGORY_VALUES = [
  "none",
  "email_product_updates",
  "email_tips_guides",
  "email_scan_complete",
  "email_critical_findings",
  "email_regression_alert",
  "email_schedules",
  "email_security",
  "email_new_login",
  "email_team_invite",
  "email_team_changes",
];

/** A preference column's name, or the column itself for one not listed. */
function categoryName(t: BroadcastT, value: string): string {
  return CATEGORY_VALUES.includes(value) ? t(`categories.${value}`) : value;
}

/** Draft, sending or sent, with older servers' rows read by their status. */
export function broadcastPhase(msg: Broadcast): "draft" | "sending" | "sent" {
  if (msg.state === "sending") return "sending";
  return msg.status === "draft" ? "draft" : "sent";
}

/** Who a saved broadcast was written for, as the composer labelled it. */
export function audienceLabel(
  t: BroadcastT,
  filter: Broadcast["segment_filter"],
): string {
  const segment = filter?.segment || "all";
  const who = segment.startsWith("email:")
    ? segment.slice("email:".length)
    : (segmentLabel(t, segment) ?? t("segments.all"));
  const category = filter?.preference_col;
  if (!category) return who;
  return t("audienceOptIns", {
    audience: who,
    category: categoryName(t, category),
  });
}

/** What happened to a broadcast's mail, for its row in the list. */
export function deliverySummary(t: BroadcastT, msg: Broadcast): string | null {
  const phase = broadcastPhase(msg);
  if (phase === "draft") return null;
  const sent = Number(msg.sent_count ?? 0);
  const failed = Number(msg.failed_count ?? 0);
  if (phase === "sending") {
    return t("deliverySending", { sent: String(sent) });
  }
  return t("delivery", { sent, failed });
}

/**
 * What the Send and Resend confirms say, from the audience counts.
 *
 * The confirm used to name no number at all, and the Resend one said it would
 * mail everyone again, which a resend never did: it retries the deliveries
 * that failed and reaches anyone who joined the audience since. While the
 * counts load there is nothing to confirm, so no change rows are returned and
 * the confirm button stays disabled.
 */
export function sendConfirmCopy(
  t: BroadcastT,
  msg: Broadcast,
  counts: AudienceCounts | null | "error",
): { description: string; changes: ChangeItem[] } {
  const isDraft = broadcastPhase(msg) === "draft";
  const audience = audienceLabel(t, msg.segment_filter);
  if (counts === null) {
    return { description: t("counting"), changes: [] };
  }
  if (counts === "error") {
    return {
      description: t("countFailed", { title: msg.title }),
      changes: [
        {
          field: "status",
          label: t("statusLabel"),
          oldValue: isDraft ? t("statuses.draft") : t("statuses.sent"),
          newValue: isDraft ? t("statuses.sending") : t("statuses.resending"),
        },
      ],
    };
  }
  // Nothing to confirm, so nothing to press: the server refuses both of these
  // anyway, and saying why here beats an error after the click.
  if (counts.audience === 0) {
    return {
      description: t("nobody", { audience, title: msg.title }),
      changes: [],
    };
  }
  if (!isDraft && counts.toReach === 0) {
    return {
      description: t("nothingToResend", { title: msg.title }),
      changes: [],
    };
  }
  if (isDraft) {
    return {
      description: t("sendDesc", {
        count: counts.toReach,
        title: msg.title,
        audience,
      }),
      changes: [
        {
          field: "status",
          label: t("statusLabel"),
          oldValue: t("statuses.draft"),
          newValue: t("statuses.sending"),
        },
        {
          field: "recipients",
          label: t("recipientsLabel"),
          oldValue: t("noneYet"),
          newValue: t("recipientCount", { count: counts.toReach }),
        },
      ],
    };
  }
  return {
    description: t("resendDesc", {
      failed: counts.failed,
      newcomers: counts.newRecipients,
      already: counts.alreadySent,
      audience,
    }),
    changes: [
      {
        field: "failed",
        label: t("failedDeliveries"),
        oldValue: counts.failed,
        newValue: counts.failed > 0 ? t("retrying") : t("noneToRetry"),
      },
      {
        field: "new",
        label: t("joinedSince"),
        oldValue: counts.newRecipients,
        newValue: counts.newRecipients > 0 ? t("mailing") : t("nobodyNew"),
      },
      {
        field: "already",
        label: t("alreadyReceived"),
        oldValue: counts.alreadySent,
        newValue: t("skipped"),
      },
    ],
  };
}

/** The line under "Sends to:" saying which preference decides who gets it. */
export function audienceFilterNote(
  t: BroadcastT,
  segment: string,
  category: string,
): string {
  if (category !== "none") {
    return t("noteOptedIn", { category: categoryName(t, category) });
  }
  if (segment === "specific") return t("noteSpecific");
  return t("noteDefault");
}

export function MassEmailManager() {
  const t = useTranslations("adminContent.broadcast");
  const tCommon = useTranslations("adminShell.common");
  const fmt = useFormatters();
  const formatTimestamp = (iso: string) => fmt.dateTime(iso) ?? "";
  const [messages, setMessages] = useState<Broadcast[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Broadcast | null>(null);
  const [pendingSend, setPendingSend] = useState<Broadcast | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [segment, setSegment] = useState("all");
  const [specificEmail, setSpecificEmail] = useState("");
  const [category, setCategory] = useState("none");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [templates, setTemplates] = useState<SavedTemplate[]>([]);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateDescription, setTemplateDescription] = useState("");
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [pendingTemplateDelete, setPendingTemplateDelete] =
    useState<SavedTemplate | null>(null);
  const [historyFilter, setHistoryFilter] = useState<"all" | "draft" | "sent">(
    "all",
  );
  const [toast, setToast] = useState<ToastState | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  // The logo real mail carries. Only the server can read a custom LOGO_URL,
  // so the list response brings it; the client constant is the fallback.
  const [logoUrl, setLogoUrl] = useState<string>(LOGO_URL);
  // Broadcasts this tab just queued, and when. A resend reads as sent on the
  // server for the moment before its first recipients are claimed, and the
  // row must not offer "Send again" in that gap.
  const [queued, setQueued] = useState<Record<string, number>>({});
  const [confirmCounts, setConfirmCounts] = useState<
    AudienceCounts | null | "error"
  >(null);

  // Stable ids so each <label htmlFor> actually names its control. Without
  // them a screen reader reads four unnamed fields in a row, one of which
  // decides whether the blast goes to one person or every registered user.
  const subjectId = useId();
  const contentId = useId();
  const segmentId = useId();
  const specificEmailId = useId();
  const categoryId = useId();
  const templateNameId = useId();
  const templateDescriptionId = useId();

  // The mount effect below calls loadMessages, which sets no state before its
  // first await, so loading starts true and only a refresh turns it back on.
  const loadMessages = useCallback(async () => {
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "list", section: "broadcast" }),
      });
      // A failed list used to render as "No broadcasts yet", which on this
      // panel reads as "nothing was ever sent".
      if (!res.ok) {
        setListError(t("loadFailed"));
        return;
      }
      const data = await res.json();
      const rows: Broadcast[] = data.messages || [];
      setListError(null);
      setMessages(rows);
      if (typeof data.logoUrl === "string" && data.logoUrl) {
        setLogoUrl(data.logoUrl);
      }
      const now = Date.now();
      setQueued((prev) => {
        const next: Record<string, number> = {};
        for (const [id, at] of Object.entries(prev)) {
          const row = rows.find((m) => String(m.id) === id);
          if (now - at < 2500 || (row && broadcastPhase(row) === "sending")) {
            next[id] = at;
          }
        }
        return next;
      });
    } catch (err) {
      console.error("Error fetching messages:", err);
      setListError(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  async function fetchMessages() {
    setLoading(true);
    await loadMessages();
  }

  /**
   * Send the composed message to the admin's own address and nowhere else.
   *
   * The preview above renders the real shell in a sandboxed iframe, which is
   * the right thing for checking layout and the wrong thing for checking what
   * an actual mail client does with it. Until now the only way to find that
   * out was to send the broadcast for real.
   *
   * Sends the live composer state rather than a saved draft id, so a body
   * being iterated on does not have to be committed to the history first, and
   * writes nothing: no draft, no recipient rows, no entry in the list below.
   */
  async function handleTestSend() {
    if (!title || !content) return;
    setTesting(true);
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test",
          section: "broadcast",
          title,
          content,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({
          message: data.error || t("testFailed"),
          type: "error",
        });
        return;
      }
      setToast({
        message: data.sentTo
          ? t("testSentTo", { email: data.sentTo })
          : t("testSent"),
        type: "success",
      });
    } catch (err) {
      console.error("Error sending test:", err);
      setToast({ message: t("testFailed"), type: "error" });
    } finally {
      setTesting(false);
    }
  }

  /**
   * The admin-written templates, as opposed to the seven in
   * lib/email/campaigns.ts.
   *
   * Owned here rather than inside the picker so the picker stays
   * presentational: the composer is already the component that talks to this
   * route, and it is the one that has the subject and body a save is made of.
   */
  async function fetchTemplates() {
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "template_list", section: "broadcast" }),
      });
      const data = await res.json();
      setTemplates(data.templates || []);
    } catch (err) {
      console.error("Error fetching templates:", err);
    }
  }

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: loadMessages sets state only after its request resolves, not synchronously in this effect
    loadMessages();
    fetchTemplates();
  }, [loadMessages]);

  // While anything is being delivered the list refreshes itself, so a row
  // goes from Sending to its delivered and failed counts without a click.
  const anySending =
    Object.keys(queued).length > 0 ||
    messages.some((m) => broadcastPhase(m) === "sending");
  useEffect(() => {
    if (!anySending) return;
    const timer = setInterval(() => {
      loadMessages();
    }, 3000);
    return () => clearInterval(timer);
  }, [anySending, loadMessages]);

  // The numbers the Send and Resend confirms state, counted when one opens.
  const pendingSendId = pendingSend?.id ?? null;
  useEffect(() => {
    if (pendingSendId === null) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API.ADMIN}/features`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "audience",
            section: "broadcast",
            id: pendingSendId,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        setConfirmCounts(res.ok && data.counts ? data.counts : "error");
      } catch {
        if (!cancelled) setConfirmCounts("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingSendId]);

  function openSendConfirm(msg: Broadcast) {
    setConfirmCounts(null);
    setPendingSend(msg);
  }

  async function handleSaveTemplate() {
    if (!templateName.trim() || !title || !content) return;
    setSavingTemplate(true);
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "template_save",
          section: "broadcast",
          name: templateName,
          description: templateDescription,
          subject: title,
          content,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({
          message: data.error || t("templateSaveFailed"),
          type: "error",
        });
        return;
      }
      setSaveTemplateOpen(false);
      setTemplateName("");
      setTemplateDescription("");
      setToast({
        message: data.template?.created
          ? t("templateSaved", { name: data.template.name })
          : t("templateUpdated", {
              name: data.template?.name ?? templateName,
            }),
        type: "success",
      });
      fetchTemplates();
    } catch (err) {
      console.error("Error saving template:", err);
      setToast({ message: t("templateSaveFailed"), type: "error" });
    } finally {
      setSavingTemplate(false);
    }
  }

  async function handleDeleteTemplate(template: SavedTemplate) {
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "template_delete",
          section: "broadcast",
          id: template.id,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setToast({
          message: data.error || t("templateDeleteFailed"),
          type: "error",
        });
        return;
      }
      setToast({
        message: t("templateDeleted", { name: template.name }),
        type: "success",
      });
      fetchTemplates();
    } catch (err) {
      console.error("Error deleting template:", err);
      setToast({
        message: t("templateDeleteFailed"),
        type: "error",
      });
    } finally {
      setPendingTemplateDelete(null);
    }
  }

  async function handleCreate() {
    if (!title || !content) return;
    if (segment === "specific" && !specificEmail) return;
    setLoading(true);
    try {
      const segmentFilter: Record<string, string> =
        segment === "specific"
          ? { segment: `email:${specificEmail.trim().toLowerCase()}` }
          : { segment };
      if (category !== "none") {
        segmentFilter.preference_col = category;
      }

      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          section: "broadcast",
          title,
          content,
          message_type: "email",
          segment_filter: segmentFilter,
        }),
      });
      if (!res.ok) {
        // Never clear the composer on failure: the draft body is the only
        // copy of what the admin just wrote, and a silent no-op here used
        // to lose it with no warning at all.
        const data = await res.json().catch(() => ({}));
        setToast({
          message: data.error || t("draftFailed"),
          type: "error",
        });
        return;
      }
      setTitle("");
      setContent("");
      setSegment("all");
      setSpecificEmail("");
      setCategory("none");
      setToast({ message: t("draftSaved"), type: "success" });
      fetchMessages();
    } catch (err) {
      console.error("Error creating message:", err);
      setToast({
        message: t("draftFailed"),
        type: "error",
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleSend(id: string) {
    setSending(id);
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send", section: "broadcast", id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data.error || t("sendFailed") };
      }
      setQueued((prev) => ({ ...prev, [id]: Date.now() }));
      if (typeof data.recipients === "number") {
        setToast({
          message: t("sendingTo", { count: data.recipients }),
          type: "success",
        });
      }
      loadMessages();
      return { ok: true };
    } catch (err) {
      console.error("Error sending:", err);
      return { ok: false, error: t("sendFailed") };
    } finally {
      setSending(null);
    }
  }

  async function handleResend(id: string) {
    setSending(id);
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resend", section: "broadcast", id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || t("resendFailed"),
        };
      }
      setQueued((prev) => ({ ...prev, [id]: Date.now() }));
      if (
        typeof data.retried === "number" &&
        typeof data.newRecipients === "number"
      ) {
        setToast({
          message: t("retryingMailing", {
            failed: data.retried,
            newcomers: data.newRecipients,
          }),
          type: "success",
        });
      }
      loadMessages();
      return { ok: true };
    } catch (err) {
      console.error("Error resending:", err);
      return { ok: false, error: t("resendFailed") };
    } finally {
      setSending(null);
    }
  }

  async function handleDelete() {
    if (!pendingDelete) return { ok: false };
    setDeleting(pendingDelete.id);
    try {
      const res = await fetch(`${API.ADMIN}/features`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          section: "broadcast",
          id: pendingDelete.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || t("deleteFailed"),
        };
      }
      fetchMessages();
      setPendingDelete(null);
      return { ok: true };
    } catch (err) {
      console.error("Error deleting:", err);
      return { ok: false, error: t("deleteFailed") };
    } finally {
      setDeleting(null);
    }
  }

  const drafts = messages.filter((m) => broadcastPhase(m) === "draft");
  // Sending counts with sent: it has left the building.
  const sent = messages.filter((m) => broadcastPhase(m) !== "draft");
  const isFormValid =
    title && content && (segment !== "specific" || specificEmail.trim());
  const visibleMessages =
    historyFilter === "all"
      ? messages
      : historyFilter === "draft"
        ? drafts
        : sent;
  const sendConfirm = pendingSend
    ? sendConfirmCopy(t, pendingSend, confirmCounts)
    : null;

  return (
    <div className="space-y-4">
      {/* Stats */}
      <div data-skeleton-section="stats">
        <StatStrip
          items={[
            {
              label: t("totalBroadcasts"),
              icon: Mail,
              tone: "primary",
              value: messages.length,
              onClick: () => setHistoryFilter("all"),
              active: historyFilter === "all",
            },
            {
              label: t("drafts"),
              icon: FileText,
              tone: "orange",
              value: drafts.length,
              onClick: () => setHistoryFilter("draft"),
              active: historyFilter === "draft",
            },
            {
              label: t("statuses.sent"),
              icon: Send,
              tone: "success",
              value: sent.length,
              onClick: () => setHistoryFilter("sent"),
              active: historyFilter === "sent",
            },
            // A "Contributors" segment used to sit here: a new Set(...).size over
            // created_by_name, with no tone, nothing filtering on it and no
            // decision it could inform. Every other segment in this strip filters
            // the list below it.
          ]}
        />
      </div>

      {/* Compose */}
      <div
        data-skeleton-section="compose"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <AdminPanelHeader
          icon={Mail}
          title={t("composeTitle")}
          subtitle={t("composeSubtitle")}
        />
        <div className="p-4 sm:p-5 space-y-4">
          {/* The three fields under this are a subject, a blank textarea and a
              preference filter, and getting all three right by hand is how a
              broadcast ends up reaching people who opted out of exactly this
              kind of message. A template sets all three together. */}
          <CampaignTemplatePicker
            saved={templates}
            onDeleteSaved={setPendingTemplateDelete}
            onApply={(next) => {
              setTitle(next.title);
              setContent(next.content);
              // Only when the template declares one. A saved template has
              // no opinion about the audience filter, and replacing the
              // current choice with a default would quietly change who the
              // broadcast reaches.
              if (next.category) setCategory(next.category);
            }}
          />
          <div>
            <label
              htmlFor={subjectId}
              className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
            >
              {t("subject")}
            </label>
            <Input
              id={subjectId}
              placeholder={t("subjectPlaceholder", { app: APP_NAME })}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="h-10 bg-background/50 border-border/40 focus:border-foreground/35"
            />
          </div>

          <div>
            <label
              htmlFor={contentId}
              className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
            >
              {t("content")}
            </label>
            <Textarea
              id={contentId}
              placeholder={t("contentPlaceholder")}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="min-h-36 bg-background/50 border-border/40 focus:border-foreground/35 resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor={segmentId}
                className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
              >
                {t("recipientsLabel")}
              </label>
              <select
                id={segmentId}
                value={segment}
                onChange={(e) => setSegment(e.target.value)}
                // rounded-md: a select is a control, and every other one in
                // the admin panel is drawn on that rung of the radius ladder.
                className="w-full h-10 rounded-md border border-border/40 bg-background/50 px-3 py-2 text-sm text-foreground focus:outline-hidden"
              >
                {SEGMENTS.map((value) => (
                  <option key={value} value={value}>
                    {segmentLabel(t, value)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor={categoryId}
                className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
              >
                {t("categoryLabel")}
              </label>
              <select
                id={categoryId}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                // rounded-md: a select is a control, and every other one in
                // the admin panel is drawn on that rung of the radius ladder.
                className="w-full h-10 rounded-md border border-border/40 bg-background/50 px-3 py-2 text-sm text-foreground focus:outline-hidden"
              >
                {CATEGORY_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {categoryName(t, value)}
                  </option>
                ))}
              </select>
            </div>
            {/* After Category and across both columns. It sat between the two
                selects, so picking "Specific email" pushed Category from the
                right column to the next row, out from under the pointer. */}
            {segment === "specific" && (
              <div className="sm:col-span-2">
                <label
                  htmlFor={specificEmailId}
                  className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                >
                  {t("emailAddress")}
                </label>
                <Input
                  id={specificEmailId}
                  type="email"
                  placeholder="user@example.com"
                  value={specificEmail}
                  onChange={(e) => setSpecificEmail(e.target.value)}
                  className="h-10 bg-background/50 border-border/40 focus:border-foreground/35"
                />
              </div>
            )}
          </div>

          {/* The recipient readout escalates with the blast radius. It was
              the calm brand tint at every setting, so "All Users", which is
              every registered account and the one selection that cannot be
              taken back, was drawn exactly like sending to one address. */}
          <div
            className={cn(
              "flex items-start gap-2.5 rounded-lg border px-3.5 py-3",
              segment === "all"
                ? "border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10"
                : "border-primary/20 bg-primary/5",
            )}
          >
            {segment === "all" ? (
              <LeadingIcon
                icon={AlertTriangle}
                line="xs"
                className="text-[hsl(var(--warning))]"
              />
            ) : (
              <LeadingIcon icon={Users} line="xs" className="text-primary" />
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-foreground">
                {t("sendsTo", {
                  target:
                    segment === "specific"
                      ? specificEmail || t("noAddress")
                      : (segmentLabel(t, segment) ?? segment),
                })}
              </p>
              {segment === "all" && (
                <p className="text-xs text-[hsl(var(--warning))] mt-0.5">
                  {t("everyAccount")}
                </p>
              )}
              <p className="text-xs text-muted-foreground mt-0.5">
                {audienceFilterNote(t, segment, category)}
              </p>
            </div>
          </div>

          <div className="flex gap-3 pt-1">
            <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
              <DialogTrigger asChild>
                <Button
                  variant="outline"
                  className="gap-2 border-border/40"
                  disabled={!title && !content}
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  {t("preview")}
                </Button>
              </DialogTrigger>
              {/* An email body is rendered at its real width and no size rung
                  matches it, so the width stays a bare class. The ladder in
                  modal-grammar.ts is unprefixed for exactly this: tailwind-merge
                  only drops a conflicting class within the same modifier, so a
                  responsive rung could not be overridden by a plain width. */}
              <DialogContent variant="shell" className="max-w-5xl">
                <DialogHeader>
                  <DialogTitle>{t("previewTitle")}</DialogTitle>
                </DialogHeader>
                <DialogBody>
                  <iframe
                    srcDoc={generateEmailPreviewHtml({
                      title,
                      bodyHtml: content || `<p>${t("previewEmpty")}</p>`,
                      appName: APP_NAME,
                      appUrl: APP_URL,
                      logoSrc: logoUrl,
                      supportEmail: supportEmail(),
                      // Every broadcast recipient has an unsubscribe token, so
                      // the real message always carries this button. The preview
                      // used to omit it entirely, which is how an admin could
                      // sign off on a footer the recipient never sees. The href
                      // is the real page, unresolvable without a token, and the
                      // iframe is sandboxed so it is not clickable anyway.
                      unsubscribeUrl: `${APP_URL}/unsubscribe`,
                    })}
                    sandbox=""
                    // rounded-lg, the dialog's own rung: a child never gets a
                    // larger radius than the container it sits in.
                    className="w-full h-[700px] border border-border/50 rounded-lg"
                    title={t("previewTitle")}
                  />
                </DialogBody>
              </DialogContent>
            </Dialog>

            <Button
              variant="outline"
              className="gap-2 border-border/40"
              onClick={handleTestSend}
              disabled={testing || !title || !content}
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <MailCheck className="h-4 w-4" aria-hidden="true" />
              )}
              {t("sendTest")}
            </Button>

            <Dialog
              open={saveTemplateOpen}
              onOpenChange={(next) => {
                setSaveTemplateOpen(next);
                if (!next) {
                  setTemplateName("");
                  setTemplateDescription("");
                }
              }}
            >
              <DialogTrigger asChild>
                <Button
                  variant="outline"
                  className="gap-2 border-border/40"
                  disabled={!title || !content}
                >
                  <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
                  {t("saveAsTemplate")}
                </Button>
              </DialogTrigger>
              <DialogContent variant="shell" size="sm">
                <DialogHeader>
                  <DialogTitle>{t("saveAsTemplate")}</DialogTitle>
                </DialogHeader>
                <DialogBody className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    {t("saveTemplateHelp")}
                  </p>
                  <div>
                    <label
                      htmlFor={templateNameId}
                      className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                    >
                      {t("name")}
                    </label>
                    <Input
                      id={templateNameId}
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                      placeholder={t("templateNamePlaceholder")}
                      maxLength={120}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={templateDescriptionId}
                      className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                    >
                      {t("purpose")}
                    </label>
                    <Input
                      id={templateDescriptionId}
                      value={templateDescription}
                      onChange={(e) => setTemplateDescription(e.target.value)}
                      placeholder={t("purposePlaceholder")}
                      maxLength={300}
                    />
                  </div>
                </DialogBody>
                <DialogFooter>
                  <Button
                    variant="outline"
                    onClick={() => setSaveTemplateOpen(false)}
                    disabled={savingTemplate}
                  >
                    {tCommon("cancel")}
                  </Button>
                  <Button
                    onClick={handleSaveTemplate}
                    disabled={savingTemplate || !templateName.trim()}
                    className="gap-2"
                  >
                    {savingTemplate && (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    )}
                    {t("saveTemplate")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Button
              onClick={handleCreate}
              disabled={loading || !isFormValid}
              className="gap-2"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <FileEdit className="h-4 w-4" aria-hidden="true" />
              )}
              {t("saveDraft")}
            </Button>
          </div>
        </div>
      </div>

      {/* Broadcasts list */}
      <div
        data-skeleton-section="history"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <AdminPanelHeader
          icon={Send}
          title={t("listTitle")}
          // The subtitle used to reprint the strip 200px above it ("N total,
          // N drafts, N sent"), so the same three numbers appeared twice on
          // one screen. It says what the list does instead.
          subtitle={t("listSubtitle")}
          actions={
            <Button
              variant="outline"
              size="sm"
              className="h-9 px-3 gap-2 border-border/40 shrink-0"
              onClick={fetchMessages}
              disabled={loading}
              aria-label={t("refreshLabel")}
            >
              <RefreshCw
                className={cn("h-4 w-4", loading && "animate-spin")}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">{tCommon("refresh")}</span>
            </Button>
          }
        />

        {listError && (
          <div className="px-4 pt-4 sm:px-5">
            <InlineAlert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{listError}</span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8"
                  onClick={fetchMessages}
                  disabled={loading}
                >
                  {tCommon("retry")}
                </Button>
              </div>
            </InlineAlert>
          </div>
        )}
        {listError && messages.length === 0 ? null : loading &&
          messages.length === 0 ? (
          // A divided list of broadcast rows, each an icon tile beside a few
          // lines of text. DataTableSkeleton's table header bar and round
          // avatar belong to a shape this panel never renders.
          <SkeletonRegion label={t("loadingList")}>
            <RowListSkeleton rows={5} />
          </SkeletonRegion>
        ) : messages.length === 0 ? (
          <EmptyState
            icon={MailOpen}
            title={t("emptyTitle")}
            description={t("emptyBody")}
          />
        ) : visibleMessages.length === 0 ? (
          <EmptyState
            icon={MailOpen}
            title={t("emptyFiltered", { filter: historyFilter })}
            description={t("tryFilter")}
          />
        ) : (
          <div className="divide-y divide-border/40">
            {visibleMessages.map((msg) => {
              const phase = queued[msg.id] ? "sending" : broadcastPhase(msg);
              const isDraft = phase === "draft";
              const isSending = sending === msg.id || phase === "sending";
              const isDeleting = deleting === msg.id;
              const delivery = deliverySummary(t, msg);
              return (
                <div
                  key={msg.id}
                  className="group flex items-start gap-4 px-4 sm:px-5 py-4 hover:bg-muted/20 transition-colors"
                >
                  {/* Icon */}
                  <div
                    className={cn(
                      "p-2 rounded-lg shrink-0 mt-0.5",
                      isDraft
                        ? "bg-[hsl(var(--warning))]/10"
                        : "bg-[hsl(var(--success))]/10",
                    )}
                  >
                    {isDraft ? (
                      <FileEdit
                        className="h-4 w-4 text-[hsl(var(--warning))]"
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        className="h-4 w-4 text-[hsl(var(--success))]"
                        aria-hidden="true"
                      />
                    )}
                  </div>

                  {/* Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-medium text-foreground truncate">
                        {msg.title}
                      </p>
                      <StatusPill
                        tone={
                          isDraft ? "warn" : phase === "sending" ? "info" : "ok"
                        }
                      >
                        {phase === "sending"
                          ? t("statuses.sending")
                          : statusLabel(t, msg.status)}
                      </StatusPill>
                    </div>
                    {/* One timestamp format, from formatTimestamp. This row
                        used to print three: a date-only created stamp, a
                        date-plus-time sent stamp, and the delete modal's
                        locale-dependent toLocaleDateString, none of them
                        tabular. */}
                    <div className="flex items-center gap-3 mt-1 flex-wrap">
                      <span className="text-xs text-muted-foreground flex items-center gap-1 tabular-nums">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {formatTimestamp(msg.created_at)}
                      </span>
                      {msg.created_by_name && (
                        <span className="text-xs text-muted-foreground">
                          {t.rich("by", {
                            name: () => (
                              <span className="text-foreground font-medium">
                                {msg.created_by_name}
                              </span>
                            ),
                          })}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground flex items-center gap-1 min-w-0">
                        <Users
                          className="h-3 w-3 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {audienceLabel(t, msg.segment_filter)}
                        </span>
                      </span>
                      {phase === "sent" && msg.sent_at && (
                        <span className="text-xs text-muted-foreground flex items-center gap-1 tabular-nums">
                          <Send className="h-3 w-3" aria-hidden="true" />
                          {t("sentAt", {
                            date: formatTimestamp(msg.sent_at),
                          })}
                          {msg.sent_by_name && (
                            <span>
                              {t.rich("sentBy", {
                                name: () => (
                                  <span className="text-foreground font-medium">
                                    {msg.sent_by_name}
                                  </span>
                                ),
                              })}
                            </span>
                          )}
                        </span>
                      )}
                      {delivery && (
                        <span
                          className={cn(
                            "text-xs tabular-nums",
                            Number(msg.failed_count ?? 0) > 0 &&
                              phase === "sent"
                              ? "text-[hsl(var(--warning))]"
                              : "text-muted-foreground",
                          )}
                        >
                          {delivery}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Actions. The row's primary action stays visible at rest,
                      the way the support inbox's Resolve and Close do: the
                      whole cluster used to fade in on hover, so on a desktop
                      the only way to find out a draft could be sent was to
                      point at its row. Only Delete keeps the fade, and it
                      keeps the md: prefix because touch devices have no
                      hover, where an unprefixed opacity-0 would leave it
                      permanently invisible but still hit-testable. */}
                  <div className="flex items-center gap-2 shrink-0">
                    {isDraft ? (
                      <>
                        <Button
                          size="sm"
                          className="h-8 gap-1.5 px-3 text-xs"
                          onClick={() => openSendConfirm(msg)}
                          disabled={isSending || isDeleting}
                        >
                          {isSending ? (
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {t("sendNow")}
                        </Button>
                        {/* Deleting a draft is reversible in the sense that
                            nothing left the building; sending is not. This
                            button used to be the heavier of the two, an
                            outlined destructive control beside a plain filled
                            Send, which had the hierarchy exactly backwards. */}
                        <Button
                          size="sm"
                          variant="ghost"
                          className={cn(
                            "h-11 w-11 sm:h-8 sm:w-8 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10",
                            "md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 md:focus-visible:opacity-100 transition",
                          )}
                          onClick={() => setPendingDelete(msg)}
                          disabled={isSending || isDeleting}
                          title={t("deleteDraft")}
                          aria-label={t("deleteDraftLabel", {
                            title: msg.title,
                          })}
                        >
                          {isDeleting ? (
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Trash2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          )}
                        </Button>
                      </>
                    ) : (
                      // Resend mails people: the failed deliveries and anyone
                      // who joined since. With a RefreshCw glyph on a neutral
                      // outline it read as a reload button, which is the one
                      // thing it is not.
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 px-3 text-xs border-[hsl(var(--warning))]/30 text-[hsl(var(--warning))] hover:bg-[hsl(var(--warning))]/10 hover:text-[hsl(var(--warning))]"
                        onClick={() => openSendConfirm(msg)}
                        disabled={isSending}
                      >
                        {isSending ? (
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {t("sendAgain")}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Template Delete Confirmation */}
      <SaveConfirmationModal
        isOpen={!!pendingTemplateDelete}
        onClose={() => setPendingTemplateDelete(null)}
        onConfirm={async () => {
          if (pendingTemplateDelete) {
            await handleDeleteTemplate(pendingTemplateDelete);
          }
          return { ok: true };
        }}
        title={t("deleteTemplateTitle")}
        description={t("deleteTemplateBody")}
        changes={
          pendingTemplateDelete
            ? [
                {
                  field: "name",
                  label: t("template"),
                  oldValue: pendingTemplateDelete.name,
                  newValue: t("deleted"),
                },
                {
                  field: "subject",
                  label: t("subject"),
                  oldValue: pendingTemplateDelete.subject,
                  newValue: t("removed"),
                },
              ]
            : []
        }
        confirmText={tCommon("delete")}
        variant="destructive"
      />

      {/* Delete Confirmation Modal */}
      <SaveConfirmationModal
        isOpen={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={handleDelete}
        title={t("deleteTitle")}
        description={t("deleteBody")}
        changes={
          pendingDelete
            ? [
                {
                  field: "title",
                  label: t("subject"),
                  oldValue: pendingDelete.title,
                  newValue: t("deleted"),
                },
                {
                  field: "status",
                  label: tCommon("status"),
                  oldValue: statusLabel(t, pendingDelete.status),
                  newValue: t("deleted"),
                },
                {
                  field: "created_at",
                  label: t("created"),
                  // Was toLocaleDateString() with no locale, so this one date
                  // followed the browser while the row above it is pinned.
                  oldValue: formatTimestamp(pendingDelete.created_at),
                  newValue: t("removed"),
                },
              ]
            : []
        }
        loading={deleting === pendingDelete?.id}
        confirmText={tCommon("delete")}
        variant="destructive"
      />

      {/* Send / Resend Confirmation Modal */}
      <SaveConfirmationModal
        isOpen={!!pendingSend}
        onClose={() => setPendingSend(null)}
        onConfirm={async () => {
          if (!pendingSend) return { ok: false };
          const result =
            pendingSend.status === "draft"
              ? await handleSend(pendingSend.id)
              : await handleResend(pendingSend.id);
          if (result.ok) setPendingSend(null);
          return result;
        }}
        title={
          pendingSend?.status === "draft" ? t("sendTitle") : t("resendTitle")
        }
        description={sendConfirm?.description}
        changes={sendConfirm?.changes ?? []}
        loading={sending === pendingSend?.id}
        confirmText={
          pendingSend?.status === "draft"
            ? t("sendConfirm")
            : t("resendConfirm")
        }
        variant="destructive"
      />

      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}
    </div>
  );
}
