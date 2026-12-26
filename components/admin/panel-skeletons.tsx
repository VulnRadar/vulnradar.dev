import { InfoHint } from "@/components/shared/info-hint";
import { RevenuePanels } from "@/components/admin/features/revenue/revenue-panels";
import { useAdminSeed } from "@/components/admin/admin-seed";
import { cn } from "@/lib/ui/utils";
import {
  SKELETON_BLANK,
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";
import { StatStripSkeleton } from "@/components/shared/stat-strip";
import {
  CardBones,
  FactGridBones,
  PanelHeaderBones,
} from "@/components/admin/shared/skeleton-parts";
import { useTranslations } from "next-intl";

/**
 * Loading pictures for the admin panels that draw their own, kept apart from
 * the panels so app/admin/page.tsx can use them as the code-split fallback
 * without importing the panel. A panel's fallback and its own loading branch
 * are the same component, which is what stops the load sequence from being
 * two different shapes before the content lands.
 *
 * Each draws the regions the loaded panel stacks, with the data-skeleton-section
 * names the loaded markup carries, in the same order.
 */

/**
 * The three cards the loaded panel stacks: the status card (fact grid, the
 * schedule sentence, the Back up now button), the local backups list and the
 * off-site targets card. The targets card draws its own header and one row
 * while it loads, which is what is reserved here, so the chain from this
 * placeholder to the finished panel does not change shape.
 */
export function BackupSkeleton() {
  const t = useTranslations("adminShell");
  return (
    <SkeletonRegion label={t("loading.backup")}>
      <div className="space-y-6">
        <CardBones section="status">
          <PanelHeaderBones actionWidth={104} />
          <div className="space-y-5 p-4 sm:p-5">
            <div className="space-y-2.5">
              <FactGridBones facts={3} />
              <SkeletonBlock width="60%" height={16} />
            </div>
            <SkeletonBlock width={128} height={36} />
          </div>
        </CardBones>
        <CardBones section="local">
          <PanelHeaderBones actionWidth={0} />
          <div className="divide-y divide-border/40">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5"
              >
                <SkeletonBlock width="40%" height={16} />
                <SkeletonBlock width={128} height={16} />
              </div>
            ))}
          </div>
        </CardBones>
        <CardBones section="targets">
          <PanelHeaderBones actionWidth={104} />
          <div className="p-4 sm:p-5">
            <SkeletonBlock width="100%" height={56} />
          </div>
        </CardBones>
      </div>
    </SkeletonRegion>
  );
}

/**
 * The status card as it is when nothing is wrong: header, the four facts
 * (Running, Latest, cosign, tar), the release notes link and the Update now
 * button. The job card, the unsupported note and the behind alert only exist
 * for some installs, so they are not reserved.
 */
export function UpdaterSkeleton() {
  const t = useTranslations("adminShell");
  return (
    <SkeletonRegion label={t("loading.updater")}>
      <div className="space-y-6">
        <CardBones section="status">
          <PanelHeaderBones actionWidth={104} />
          <div className="space-y-5 p-4 sm:p-5">
            <FactGridBones facts={4} className="grid-cols-2 sm:grid-cols-4" />
            <SkeletonBlock width={128} height={20} />
            <div className="pt-1">
              <SkeletonBlock width={128} height={36} />
            </div>
          </div>
        </CardBones>
      </div>
    </SkeletonRegion>
  );
}

/**
 * Four stat cards, then the Site Notifications panel with its header and the
 * tall rows (variant tile, title, chip row, two-line message, id line, the
 * three row buttons).
 */
export function NotificationsSkeleton() {
  const t = useTranslations("adminShell");
  return (
    <SkeletonRegion label={t("loading.notifications")}>
      <div className="space-y-4">
        <div data-skeleton-section="stats">
          <StatStripSkeleton cells={4} />
        </div>
        <CardBones section="list">
          <PanelHeaderBones actionWidth={176} />
          <div className="divide-y divide-border/40">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-start gap-3 p-4">
                <SkeletonBlock
                  width={40}
                  height={40}
                  className="ml-1 rounded-lg"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <SkeletonBlock width="40%" height={20} />
                  <SkeletonBlock width="55%" height={22} />
                  <SkeletonBlock width="100%" height={44} />
                  <SkeletonBlock width="30%" height={16} className="mt-1" />
                </div>
                <SkeletonBlock width={96} height={32} />
              </div>
            ))}
          </div>
        </CardBones>
      </div>
    </SkeletonRegion>
  );
}

