"use client";

import { InlineAlert } from "@/components/shared/inline-alert";
import { useTranslations } from "next-intl";

/**
 * Search on this page filters what was loaded, so a capped list has to say it
 * is capped or a host past the cap simply reads as never scanned.
 */
export function AssetsTruncatedNotice({
  scope,
  shown,
  totalHosts,
}: {
  scope: "mine" | "all";
  shown: number;
  totalHosts: number;
}) {
  const t = useTranslations("assets");
  return (
    <InlineAlert tone="info" live="off">
      {scope === "all"
        ? t("truncatedAll", { shown })
        : t("truncatedMine", { shown, total: totalHosts })}
    </InlineAlert>
  );
}
