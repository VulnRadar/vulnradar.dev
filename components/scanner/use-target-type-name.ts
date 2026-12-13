"use client";

import { useTranslations } from "next-intl";
import { targetTypeKey, type TargetType } from "./target-type";

/** The name of a target type in the reader's language. */
export function useTargetTypeName() {
  const t = useTranslations("result");
  return (type: TargetType | null) =>
    type ? t(`targetType${targetTypeKey(type)}`) : t("targetTypeUnknown");
}
