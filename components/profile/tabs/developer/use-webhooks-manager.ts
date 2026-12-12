"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/providers/auth-provider";
import { useConfirm } from "@/components/shared/use-confirm";
import { useToast } from "@/components/ui/use-toast";
import { API, ROUTES } from "@/lib/config/client-constants";
import { useAssignableTeams } from "@/lib/hooks/use-assignable-teams";
import { eventsForNewWebhook } from "@/lib/webhooks/events";
import { getConfirmCopy } from "./confirm-copy";
import { statusReason } from "./failure-reason";
import type { ConfirmAction, WebhookDelivery } from "./types";
import type {
  WebhookEditDraft,
  WebhookListItem,
  WebhooksSectionProps,
} from "./webhooks-section";

function listFrom(data: unknown): WebhookListItem[] {
  if (Array.isArray(data)) return data as WebhookListItem[];
  const list = (data as { webhooks?: unknown } | null)?.webhooks;
  return Array.isArray(list) ? (list as WebhookListItem[]) : [];
}

/**
 * Everything the Alerts page's webhooks panel does: the list, the add form, the
 * switch, test, edit, rotate, team assignment, the delivery log and the
 * confirmations. It used to live in the Profile developer tab, which handed the
 * results to the panel through a long list of props; the page now owns the
 * request, and the panel gets the same props from here.
 *
 * Feedback is a toast, since the page has no banner. A destructive action
 * confirms through `useConfirm`, and its handler throws on failure so the
 * dialog stays open with the reason.
 */
