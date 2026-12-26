import { useTranslations } from "next-intl";
import { scanStatusPill } from "@/components/admin/scans/scan-status";
import { isFailureKind } from "@/lib/scanner/failure-kinds";

/** scanStatusPill with its label in the reader's language. */
export function useScanStatusPill() {
  const t = useTranslations("adminActivity");
  return (scan: Parameters<typeof scanStatusPill>[0]) => {
    const pill = scanStatusPill(scan);
    const { status, failure_kind: kind } = scan;
    switch (status) {
      case "pending":
      case "running":
      case "completed":
        return { ...pill, label: t(`status.${status}`) };
      case "failed":
        return {
          ...pill,
          label: isFailureKind(kind)
            ? t(`failureKinds.${kind}`)
            : t("status.failed"),
        };
      default:
        return pill;
    }
  };
}
