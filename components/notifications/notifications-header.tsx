import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { InfoHint } from "@/components/shared/info-hint";

/**
 * The title block of /notifications. It needs no data except the summary line
 * and the buttons, so the route's loading state renders it too, with neither,
 * and the title never moves when the list arrives. H1 Tier B (CLAUDE.md).
 */
export function NotificationsHeader({
  summary,
  children,
}: {
  summary: ReactNode;
  children?: ReactNode;
}) {
  const t = useTranslations("notifications");
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 pb-4 pt-6 sm:pt-8">
      <div className="min-w-0 max-sm:basis-full sm:flex-1">
        <div className="flex items-center gap-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-balance text-foreground sm:text-2xl">
            {t("title")}
          </h1>
          <InfoHint label={t("page.hintLabel")} side="bottom" align="start">
            {t("page.hint")}
          </InfoHint>
        </div>
        <p className="mt-1.5 max-w-[68ch] text-sm text-muted-foreground">
          {summary}
        </p>
      </div>
      {children}
    </header>
  );
}
