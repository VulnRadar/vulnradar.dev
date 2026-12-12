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
  const t = useTranslations("shares");
  return (
    <RouteError
      area="Shares"
      title={t("errorTitle")}
      description={t("errorBody")}
      error={error}
      reset={reset}
    />
  );
}