/** RevenuePanel's shell: the title band over a body of the given shape. */
function RevenuePanelBones({
  section,
  aside = false,
  children,
}: {
  section: string;
  /** The band holds a button, which makes it taller. */
  aside?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-skeleton-section={section}
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex items-center gap-2 border-b border-border/50 bg-muted/30 px-4 py-3 sm:px-5">
        <SkeletonBlock width={112} height={20} />
        {aside && <SkeletonBlock width={64} height={32} className="ml-auto" />}
      </div>
      {children}
    </div>
  );
}

/** A RevenueRow: two stacked lines on the left, one figure on the right. */
function RevenueRowsBones({ rows }: { rows: number }) {
  return (
    <div className="divide-y divide-border/50">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5"
        >
          <div className="flex flex-col gap-1">
            <SkeletonBlock width={176} height={20} />
            <SkeletonBlock width={112} height={16} />
          </div>
          <SkeletonBlock width={72} height={20} />
        </div>
      ))}
    </div>
  );
}

/** The seven regions the loaded Revenue page stacks under its heading. */
function RevenueBones() {
  const { revenue } = useAdminSeed();
  const t = useTranslations("adminContent.revenue.headline");
  if (revenue) {
    return (
      <div className={cn("space-y-4", SKELETON_BLANK)}>
        <RevenuePanels data={revenue} />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div data-skeleton-section="headline" className="space-y-2">
        <StatStripSkeleton
          items={(
            ["mrr", "subscribers", "atRisk", "net30", "leaving"] as const
          ).map((key) => ({ label: t(key) }))}
        />
        {/* The footnote's fixed words and hint buttons: they set its height
            and where it wraps. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {[t("countsAsMrr"), t("atRisk"), t("leaving")].map((label) => (
            <span key={label} className="inline-flex items-center">
              {label}
              <InfoHint label={label} size="lg" align="start">
                {label}
              </InfoHint>
            </span>
          ))}
        </div>
      </div>
      <RevenuePanelBones section="attention">
        <RevenueRowsBones rows={2} />
      </RevenuePanelBones>
      <RevenuePanelBones section="trend" aside>
        <div className="space-y-3 p-4 sm:p-5">
          <SkeletonBlock width="100%" height={160} />
          <SkeletonBlock width="60%" height={16} />
        </div>
      </RevenuePanelBones>
      <RevenuePanelBones section="payments">
        <RevenueRowsBones rows={5} />
      </RevenuePanelBones>
      <RevenuePanelBones section="renewals">
        <RevenueRowsBones rows={4} />
      </RevenuePanelBones>
      <RevenuePanelBones section="plan-mix">
        <RevenueRowsBones rows={3} />
      </RevenuePanelBones>
      <RevenuePanelBones section="ai-usage" aside />
    </div>
  );
}

/**
 * The seven regions the loaded Revenue page stacks under its heading, in
 * order: the headline strip (five tiles), what needs attention, the 160px chart, the payments and
 * renewals lists, the plan mix and the collapsed AI usage band.
 */
export function RevenueSkeleton() {
  const t = useTranslations("adminShell");
  return (
    <SkeletonRegion label={t("loading.revenue")}>
      <RevenueBones />
    </SkeletonRegion>
  );
}

/** The line under the Revenue heading, wrapped as the loaded one wraps. */
export function RevenueSubtitleBone() {
  const t = useTranslations("adminContent.revenue");
  return <SkeletonText>{t("asOf", { time: "00:00 AM" })}</SkeletonText>;
}

/**
 * The Revenue panel before its chunk lands: the heading row the panel draws
 * itself (title, one line of subtitle, the Refresh button) over the data
 * regions, as one busy region.
 */
export function RevenuePanelSkeleton() {
  const t = useTranslations("adminShell");
  return (
    <SkeletonRegion label={t("loading.revenue")}>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <SkeletonBlock width={96} height={28} />
            <p className="text-sm">
              <RevenueSubtitleBone />
            </p>
          </div>
          <SkeletonBlock width={104} height={36} />
        </div>
        <RevenueBones />
      </div>
    </SkeletonRegion>
  );
}

/**
 * The destinations that draw their own picture instead of a row of the shape
 * table in components/admin/shared/panel-skeleton.tsx. The admin shell's route
 * fallback and the shape table's entry point both read this, so they cannot
 * disagree about which tab has its own.
 */
export const OWN_PANEL_SKELETONS = {
  backup: BackupSkeleton,
  updater: UpdaterSkeleton,
  notifications: NotificationsSkeleton,
  "billing-overview": RevenuePanelSkeleton,
} as const;
