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
  const t = useTranslations("support");
  return (
    <RouteError
      area="Support"
      title={t("supportError.title")}
      description={t("supportError.description")}
      error={error}
      reset={reset}
    />
  );
}
