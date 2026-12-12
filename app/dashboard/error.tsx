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
  const t = useTranslations("dashboard");
  return (
    <RouteError
      area="Dashboard"
      title={t("routeErrorTitle")}
      description={t("routeErrorBody")}
      error={error}
      reset={reset}
    />
  );
}
