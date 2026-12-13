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
      area="Contact"
      title={t("contact.errorTitle")}
      description={t("contact.errorDescription")}
      error={error}
      reset={reset}
      chrome="public"
    />
  );
}
