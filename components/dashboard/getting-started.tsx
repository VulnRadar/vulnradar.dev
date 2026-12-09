"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { InlineAlert } from "@/components/shared/inline-alert";
import { inlineLinkClass } from "@/components/shared/inline-link";
import {
  refreshAuthCache,
  useAuth,
} from "@/components/providers/auth-provider";
import { API, ROUTES } from "@/lib/config/client-constants";

/** The ids lib/account/getting-started.ts answers with (that module reads the database, so it is not imported here). */
export type GettingStartedItemId =
  | "firstScan"
  | "verifiedDomain"
  | "watching"
  | "alertChannel"
  | "twoFactor"
  | "apiOrCi";

/**
 * The order the list is shown in. The server lists what the account holds in
 * its own order and leaves out the steps this deployment cannot offer; this
 * is the order a person is best walked through them.
 */
export const CHECKLIST_ORDER: readonly GettingStartedItemId[] = [
  "firstScan",
  "watching",
  "alertChannel",
  "twoFactor",
  "verifiedDomain",
  "apiOrCi",
];

/** Where each undone step lands: on the control that does it. */
export const CHECKLIST_LINKS: Record<GettingStartedItemId, string> = {
  firstScan: "#scan-url-input",
  watching: "#watched-sites",
  alertChannel: `${ROUTES.PROFILE}?tab=developer&dtab=webhooks`,
  twoFactor: `${ROUTES.PROFILE}?tab=security`,
  verifiedDomain: ROUTES.ATTACK_SURFACE,
  apiOrCi: ROUTES.DOCS_CI,
};

const COPY_KEYS = {
  firstScan: ["checklistFirstScanText", "checklistFirstScanLink"],
  watching: ["checklistWatchingText", "checklistWatchingLink"],
  alertChannel: ["checklistAlertChannelText", "checklistAlertChannelLink"],
  twoFactor: ["checklistTwoFactorText", "checklistTwoFactorLink"],
  verifiedDomain: [
    "checklistVerifiedDomainText",
    "checklistVerifiedDomainLink",
  ],
  apiOrCi: ["checklistApiOrCiText", "checklistApiOrCiLink"],
} as const satisfies Record<GettingStartedItemId, readonly [string, string]>;

interface ChecklistEntry {
  id: GettingStartedItemId;
  done: boolean;
}

/** The server's items in CHECKLIST_ORDER, with unknown ids dropped. */
export function orderChecklist(items: unknown): ChecklistEntry[] {
  if (!Array.isArray(items)) return [];
  const done = new Map<string, boolean>();
  for (const item of items) {
    if (item && typeof item === "object" && "id" in item) {
      done.set(String(item.id), (item as { done?: unknown }).done === true);
    }
  }
  return CHECKLIST_ORDER.filter((id) => done.has(id)).map((id) => ({
    id,
    done: done.get(id) === true,
  }));
}

async function fetchChecklist(): Promise<ChecklistEntry[] | null> {
  try {
    const res = await fetch(API.ACCOUNT_GETTING_STARTED);
    if (!res.ok) return null;
    return orderChecklist(((await res.json()) as { items?: unknown }).items);
  } catch {
    return null;
  }
}

/** Hides or shows the list on every device: Dismiss here, the switch in Profile. */
export async function setChecklistDismissed(
  dismissed: boolean,
): Promise<boolean> {
  try {
    const res = await fetch(API.ACCOUNT_UI_STATE, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ checklistDismissed: dismissed }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * The first steps worth taking, read from what the account already holds and
 * shown until it is dismissed. Each undone step is one line with what it gets
 * you and a link to the control that does it.
 */
export function GettingStarted() {
  const t = useTranslations("dashboard");
  const { me } = useAuth();
  const signedIn = Boolean(me?.userId);
  const hiddenByAccount = me?.uiState?.checklistDismissed === true;
  const [entries, setEntries] = useState<ChecklistEntry[] | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!signedIn || hiddenByAccount) return;
    let cancelled = false;
    fetchChecklist().then((list) => {
      if (!cancelled) setEntries(list);
    });
    return () => {
      cancelled = true;
    };
  }, [signedIn, hiddenByAccount]);

  if (!signedIn || hiddenByAccount || hidden) return null;
  if (entries === null || entries.length === 0) return null;

  const total = entries.length;
  const undone = entries.filter((e) => !e.done);
  const done = total - undone.length;

  async function dismiss() {
    setHidden(true);
    if (await setChecklistDismissed(true)) refreshAuthCache();
    else setHidden(false);
  }

  const dismissButton = (
    <Button
      variant="ghost"
      size="sm"
      className="h-8 shrink-0"
      onClick={() => void dismiss()}
    >
      {t("checklistDismiss")}
    </Button>
  );

  if (undone.length === 0) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2">
        <p className="text-sm text-muted-foreground">{t("checklistAllDone")}</p>
        {dismissButton}
      </div>
    );
  }

  return (
    <section
      aria-labelledby="getting-started-title"
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2
          id="getting-started-title"
          className="text-base font-semibold tracking-tight text-foreground"
        >
          {t("checklistTitle")}
        </h2>
        {dismissButton}
      </div>
      <div className="mt-1 flex items-center gap-3">
        <p className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {t("checklistProgress", { done, total })}
        </p>
        <div
          role="progressbar"
          aria-label={t("checklistProgress", { done, total })}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          className="h-1.5 max-w-48 flex-1 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${(done / total) * 100}%` }}
          />
        </div>
      </div>
      <ol className="mt-3 flex flex-col gap-1.5 text-sm text-muted-foreground">
        {undone.map((entry, i) => {
          const [text, link] = COPY_KEYS[entry.id];
          return (
            <li key={entry.id} className="flex gap-3">
              <span className="shrink-0 font-mono text-xs leading-6 text-muted-foreground">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="min-w-0">
                {t(text)}{" "}
                <a href={CHECKLIST_LINKS[entry.id]} className={inlineLinkClass}>
                  {t(link)}
                </a>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * Profile's way back to the list after Dismiss. It applies at once and flips
 * straight back, so it does not confirm.
 */
export function GettingStartedSwitch() {
  const { me } = useAuth();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const shown = me?.uiState?.checklistDismissed !== true;

  async function toggle(show: boolean) {
    setBusy(true);
    setFailed(false);
    const ok = await setChecklistDismissed(!show);
    if (ok) refreshAuthCache();
    else setFailed(true);
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
        <Label
          htmlFor="getting-started-switch"
          className="text-sm font-medium text-foreground"
        >
          Show the getting-started list on the dashboard
        </Label>
        <Switch
          id="getting-started-switch"
          checked={shown}
          disabled={busy || !me?.userId}
          onCheckedChange={toggle}
        />
      </div>
      {failed && (
        <InlineAlert>That did not save. Try again in a moment.</InlineAlert>
      )}
    </div>
  );
}
