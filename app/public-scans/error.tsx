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
  const t = useTranslations("publicScans");
  return (
    <RouteError
      area="PublicScans"
      title={t("errorTitle")}
      description={t("errorDescription")}
      error={error}
      reset={reset}
      chrome="public"
    />
  );
}
