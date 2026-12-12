import Link from "next/link";
import { useTranslations } from "next-intl";
import { ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { ROUTES } from "@/lib/config/client-constants";

export function BadgeEmptyState() {
  const t = useTranslations("badge");
  return (
    <EmptyState
      icon={ImageIcon}
      title={t("emptyTitle")}
      description={t("emptyBody")}
      action={
        <Button asChild size="sm">
          <Link href={ROUTES.DASHBOARD}>{t("emptyAction")}</Link>
        </Button>
      }
    />
  );
}
