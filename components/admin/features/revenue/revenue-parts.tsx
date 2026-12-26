"use client";

import { useId, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ExternalLink } from "lucide-react";
import { AdminLink } from "@/components/admin/shared";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { cn } from "@/lib/ui/utils";
import { accountHref, accountLabel } from "./revenue-format";
import type { RevenueAccount } from "./types";

/**
 * One panel of the Revenue page. A top-level panel is the plain card
 * (`rounded-xl border border-border bg-card`); the band under the title is
 * where the InfoHint goes, so the explanation a first-time reader wants is a
 * tap away and the title row stays one line.
 */
export function RevenuePanel({
  title,
  hint,
  aside,
  section,
  children,
}: {
  title: string;
  /** The data-skeleton-section name the loading placeholder uses for this
   *  panel, so the two can be compared section for section. */
  section?: string;
  /** Up to three sentences. Plain text and inline formatting only. */
  hint?: ReactNode;
  /** Short text on the right of the band, e.g. a count. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations("adminContent.revenue");
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      data-skeleton-section={section}
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex items-center gap-2 border-b border-border/50 bg-muted/30 px-4 py-3 sm:px-5">
        <h3 id={headingId} className="text-sm font-semibold text-foreground">
          {title}
        </h3>
        {hint && (
          <InfoHint label={t("about", { title })} size="lg" align="start">
            {hint}
          </InfoHint>
        )}
        {aside && (
          <div className="ml-auto text-xs text-muted-foreground">{aside}</div>
        )}
      </div>
      {children}
    </section>
  );
}

/**
 * A row in a Revenue list. Stacked below sm, side by side from sm up; min-w-0
 * on the text column so an email, which is one unbroken token, wraps instead
 * of widening the page.
 */
export function RevenueRow({
  tone,
  children,
}: {
  tone?: "crit";
  children: ReactNode;
}) {
  return (
    <li
      className={cn(
        "flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5",
        tone === "crit" && "bg-destructive/5",
      )}
    >
      {children}
    </li>
  );
}

export function RevenueList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-border/50">{children}</ul>;
}

/**
 * The account a row is about, linked to its Users record. A deleted account
 * has no record to open and is not a link: the ledger keeps the money and
 * drops who paid it.
 */
export function AccountCell({ account }: { account: Partial<RevenueAccount> }) {
  const t = useTranslations("adminContent.revenue");
  const label = accountLabel(t, account);
  const href = accountHref(account);
  const sub =
    account.name && account.email && account.userId !== null
      ? account.email
      : null;
  return (
    <div className="min-w-0">
      {href ? (
        <AdminLink
          href={href}
          className="-my-1 inline-block wrap-anywhere rounded-sm py-1 text-sm text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          {label}
        </AdminLink>
      ) : (
        <span
          className={cn(
            "text-sm",
            account.userId === null
              ? "text-muted-foreground"
              : "text-foreground",
          )}
        >
          {label}
        </span>
      )}
      {sub && (
        <div className="wrap-anywhere font-mono text-xs text-muted-foreground">
          {sub}
        </div>
      )}
    </div>
  );
}

/**
 * A section the route could not read. It names the section and says the rest
 * of the page is fine: an empty list over a failed query would read as good
 * news.
 */
export function SectionError({
  section,
}: {
  section:
    "attention" | "payments" | "renewals" | "planMix" | "mrrTrend" | "cash";
}) {
  const t = useTranslations("adminContent.revenue");
  return (
    <div className="p-4 sm:p-5">
      <InlineAlert
        tone="warning"
        live="off"
        title={t(`sectionError.title.${section}`)}
      >
        {t("sectionError.body")}
      </InlineAlert>
    </div>
  );
}

/** An external Stripe link. Renders nothing without a URL, so a caller can
 *  pass the result of stripeDashboardUrl straight in. */
export function StripeLink({
  href,
  children,
}: {
  href: string | null;
  children: ReactNode;
}) {
  const t = useTranslations("adminContent.revenue");
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="-my-1 inline-flex items-center gap-1 rounded-sm py-1 text-xs text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
      <ExternalLink className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">{t("opensInNewTab")}</span>
    </a>
  );
}
