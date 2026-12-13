import { useTranslations } from "next-intl";
import { Globe } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";

export function PublicScansEmptyState() {
  const t = useTranslations("publicScans");
  return (
    <EmptyState
      icon={Globe}
      title={t("emptyTitle")}
      description={t("emptyDescription")}
    />
  );
}
