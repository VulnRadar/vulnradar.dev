import { useTranslations } from "next-intl";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";

/**
 * Mirrors ProfileAiSettingsTab's real layout (the on/off toggle card, then
 * the AI provider choice cards) so the config fetch's loading state doesn't
 * reflow into a differently-shaped tab once it resolves. Built from the
 * shared primitives: a still tint under reduced motion, one announcement.
 */
export function AiSettingsTabSkeleton() {
  const t = useTranslations("profile.loading");
  return (
    <SkeletonRegion label={t("ai")}>
      <div className="flex flex-col gap-8">
        <div
          data-skeleton-section="toggle"
          className="flex items-center justify-between gap-4 rounded-xl border border-border/50 bg-card/50 p-4"
        >
          <div className="flex min-w-0 items-center gap-3">
            <SkeletonBlock width={32} height={32} className="rounded-lg" />
            <div className="flex min-w-0 flex-col gap-1">
              <SkeletonBlock width={96} height={20} />
              <SkeletonBlock width={224} height={16} />
            </div>
          </div>
          <SkeletonBlock width={36} height={20} className="rounded-full" />
        </div>

        <div data-skeleton-section="provider">
          <div className="mb-4 flex flex-col gap-1">
            <SkeletonBlock width={112} height={20} />
            <SkeletonBlock width={256} height={20} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="flex flex-col gap-2 rounded-xl border border-border p-4"
              >
                <SkeletonBlock width={128} height={20} />
                <SkeletonBlock width="100%" height={16} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}
