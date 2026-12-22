"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  refreshAuthCache,
  useAuth,
} from "@/components/providers/auth-provider";
import { useDashboardSeed } from "@/components/dashboard/dashboard-seed";
import { API, ROUTES } from "@/lib/config/client-constants";
import { tourSession } from "@/lib/tour/tour-session";
import { cn } from "@/lib/ui/utils";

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
  alertChannel: ROUTES.ALERTS,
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

/**
 * The dashboard tour is the one row the server does not report: whether it was
 * taken lives in users.ui_state, which /auth/me already carries. It is offered
 * here, inline, instead of by a card that floated under the header.
 */
const TOUR_ROW = "dashboardTour";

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

export async function fetchChecklist(): Promise<ChecklistEntry[] | null> {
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
 * shown until it is dismissed. Each step is a row: a tick, what it gets you and
 * the control that does it. Done steps stay, ticked, so the bar counts them.
 */
export function GettingStarted({
  initial,
}: {
  /** The list when the page already fetched it with its own data. */
  initial?: Awaited<ReturnType<typeof fetchChecklist>>;
}) {
  const t = useTranslations("dashboard");
  const { me } = useAuth();
  // Before /auth/me answers, the server's copy says what it will.
  const seed = useDashboardSeed();
  const signedIn = Boolean(me?.userId || seed);
  const uiState = me ? me.uiState : seed?.uiState;
  const hiddenByAccount = uiState?.checklistDismissed === true;
  const [entries, setEntries] = useState<ChecklistEntry[] | null>(
    initial ?? null,
  );
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!signedIn || hiddenByAccount || initial !== undefined) return;
    let cancelled = false;
    fetchChecklist().then((list) => {
      if (!cancelled) setEntries(list);
    });
    return () => {
      cancelled = true;
    };
  }, [signedIn, hiddenByAccount, initial]);

  if (!signedIn || hiddenByAccount || hidden) return null;
  if (entries === null || entries.length === 0) return null;

  // Answered either way: a person who ended the tour has said no already.
  const tourTaken = uiState?.tours?.dashboard !== undefined;
  const rows: { id: GettingStartedItemId | typeof TOUR_ROW; done: boolean }[] =
    [...entries, { id: TOUR_ROW, done: tourTaken }];
  const total = rows.length;
  const done = rows.filter((row) => row.done).length;

  async function dismiss() {
    setHidden(true);
    if (await setChecklistDismissed(true)) refreshAuthCache();
    else setHidden(false);
  }

  const dismissButton = (
    <Button
      variant="ghost"
      size="sm"
      className="h-11 shrink-0 sm:h-8"
      data-primary-action
      onClick={() => void dismiss()}
    >
      {t("checklistDismiss")}
    </Button>
  );

  if (done === total) {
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
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex items-center justify-between gap-3 px-4 pt-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <h2
            id="getting-started-title"
            className="text-base font-semibold tracking-tight text-foreground"
          >
            {t("checklistTitle")}
          </h2>
          <p className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {t("checklistProgress", { done, total })}
          </p>
        </div>
        {dismissButton}
      </div>
      <div className="px-4 pb-3 pt-1 sm:px-5">
        <div
          role="progressbar"
          aria-label={t("checklistProgress", { done, total })}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${(done / total) * 100}%` }}
          />
        </div>
      </div>
      <ol className="flex flex-col">
        {rows.map((row) => {
          const [text, link] =
            row.id === TOUR_ROW
              ? (["checklistTourText", "checklistTourLink"] as const)
              : COPY_KEYS[row.id];
          return (
            <li
              key={row.id}
              data-done={row.done ? "true" : "false"}
              className="flex items-center gap-3 border-t border-border/50 px-4 py-3 sm:px-5"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                  row.done
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border",
                )}
              >
                {row.done && <Check className="h-3 w-3" />}
              </span>
              <p
                className={cn(
                  "min-w-0 flex-1 text-sm",
                  row.done ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {row.done && (
                  <span className="sr-only">{t("checklistDoneLabel")} </span>
                )}
                {t(text)}
              </p>
              {!row.done &&
                (row.id === TOUR_ROW ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-11 shrink-0 sm:h-8"
                    data-primary-action
                    onClick={() => tourSession.request("dashboard")}
                  >
                    {t(link)}
                  </Button>
                ) : (
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="h-11 shrink-0 sm:h-8"
                    data-primary-action
                  >
                    <a href={CHECKLIST_LINKS[row.id]}>{t(link)}</a>
                  </Button>
                ))}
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
  const t = useTranslations("dashboard");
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
          {t("checklistShowSwitch")}
        </Label>
        <Switch
          id="getting-started-switch"
          checked={shown}
          disabled={busy || !me?.userId}
          onCheckedChange={toggle}
        />
      </div>
      {failed && <InlineAlert>{t("checklistSaveFailed")}</InlineAlert>}
    </div>
  );
}
