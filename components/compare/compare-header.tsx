import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/shared/info-hint";

/** The page's title block, shared with its loading fallback so it cannot move. */
export function CompareHeader({
  actions,
  pending = false,
}: {
  actions?: ReactNode;
  /** A linked comparison is on its way: hold the menu button's place. */
  pending?: boolean;
}) {
  const t = useTranslations("compare");
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 max-w-2xl">
        <div className="flex items-center gap-2">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
            {t("title")}
          </h1>
          <InfoHint label={t("hintLabel")}>{t("hintBody")}</InfoHint>
        </div>
        <p className="text-muted-foreground mt-2 leading-relaxed">
          {t("subtitle")}
        </p>
      </div>
      {pending ? (
        <Button variant="outline" size="sm" className="h-8 gap-1.5" disabled>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          {t("menuTrigger")}
        </Button>
      ) : (
        actions
      )}
    </header>
  );
}
