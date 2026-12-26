import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  SkeletonBlock,
  SkeletonPanel,
  SkeletonRegion,
} from "@/components/shared/skeleton";
import { ROUTES } from "@/lib/config/client-constants";

/*
 * No "use client", on purpose. app/admin/scans/[id]/loading.tsx draws these two
 * and nothing else, and it used to import them from scan-inspector.tsx: a
 * client module holding the fetch, the status pill, the severity badges and the
 * admin shared barrel. A route fallback that arrives before the page exists
 * should cost the page's skeleton, not its code. Both pieces here are plain
 * markup, so the fallback renders on the server and ships no JavaScript.
 */

/**
 * The title block, with no data in it so the route fallback and the page draw
 * the same element instead of two copies that can disagree.
 */
export function ScanInspectorHeader() {
  const t = useTranslations("adminActivity.scan");
  return (
    <div className="mb-6">
      <Button
        asChild
        variant="outline"
        size="sm"
        className="h-8 gap-1.5 mb-3 border-border/60 bg-muted/40"
      >
        <Link href={ROUTES.ADMIN}>
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {t("back")}
        </Link>
      </Button>
      <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
        {t("title")}
      </h1>
      <p className="text-sm text-muted-foreground mt-1">{t("intro")}</p>
    </div>
  );
}

/** One Fact row of the loaded panels: a 128px label over (on a phone) or beside a value. */
function FactBones({ valueWidth }: { valueWidth: string }) {
  return (
    <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:gap-4">
      <SkeletonBlock width={128} height={16} />
      <SkeletonBlock width={valueWidth} height={20} />
    </div>
  );
}

function FactList({ widths }: { widths: string[] }) {
  return (
    <div className="mt-1 divide-y divide-border/50">
      {widths.map((w, i) => (
        <FactBones key={i} valueWidth={w} />
      ))}
    </div>
  );
}

/**
 * The four panels ScanInspector stacks once the row arrives, in its two
 * columns: What happened and Findings on the left, The row and Result metadata
 * on the right. A finished scan is the common case, so the outcome is the one
 * sentence it carries and the findings are three rows of a severity badge over
 * an id line. The failed-scan body (stored error) only exists for failed rows,
 * so it is not reserved. Each panel is wrapped in the data-skeleton-section the
 * loaded section carries.
 */
export function ScanInspectorSkeleton() {
  const t = useTranslations("adminActivity.scan");
  return (
    <SkeletonRegion label={t("loading")}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-6">
          <div data-skeleton-section="outcome">
            <SkeletonPanel className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <SkeletonBlock width={128} height={24} />
                <SkeletonBlock
                  width={72}
                  height={22}
                  className="rounded-full"
                />
              </div>
              <SkeletonBlock width="85%" height={20} />
            </SkeletonPanel>
          </div>
          <div data-skeleton-section="findings">
            <SkeletonPanel className="p-0 sm:p-0">
              <div className="flex items-baseline justify-between gap-2 border-b border-border/50 px-4 py-3 sm:px-5">
                <SkeletonBlock width={80} height={24} />
                <SkeletonBlock width={72} height={16} />
              </div>
              <div className="divide-y divide-border/50">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="flex flex-col gap-1 px-4 py-3 sm:px-5"
                  >
                    <div className="flex items-center gap-3">
                      <SkeletonBlock width={64} height={22} />
                      <SkeletonBlock width="45%" height={20} />
                    </div>
                    <SkeletonBlock width="60%" height={16} />
                  </div>
                ))}
              </div>
            </SkeletonPanel>
          </div>
        </div>
        <div className="min-w-0 space-y-6">
          <div data-skeleton-section="facts">
            <SkeletonPanel>
              <SkeletonBlock width={96} height={24} />
              <FactList
                widths={[
                  "80%",
                  "45%",
                  "55%",
                  "50%",
                  "50%",
                  "25%",
                  "25%",
                  "20%",
                  "30%",
                ]}
              />
            </SkeletonPanel>
          </div>
          <div data-skeleton-section="meta">
            <SkeletonPanel>
              <SkeletonBlock width={144} height={24} />
              <FactList widths={["15%", "15%", "15%"]} />
            </SkeletonPanel>
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}
