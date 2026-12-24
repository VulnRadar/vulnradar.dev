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
import { pluralize } from "@/lib/ui/plural";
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
import { formatTimestamp } from "@/components/admin/utils";
import type { ToastState } from "@/components/admin/types";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { PREFERENCE_COPY } from "@/lib/notifications/columns";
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

const SEGMENT_LABELS: Record<string, string> = {
  all: "All Users",
  premium: "All Premium Users",
  free: "Free Users",
  ...Object.fromEntries(getPaidPlans().map((p) => [p.id, p.name])),
  specific: "Specific Email",
};

/** The DB enum was rendered straight into the row with `capitalize`, so the
 *  column showed the column value rather than a label anyone chose. */
const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  sent: "Sent",
};

// "none" still sends no preference_col, but it is not "no filter": the server
// gates every audience except a single named address on Product Updates, the
// column a broadcast's Unsubscribe link turns off. The label used to read
// "everyone in segment", which is the bug it described.
const CATEGORY_OPTIONS: { value: string; label: string }[] = [
  { value: "none", label: "General announcement (Product Updates opt-ins)" },
  { value: "email_product_updates", label: "Product Updates" },
  { value: "email_tips_guides", label: "Tips & Guides" },
  { value: "email_scan_complete", label: "Scan Completed" },
  {
    value: "email_critical_findings",
    label: PREFERENCE_COPY.email_critical_findings.label,
  },
  {
    value: "email_regression_alert",
    label: PREFERENCE_COPY.email_regression_alert.label,
  },
  { value: "email_schedules", label: "Scheduled Scans" },
  { value: "email_security", label: "Security Alerts" },
  { value: "email_new_login", label: "Login Alerts" },
  { value: "email_team_invite", label: "Team Invites" },
  { value: "email_team_changes", label: "Team Changes" },
];

/** Draft, sending or sent, with older servers' rows read by their status. */
export function broadcastPhase(msg: Broadcast): "draft" | "sending" | "sent" {
  if (msg.state === "sending") return "sending";
  return msg.status === "draft" ? "draft" : "sent";
}

/** Who a saved broadcast was written for, as the composer labelled it. */
export function audienceLabel(filter: Broadcast["segment_filter"]): string {
  const segment = filter?.segment || "all";
  const who = segment.startsWith("email:")
    ? segment.slice("email:".length)
    : (SEGMENT_LABELS[segment] ?? SEGMENT_LABELS.all);
  const category = filter?.preference_col;
  if (!category) return who;
  const label = CATEGORY_OPTIONS.find((c) => c.value === category)?.label;
  return `${who}, ${label ?? category} opt-ins`;
}

/** What happened to a broadcast's mail, for its row in the list. */
export function deliverySummary(msg: Broadcast): string | null {
  const phase = broadcastPhase(msg);
  if (phase === "draft") return null;
  const sent = Number(msg.sent_count ?? 0);
  const failed = Number(msg.failed_count ?? 0);
  if (phase === "sending") {
    return `Sending: ${sent} delivered so far`;
  }
  const delivered =
    sent === 0
      ? "Delivered to nobody"
      : `Delivered to ${pluralize(sent, "recipient")}`;
  return failed > 0 ? `${delivered}, ${failed} failed` : delivered;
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
  msg: Broadcast,
  counts: AudienceCounts | null | "error",
): { description: string; changes: ChangeItem[] } {
  const isDraft = broadcastPhase(msg) === "draft";
  const audience = audienceLabel(msg.segment_filter);
  if (counts === null) {
    return { description: "Counting the recipients...", changes: [] };
  }
  if (counts === "error") {
    return {
      description: `Could not count the recipients of "${msg.title}". The server counts again before anything is sent, and refuses a send that would reach nobody.`,
      changes: [
        {
          field: "status",
          label: "Status",
          oldValue: isDraft ? "Draft" : "Sent",
          newValue: isDraft ? "Sending" : "Resending",
        },
      ],
    };
  }
  // Nothing to confirm, so nothing to press: the server refuses both of these
  // anyway, and saying why here beats an error after the click.
  if (counts.audience === 0) {
    return {
      description: `Nobody in this audience (${audience}) can receive "${msg.title}" right now: no verified, active account matches it and is opted in.`,
      changes: [],
    };
  }
  if (!isDraft && counts.toReach === 0) {
    return {
      description: `Nothing to resend: every delivery of "${msg.title}" succeeded and nobody has joined the audience since.`,
      changes: [],
    };
  }
  if (isDraft) {
    return {
      description: `This immediately emails ${pluralize(counts.toReach, "person", "people")} for "${msg.title}" (${audience}). It cannot be undone once sending starts.`,
      changes: [
        {
          field: "status",
          label: "Status",
          oldValue: "Draft",
          newValue: "Sending",
        },
        {
          field: "recipients",
          label: "Recipients",
          oldValue: "None yet",
          newValue: pluralize(counts.toReach, "recipient"),
        },
      ],
    };
  }
  return {
    description: `This retries ${pluralize(counts.failed, "failed delivery", "failed deliveries")} and mails ${pluralize(counts.newRecipients, "person", "people")} who joined the audience since (${audience}). The ${pluralize(counts.alreadySent, "recipient")} who already have it are not mailed again.`,
    changes: [
      {
        field: "failed",
        label: "Failed deliveries",
        oldValue: counts.failed,
        newValue: counts.failed > 0 ? "Retrying" : "None to retry",
      },
      {
        field: "new",
        label: "Joined since",
        oldValue: counts.newRecipients,
        newValue: counts.newRecipients > 0 ? "Mailing" : "Nobody new",
      },
      {
        field: "already",
        label: "Already received",
        oldValue: counts.alreadySent,
        newValue: "Skipped",
      },
    ],
  };
}

