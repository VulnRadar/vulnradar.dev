"use client";

import { useTranslations } from "next-intl";
import { InfoHint } from "@/components/shared/info-hint";
import { extractCheckId } from "@/lib/scanner/check-id";

/**
 * The prefix lib/scanner/version-check-schema.ts reserves for checks an admin
 * added to this server. Written out here because that module imports zod, and
 * a finding row should not pull a schema library into the browser; a test
 * keeps the two equal.
 */
export const INSTANCE_CHECK_FINDING_PREFIX = "instance-";

export function isInstanceCheckFinding(findingId: string): boolean {
  return extractCheckId(findingId).startsWith(INSTANCE_CHECK_FINDING_PREFIX);
}

/**
 * "Added by this server" on a finding from an instance check, so nobody reads
 * it as one of VulnRadar's built-in checks.
 *
 * `hint` is for the finding page, where a popover can be opened. A results row
 * is itself a button, so it carries the sentence as a title instead.
 */
export function InstanceCheckLabel({
  findingId,
  hint = false,
}: {
  findingId: string;
  hint?: boolean;
}) {
  const t = useTranslations("result");
  if (!isInstanceCheckFinding(findingId)) return null;
  return (
    <>
      <span
        title={hint ? undefined : t("instanceCheckHint")}
        className="inline-flex items-center rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
      >
        {t("instanceCheckLabel")}
      </span>
      {hint && (
        <InfoHint label={t("instanceCheckLabel")} size="md">
          {t("instanceCheckHint")}
        </InfoHint>
      )}
    </>
  );
}
