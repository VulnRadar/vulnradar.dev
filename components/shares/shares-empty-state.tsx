import Link from "next/link";
import { Share2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";

export function SharesEmptyState() {
  const t = useTranslations("shares");
  return (
    <EmptyState
      icon={Share2}
      title={t("emptyTitle")}
      description={t("emptyBody")}
      action={
        <Button asChild size="sm">
          <Link href="/history">{t("emptyAction")}</Link>
        </Button>
      }
    />
  );
}
