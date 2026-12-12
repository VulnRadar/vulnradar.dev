"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ROUTES } from "@/lib/config/client-constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";

/** What a repo scan looks at: the keys of the words, in the order they read. */
export const SCAN_LOOKS_AT = [
  "tagSecrets",
  "tagSql",
  "tagCommand",
  "looksAi",
] as const;

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-center justify-between gap-3 border-t border-border/50 py-1 text-[13.5px] first:border-t-0">
      <span className="py-2">{label}</span>
      {children}
    </li>
  );
}

const linkClass = cn(
  "-mr-2 rounded-sm px-2 py-2 text-[13.5px] font-medium text-primary hover:underline",
  focus.ring,
);

/**
 * The right rail of /repos: which GitHub account the page reads, how many of
 * its repositories are selected, and what a scan looks at. It is the same
 * information the old Edit selection button and the not-connected hero were
 * spread over, in one place that is on screen the whole time.
 */
export function ReposRail({
  username,
  selectedCount,
  onChangeSelection,
}: {
  username?: string;
  selectedCount: number;
  onChangeSelection: () => void;
}) {
  const t = useTranslations("repos");
  return (
    <aside
      data-skeleton-section="rail"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="px-4 py-4 sm:px-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("railGithub")}
        </h2>
        <div className="mt-3 flex items-center gap-3">
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary"
          >
            {(username ?? "?").slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="m-0 truncate text-sm font-semibold text-foreground">
              {username ?? t("railAccount")}
            </p>
            <p className="m-0 text-xs text-muted-foreground">
              {t("railAccess")}
            </p>
          </div>
          <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-[hsl(var(--success))]">
            {t("railConnected")}
          </span>
        </div>
        <ul className="m-0 mt-3 list-none p-0">
          <Row label={t("railSelected", { count: selectedCount })}>
            <button
              type="button"
              onClick={onChangeSelection}
              className={linkClass}
            >
              {t("railChange")}
            </button>
          </Row>
          <Row label={t("railDisconnect")}>
            <Link href={`${ROUTES.PROFILE}?tab=social`} className={linkClass}>
              {t("railSocial")}
            </Link>
          </Row>
        </ul>
      </div>
      <div className="border-t border-border px-4 py-4 sm:px-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("railLooksAt")}
        </h2>
        <ul className="m-0 mt-2 list-none p-0">
          {SCAN_LOOKS_AT.map((item) => (
            <li
              key={item}
              className="border-t border-border/50 py-2.5 text-[13.5px] first:border-t-0"
            >
              {t(item)}
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
