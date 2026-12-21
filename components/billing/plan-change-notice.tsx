"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useAuth } from "@/components/providers/auth-provider";
import { InlineAlert } from "@/components/shared/inline-alert";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/config/client-constants";

function subscribeToStorage(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

/**
 * The notice the 4.0 plan changes owe every account before they apply: the
 * date, how much scan history the account's plan keeps from then on, and the
 * data export to take a copy first (owner pricing spec, item 6). /auth/me
 * sends planChangeNotice only during that period, so this renders nothing
 * before a date is set, after it passes, and with billing off. Dismissing it
 * hides it on this browser until the date changes.
 */
export function PlanChangeNotice({ className }: { className?: string }) {
  const { me } = useAuth();
  const t = useTranslations("billing");
  const format = useFormatter();
  const notice = me?.planChangeNotice ?? null;
  const storageKey = notice ? `plan-change-notice:${notice.effectiveDate}` : "";
  // Read from localStorage on the client only; the server render treats it as
  // dismissed, so nothing flashes in and out during hydration.
  const storedDismissed = useSyncExternalStore(
    subscribeToStorage,
    () => !!storageKey && localStorage.getItem(storageKey) === "1",
    () => true,
  );
  const [dismissed, setDismissed] = useState(false);

  if (!notice || storedDismissed || dismissed) return null;

  const date = format.dateTime(new Date(`${notice.effectiveDate}T00:00:00Z`), {
    dateStyle: "long",
    timeZone: "UTC",
  });
  const years = notice.historyRetentionDays / 365;

  return (
    <InlineAlert
      tone="info"
      live="off"
      className={className}
      title={t("planChange.title", { date })}
      onDismiss={() => {
        localStorage.setItem(storageKey, "1");
        setDismissed(true);
      }}
      actions={
        <>
          <Button asChild size="sm" variant="outline">
            <Link href={`${ROUTES.PROFILE}?tab=data`}>
              {t("planChange.export")}
            </Link>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href={ROUTES.PRICING}>{t("planChange.plans")}</Link>
          </Button>
        </>
      }
    >
      {years >= 1
        ? t("planChange.bodyYears", { count: Math.round(years), date })
        : t("planChange.bodyMonths", {
            count: Math.round(notice.historyRetentionDays / 30.4),
            date,
          })}
    </InlineAlert>
  );
}