/** The line under "Sends to:" saying which preference decides who gets it. */
export function audienceFilterNote(segment: string, category: string): string {
  if (category !== "none") {
    const label = CATEGORY_OPTIONS.find((c) => c.value === category)?.label;
    return `Only users opted into ${label ?? category}.`;
  }
  if (segment === "specific") {
    return "Sent whatever this address's email preferences are. A disabled account is still skipped.";
  }
  return "Only users who have not turned off Product Updates.";
}

export function MassEmailManager() {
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
        setListError("Could not load broadcasts.");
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
      setListError("Could not load broadcasts.");
    } finally {
      setLoading(false);
    }
  }, []);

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
          message: data.error || "The test could not be sent.",
          type: "error",
        });
        return;
      }
      setToast({
        message: data.sentTo
          ? `Test sent to ${data.sentTo}. The subject is prefixed [TEST]; everything else is exactly what recipients get.`
          : "Test sent.",
        type: "success",
      });
    } catch (err) {
      console.error("Error sending test:", err);
      setToast({ message: "The test could not be sent.", type: "error" });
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
          message: data.error || "The template could not be saved.",
          type: "error",
        });
        return;
      }
      setSaveTemplateOpen(false);
      setTemplateName("");
      setTemplateDescription("");
      setToast({
        message: data.template?.created
          ? `Saved "${data.template.name}". It is in the template picker now.`
          : `Updated "${data.template?.name ?? templateName}".`,
        type: "success",
      });
      fetchTemplates();
    } catch (err) {
      console.error("Error saving template:", err);
      setToast({ message: "The template could not be saved.", type: "error" });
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
          message: data.error || "The template could not be deleted.",
          type: "error",
        });
        return;
      }
      setToast({ message: `Deleted "${template.name}".`, type: "success" });
      fetchTemplates();
    } catch (err) {
      console.error("Error deleting template:", err);
      setToast({
        message: "The template could not be deleted.",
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
          message: data.error || "Failed to save draft. Your text is intact.",
          type: "error",
        });
        return;
      }
      setTitle("");
      setContent("");
      setSegment("all");
      setSpecificEmail("");
      setCategory("none");
      setToast({ message: "Draft saved.", type: "success" });
      fetchMessages();
    } catch (err) {
      console.error("Error creating message:", err);
      setToast({
        message: "Failed to save draft. Your text is intact.",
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
        return { ok: false, error: data.error || "Failed to send broadcast" };
      }
      setQueued((prev) => ({ ...prev, [id]: Date.now() }));
      if (typeof data.recipients === "number") {
        setToast({
          message: `Sending to ${pluralize(data.recipients, "recipient")}.`,
          type: "success",
        });
      }
      loadMessages();
      return { ok: true };
    } catch (err) {
      console.error("Error sending:", err);
      return { ok: false, error: "Failed to send broadcast" };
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
          error: data.error || "Failed to resend broadcast",
        };
      }
      setQueued((prev) => ({ ...prev, [id]: Date.now() }));
      if (
        typeof data.retried === "number" &&
        typeof data.newRecipients === "number"
      ) {
        setToast({
          message: `Retrying ${pluralize(data.retried, "failed delivery", "failed deliveries")} and mailing ${pluralize(data.newRecipients, "new recipient")}.`,
          type: "success",
        });
      }
      loadMessages();
      return { ok: true };
    } catch (err) {
      console.error("Error resending:", err);
      return { ok: false, error: "Failed to resend broadcast" };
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
          error: data.error || "Failed to delete broadcast",
        };
      }
      fetchMessages();
      setPendingDelete(null);
      return { ok: true };
    } catch (err) {
      console.error("Error deleting:", err);
      return { ok: false, error: "Failed to delete broadcast" };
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
    ? sendConfirmCopy(pendingSend, confirmCounts)
    : null;

  return (
    <div className="space-y-4">
      {/* Stats */}
      <div data-skeleton-section="stats">
        <StatStrip
          items={[
            {
              label: "Total Broadcasts",
              icon: Mail,
              tone: "primary",
              value: messages.length,
              onClick: () => setHistoryFilter("all"),
              active: historyFilter === "all",
            },
            {
              label: "Drafts",
              icon: FileText,
              tone: "orange",
              value: drafts.length,
              onClick: () => setHistoryFilter("draft"),
              active: historyFilter === "draft",
            },
            {
              label: "Sent",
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
          title="Compose Broadcast"
          subtitle="Saving only stores a draft. Nothing reaches an inbox until you send it from the list below."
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
              Subject
            </label>
            <Input
              id={subjectId}
              placeholder={`e.g., Important update from ${APP_NAME}`}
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
              Content (HTML supported)
            </label>
            <Textarea
              id={contentId}
              placeholder="Write your email content here... HTML tags are supported."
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
                Recipients
              </label>
              <select
                id={segmentId}
                value={segment}
                onChange={(e) => setSegment(e.target.value)}
                // rounded-md: a select is a control, and every other one in
                // the admin panel is drawn on that rung of the radius ladder.
                className="w-full h-10 rounded-md border border-border/40 bg-background/50 px-3 py-2 text-sm text-foreground focus:outline-hidden"
              >
                {Object.entries(SEGMENT_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor={categoryId}
                className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
              >
                Category (opt-in filter)
              </label>
              <select
                id={categoryId}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                // rounded-md: a select is a control, and every other one in
                // the admin panel is drawn on that rung of the radius ladder.
                className="w-full h-10 rounded-md border border-border/40 bg-background/50 px-3 py-2 text-sm text-foreground focus:outline-hidden"
              >
                {CATEGORY_OPTIONS.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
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
                  Email Address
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
                Sends to:{" "}
                {segment === "specific"
                  ? specificEmail || "no address entered yet"
                  : SEGMENT_LABELS[segment]}
              </p>
              {segment === "all" && (
                <p className="text-xs text-[hsl(var(--warning))] mt-0.5">
                  Every verified, active account, free and paid.
                </p>
              )}
              <p className="text-xs text-muted-foreground mt-0.5">
                {audienceFilterNote(segment, category)}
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
                  Preview
                </Button>
              </DialogTrigger>
              {/* An email body is rendered at its real width and no size rung
                  matches it, so the width stays a bare class. The ladder in
                  modal-grammar.ts is unprefixed for exactly this: tailwind-merge
                  only drops a conflicting class within the same modifier, so a
                  responsive rung could not be overridden by a plain width. */}
              <DialogContent variant="shell" className="max-w-5xl">
                <DialogHeader>
                  <DialogTitle>Email Preview</DialogTitle>
                </DialogHeader>
                <DialogBody>
                  <iframe
                    srcDoc={generateEmailPreviewHtml({
                      title,
                      bodyHtml:
                        content || "<p>Email content will appear here...</p>",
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
                    title="Email Preview"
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
              Send test to me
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
                  Save as template
                </Button>
              </DialogTrigger>
              <DialogContent variant="shell" size="sm">
                <DialogHeader>
                  <DialogTitle>Save as template</DialogTitle>
                </DialogHeader>
                <DialogBody className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Keeps this subject and body as a starting point in the
                    template picker, for you and every other admin. Saving over
                    a name that already exists replaces it.
                  </p>
                  <div>
                    <label
                      htmlFor={templateNameId}
                      className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                    >
                      Name
                    </label>
                    <Input
                      id={templateNameId}
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                      placeholder="Monthly product update"
                      maxLength={120}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={templateDescriptionId}
                      className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block"
                    >
                      What it is for (optional)
                    </label>
                    <Input
                      id={templateDescriptionId}
                      value={templateDescription}
                      onChange={(e) => setTemplateDescription(e.target.value)}
                      placeholder="Shown under the name in the picker"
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
                    Cancel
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
                    Save template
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
              Save as Draft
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
          title="Broadcasts"
          // The subtitle used to reprint the strip 200px above it ("N total,
          // N drafts, N sent"), so the same three numbers appeared twice on
          // one screen. It says what the list does instead.
          subtitle="Sending is immediate and cannot be undone. A resend retries the deliveries that failed and reaches anyone who joined the audience since. Nobody gets it twice."
          actions={
            <Button
              variant="outline"
              size="sm"
              className="h-9 px-3 gap-2 border-border/40 shrink-0"
              onClick={fetchMessages}
              disabled={loading}
              aria-label="Refresh broadcasts"
            >
              <RefreshCw
                className={cn("h-4 w-4", loading && "animate-spin")}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Refresh</span>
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
                  Retry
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
          <SkeletonRegion label="Loading broadcasts">
            <RowListSkeleton rows={5} />
          </SkeletonRegion>
        ) : messages.length === 0 ? (
          <EmptyState
            icon={MailOpen}
            title="No broadcasts yet"
            description="Compose your first broadcast email above"
          />
        ) : visibleMessages.length === 0 ? (
          <EmptyState
            icon={MailOpen}
            title={`No ${historyFilter} broadcasts`}
            description="Try a different filter above."
          />
        ) : (
          <div className="divide-y divide-border/40">
            {visibleMessages.map((msg) => {
              const phase = queued[msg.id] ? "sending" : broadcastPhase(msg);
              const isDraft = phase === "draft";
              const isSending = sending === msg.id || phase === "sending";
              const isDeleting = deleting === msg.id;
              const delivery = deliverySummary(msg);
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
                          ? "Sending"
                          : (STATUS_LABELS[msg.status] ?? msg.status)}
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
                          by{" "}
                          <span className="text-foreground font-medium">
                            {msg.created_by_name}
                          </span>
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground flex items-center gap-1 min-w-0">
                        <Users
                          className="h-3 w-3 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {audienceLabel(msg.segment_filter)}
                        </span>
                      </span>
                      {phase === "sent" && msg.sent_at && (
                        <span className="text-xs text-muted-foreground flex items-center gap-1 tabular-nums">
                          <Send className="h-3 w-3" aria-hidden="true" />
                          Sent {formatTimestamp(msg.sent_at)}
                          {msg.sent_by_name && (
                            <span>
                              by{" "}
                              <span className="text-foreground font-medium">
                                {msg.sent_by_name}
                              </span>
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
                          Send now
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
                          title="Delete draft"
                          aria-label={`Delete draft: ${msg.title}`}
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
                        Send again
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
        title="Delete template"
        description="This removes the template from the picker for every admin. Broadcasts already written from it are untouched."
        changes={
          pendingTemplateDelete
            ? [
                {
                  field: "name",
                  label: "Template",
                  oldValue: pendingTemplateDelete.name,
                  newValue: "Deleted",
                },
                {
                  field: "subject",
                  label: "Subject",
                  oldValue: pendingTemplateDelete.subject,
                  newValue: "Removed",
                },
              ]
            : []
        }
        confirmText="Delete"
        variant="destructive"
      />

      {/* Delete Confirmation Modal */}
      <SaveConfirmationModal
        isOpen={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={handleDelete}
        title="Delete Broadcast"
        description="This will permanently delete this broadcast draft. This action cannot be undone."
        changes={
          pendingDelete
            ? [
                {
                  field: "title",
                  label: "Subject",
                  oldValue: pendingDelete.title,
                  newValue: "Deleted",
                },
                {
                  field: "status",
                  label: "Status",
                  oldValue:
                    STATUS_LABELS[pendingDelete.status] ?? pendingDelete.status,
                  newValue: "Deleted",
                },
                {
                  field: "created_at",
                  label: "Created",
                  // Was toLocaleDateString() with no locale, so this one date
                  // followed the browser while the row above it is pinned.
                  oldValue: formatTimestamp(pendingDelete.created_at),
                  newValue: "Removed",
                },
              ]
            : []
        }
        loading={deleting === pendingDelete?.id}
        confirmText="Delete"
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
          pendingSend?.status === "draft"
            ? "Send Broadcast"
            : "Resend Broadcast"
        }
        description={sendConfirm?.description}
        changes={sendConfirm?.changes ?? []}
        loading={sending === pendingSend?.id}
        confirmText={
          pendingSend?.status === "draft" ? "Send Now" : "Resend Now"
        }
        variant="destructive"
      />

      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}
    </div>
  );
}
