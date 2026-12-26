import { useTranslations } from "next-intl";
import { FileText, MailCheck, ShieldOff } from "lucide-react";
import { SkeletonGhost } from "@/components/shared/skeleton";
import { StatStripSkeleton } from "@/components/shared/stat-strip";
import { StatusPill } from "@/components/admin/shared";

// The pills every account has; backup codes only come with 2FA.
const PILLS = [
  [ShieldOff, "no2fa"],
  [MailCheck, "emailVerified"],
  [FileText, "tosAccepted"],
] as const;

/** The strip and the security row, inside the account card's padding. */
export function AccountStatsBones() {
  const t = useTranslations("adminPeople");
  return (
    <>
      <div data-skeleton-section="stats" className="mt-5">
        <StatStripSkeleton
          items={["scans", "apiKeys", "sessions", "joined"].map((id) => ({
            label: t(`users.card.${id}`),
          }))}
        />
      </div>
      <div
        data-skeleton-section="security"
        className="mt-4 border-t border-border/50 pt-4"
      >
        <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {t("users.card.security")}
        </p>
        <div className="flex flex-wrap gap-2">
          {PILLS.map(([Icon, id]) => (
            <SkeletonGhost key={id} className="rounded-full">
              <StatusPill
                tone="neutral"
                icon={Icon}
                className="px-3 py-1.5 text-xs"
              >
                {t(`users.card.${id}`)}
              </StatusPill>
            </SkeletonGhost>
          ))}
        </div>
      </div>
    </>
  );
}
