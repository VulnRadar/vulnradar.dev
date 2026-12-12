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
  const t = useTranslations("profile.errorBoundary");
  return (
    <RouteError
      area="Profile"
      title={t("title")}
      description={t("description")}
      error={error}
      reset={reset}
    />
  );
}
