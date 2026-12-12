import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ROUTES } from "@/lib/config/client-constants";

/**
 * The title block of the standalone Alerts and Schedules pages. It needs no
 * data, so the page and its route-level loading state both render these and the
 * title never moves when the list arrives.
 *
 * H1 Tier B (CLAUDE.md): these are tools reached from inside the app, where the
 * title labels the surface rather than sells it.
 */
function DeveloperPageHeader({
  title,
  children,
}: {
  title: string;
  /** One quiet line under the title. */
  children: ReactNode;
}) {
  return (
    <header className="pb-1 pt-6 sm:pt-8">
      <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
        {title}
      </h1>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        {children}
      </p>
    </header>
  );
}

export function AlertsPageHeader() {
  const t = useTranslations("profileDeveloper");
  return (
    <DeveloperPageHeader title={t("alertsPage.title")}>
      {t.rich("alertsPage.intro", {
        link: (chunks) => (
          <Link
            href={`${ROUTES.PROFILE}?tab=notifications`}
            className="-my-1.5 inline-block rounded-sm py-1.5 text-primary underline-offset-4 hover:underline"
          >
            {chunks}
          </Link>
        ),
      })}
    </DeveloperPageHeader>
  );
}

export function SchedulesPageHeader() {
  const t = useTranslations("profileDeveloper");
  return (
    <DeveloperPageHeader title={t("schedulesPage.title")}>
      {t("schedulesPage.intro")}
    </DeveloperPageHeader>
  );
}
