"use client";

import { useTranslations } from "next-intl";
import { RouteError } from "@/components/shared/route-error";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("profileDeveloper");
  return (
    <RouteError
      area="Alerts"
      title={t("alertsPage.errorTitle")}
      description={t("alertsPage.errorBody")}
      error={error}
      reset={reset}
    />
  );
}