export function useWebhooksManager() {
  const t = useTranslations("profileDeveloper");
  const router = useRouter();
  const { me } = useAuth();
  const { toast } = useToast();
  const teams = useAssignableTeams();
  const { confirm, confirmDialog } = useConfirm();

  const [webhooks, setWebhooks] = useState<WebhookListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookName, setWebhookName] = useState("");
  // null until a box is touched: the default then follows the pasted address.
  const [webhookEvents, setWebhookEvents] = useState<string[] | null>(null);
  const [addingWebhook, setAddingWebhook] = useState(false);
  const [testingWebhookId, setTestingWebhookId] = useState<number | null>(null);
  // Shown once, right after creation or a rotation, then discarded: the server
  // never returns it again.
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [togglingWebhookId, setTogglingWebhookId] = useState<number | null>(
    null,
  );
  const [rotatingWebhookId, setRotatingWebhookId] = useState<number | null>(
    null,
  );
  const [assigningTeamId, setAssigningTeamId] = useState<number | null>(null);

  // Which webhook's delivery log is open and what it holds. Fetched on demand:
  // most visits are not about debugging a webhook, and the log is up to 50 rows.
  const [openDeliveriesId, setOpenDeliveriesId] = useState<number | null>(null);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [deliveriesError, setDeliveriesError] = useState<string | null>(null);
  // Bumped by every open and close, so an answer for a log that is no longer
  // the one on screen is dropped instead of shown under another webhook.
  const deliveriesTicket = useRef(0);

  const load = useCallback(async () => {
    try {
      const res = await fetch(API.WEBHOOKS);
      if (res.status === 401) {
        router.push(ROUTES.LOGIN);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setWebhooks(listFrom(await res.json()));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the request resolves, not synchronously in this effect
    void load();
  }, [load]);

  const teamName = (teamId: number) =>
    teams.all.find((team) => team.id === teamId)?.name ??
    t("webhooksMgr.thatTeam");

  async function handleAddWebhook() {
    setAddingWebhook(true);
    try {
      const res = await fetch(API.WEBHOOKS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: webhookUrl,
          name: webhookName || t("webhooks.defaultName"),
          type: "auto",
          events: eventsForNewWebhook(webhookEvents, webhookUrl),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        // `secret` is only ever present on this create response: pulled out so
        // it never lingers in the list state, only in the one-time reveal.
        const { secret, ...record } = data;
        setWebhooks((prev) => [record, ...prev]);
        setNewSecret(secret ?? null);
        setWebhookUrl("");
        setWebhookName("");
        setWebhookEvents(null);
        toast({
          variant: "success",
          title: t("webhooksMgr.added"),
          description: t("webhooksMgr.addedBody", { type: String(data.type) }),
        });
      } else {
        toast({
          variant: "error",
          title: t("webhooksMgr.addFailed"),
          description:
            statusReason(res.status, t) ?? t("webhooksMgr.addFailedBody"),
        });
      }
    } catch {
      toast({
        variant: "error",
        title: t("webhooksMgr.addFailed"),
        description: t("webhooksMgr.unreachable"),
      });
    }
    setAddingWebhook(false);
  }

  async function handleTestWebhook(id: number) {
    setTestingWebhookId(id);
    try {
      const res = await fetch(API.WEBHOOKS, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        toast({
          variant: "success",
          title: t("webhooksMgr.testSent"),
          description: t("webhooksMgr.testSentBody"),
        });
      } else {
        toast({
          variant: "error",
          title: t("webhooksMgr.testFailed"),
          description:
            statusReason(res.status, t) ?? t("webhooksMgr.testFailedBody"),
        });
      }
    } catch {
      toast({
        variant: "error",
        title: t("webhooksMgr.testFailed"),
        description: t("webhooksMgr.unreachable"),
      });
    }
    setTestingWebhookId(null);
  }

  async function handleToggleWebhookActive(id: number, nextActive: boolean) {
    setTogglingWebhookId(id);
    try {
      const res = await fetch(API.WEBHOOK(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: nextActive }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          variant: "error",
          title: t("webhooksMgr.changeFailed"),
          description:
            statusReason(res.status, t) ?? t("webhooksMgr.changeFailedBody"),
        });
        return;
      }
      // The same PATCH cleared the failure streak and the system pause mark,
      // so the row takes them from the answer instead of keeping a stale
      // "failing" notice on a webhook that was just switched back on.
      setWebhooks((prev) =>
        prev.map((w) =>
          w.id === id
            ? {
                ...w,
                active: data.active,
                consecutive_failures: data.consecutive_failures ?? 0,
                paused_by_system: data.paused_by_system ?? false,
              }
            : w,
        ),
      );
      toast({
        variant: "info",
        title: nextActive ? t("webhooksMgr.resumed") : t("webhooksMgr.paused"),
      });
    } catch {
      toast({
        variant: "error",
        title: t("webhooksMgr.changeFailed"),
        description: t("webhooksMgr.unreachable"),
      });
    } finally {
      setTogglingWebhookId(null);
    }
  }

  /** Hand a webhook to a team, or take it back. `null` unassigns, which is the
   *  one value PATCH accepts without checking the caller's teams. */
  async function handleAssignWebhookTeam(
    id: number,
    teamId: number | null,
  ): Promise<string | null> {
    const name =
      webhooks.find((w) => w.id === id)?.name ?? t("webhooksMgr.thatWebhook");
    setAssigningTeamId(id);
    try {
      const res = await fetch(API.WEBHOOK(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId }),
      });
      const data = await res.json();
      if (!res.ok) {
        return statusReason(res.status, t) ?? t("webhooksMgr.teamFailed");
      }
      setWebhooks((prev) =>
        prev.map((w) =>
          w.id === id ? { ...w, team_id: data.team_id ?? null } : w,
        ),
      );
      toast({
        variant: "success",
        title:
          teamId === null
            ? t("webhooksMgr.personalAgain", { name })
            : t("webhooksMgr.postsForTeam", { name, team: teamName(teamId) }),
        description:
          teamId === null
            ? t("webhooksMgr.personalAgainBody")
            : t("webhooksMgr.postsForTeamBody"),
      });
      return null;
    } catch {
      return t("webhooksMgr.teamFailed");
    } finally {
      setAssigningTeamId(null);
    }
  }

  async function handleToggleDeliveries(id: number) {
    const ticket = ++deliveriesTicket.current;
    if (openDeliveriesId === id) {
      setOpenDeliveriesId(null);
      setLoadingDeliveries(false);
      return;
    }
    setOpenDeliveriesId(id);
    setDeliveries([]);
    setDeliveriesError(null);
    setLoadingDeliveries(true);
    // Opening A and then B quickly leaves two requests in flight, and the one
    // that answers last wins whatever it was for. Only the newest may write.
    const current = () => ticket === deliveriesTicket.current;
    try {
      const res = await fetch(API.WEBHOOK_DELIVERIES(id));
      const data = await res.json();
      if (!current()) return;
      if (!res.ok) {
        setDeliveriesError(
          statusReason(res.status, t) ?? t("webhooksMgr.deliveriesFailed"),
        );
        return;
      }
      setDeliveries(Array.isArray(data.deliveries) ? data.deliveries : []);
    } catch {
      if (current()) setDeliveriesError(t("webhooksMgr.deliveriesFailed"));
    } finally {
      if (current()) setLoadingDeliveries(false);
    }
  }

  /** The edit dialog's save. Returns the reason on failure so the dialog can
   *  show it where the person is looking. */
  async function handleSaveWebhookEdit(
    id: number,
    draft: WebhookEditDraft,
  ): Promise<string | null> {
    try {
      const res = await fetch(API.WEBHOOK(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: draft.name || t("webhooks.defaultName"),
          ...(draft.events !== undefined && { events: draft.events }),
          ...(draft.url !== undefined && { url: draft.url, type: "auto" }),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        return statusReason(res.status, t) ?? t("webhooksMgr.updateFailed");
      }
      setWebhooks((prev) =>
        prev.map((w) => (w.id === id ? { ...w, ...data } : w)),
      );
      toast({ variant: "success", title: t("webhooksMgr.updated") });
      return null;
    } catch {
      return t("webhooksMgr.updateFailed");
    }
  }

  function failWith(res: Response, fallback: string): never {
    throw new Error(statusReason(res.status, t) ?? fallback);
  }

  async function handleDeleteWebhook(id: number, name: string) {
    let res: Response;
    try {
      res = await fetch(API.WEBHOOKS, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
    } catch {
      throw new Error(t("webhooksMgr.deleteFailed"));
    }
    if (!res.ok) failWith(res, t("webhooksMgr.deleteFailed"));
    setWebhooks((prev) => prev.filter((w) => w.id !== id));
    toast({
      variant: "success",
      title: t("webhooksMgr.deleted", { name }),
    });
  }

  async function handleRotateWebhookSecret(id: number) {
    setRotatingWebhookId(id);
    try {
      const res = await fetch(API.WEBHOOK_ROTATE_SECRET(id), {
        method: "POST",
      });
      if (!res.ok) {
        failWith(res, t("webhooksMgr.rotateFailed"));
      }
      const data = await res.json();
      // Same one-time reveal the create response uses. The plaintext secret is
      // never kept in the list: the column holds ciphertext.
      setNewSecret(data.secret ?? null);
      toast({
        variant: "success",
        title: t("webhooksMgr.secretRotated"),
        description: t("webhooksMgr.secretRotatedBody"),
      });
    } catch (error) {
      throw error instanceof Error
        ? error
        : new Error(t("webhooksMgr.rotateFailed"));
    } finally {
      setRotatingWebhookId(null);
    }
  }

  const requestConfirm = (action: ConfirmAction) => {
    const copy = getConfirmCopy(action, t);
    confirm({
      title: copy.title,
      description: copy.description,
      confirmLabel: copy.confirmLabel,
      danger: copy.destructive,
      onConfirm: () => {
        if (action.kind === "delete-webhook") {
          return handleDeleteWebhook(action.id, action.label);
        }
        if (action.kind === "rotate-webhook-secret") {
          return handleRotateWebhookSecret(action.id);
        }
      },
    });
  };

  const sectionProps: WebhooksSectionProps = {
    webhooks,
    webhookEvents,
    onWebhookEventsChange: setWebhookEvents,
    loadFailed,
    onRetryLoad: () => void load(),
    webhookName,
    onWebhookNameChange: setWebhookName,
    webhookUrl,
    onWebhookUrlChange: setWebhookUrl,
    addingWebhook,
    onAddWebhook: handleAddWebhook,
    testingWebhookId,
    onTestWebhook: handleTestWebhook,
    onRequestConfirm: requestConfirm,
    newlyCreatedWebhookSecret: newSecret,
    onDismissNewWebhookSecret: () => setNewSecret(null),
    togglingWebhookId,
    onToggleWebhookActive: handleToggleWebhookActive,
    onSaveWebhookEdit: handleSaveWebhookEdit,
    rotatingWebhookId,
    onRotateWebhookSecret: (webhook) =>
      requestConfirm({
        kind: "rotate-webhook-secret",
        id: webhook.id,
        label: webhook.name,
      }),
    openDeliveriesId,
    onToggleDeliveries: handleToggleDeliveries,
    deliveries,
    loadingDeliveries,
    deliveriesError,
    currentUserId: me?.userId ?? null,
    teams,
    assigningTeamWebhookId: assigningTeamId,
    onAssignWebhookTeam: handleAssignWebhookTeam,
  };

  return { loading, count: webhooks.length, sectionProps, confirmDialog };
}
