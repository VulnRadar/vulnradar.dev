import { useTranslations } from "next-intl";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { PREF_GROUPS } from "./unsubscribe-prefs";

/**
 * Two exports over one shape, for the two things that wait on /unsubscribe.
 *
 * UnsubscribePrefsSkeleton is the region UnsubscribeContent swaps in while the
 * token is being checked: the h1 above it is a constant, so the page keeps it
 * on screen rather than replacing the whole view with grey. UnsubscribeSkeleton
 * is that region under the same real heading, for the Suspense boundary the
 * useSearchParams call needs, which renders before the content component
 * exists at all.
 *
 * Row counts come from PREF_GROUPS itself, not from a hand-typed list of
 * numbers that nobody would think to update when a preference is added. The
 * heights are the loaded lines': a text-sm label is 20px, the text-xs
 * leading-relaxed description 19.5px under 2px of margin, the group label 16px.
 */
export function UnsubscribePrefsSkeleton() {
  const t = useTranslations("auth");
  return (
    <SkeletonRegion label={t("loadingPrefs")}>
      <div className="space-y-8">
        <div data-skeleton-section="groups" className="space-y-6">
          {PREF_GROUPS.map((group) => (
            <div key={group.label}>
              <SkeletonBlock width={80} height={16} className="mb-2" />
              <div className="divide-y divide-border/40 overflow-hidden rounded-lg border border-border/50">
                {group.rows.map((row) => (
                  <div
                    key={row.key}
                    className="flex items-start justify-between gap-4 bg-card/30 px-4 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <SkeletonBlock width={128} height={20} />
                      <SkeletonBlock
                        width="100%"
                        height={19.5}
                        className="mt-0.5 max-w-[36ch]"
                      />
                    </div>
                    {/* Switch is h-6 w-11 (components/ui/switch.tsx). */}
                    <SkeletonBlock
                      width={44}
                      height={24}
                      className="mt-0.5 rounded-full"
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* The save-state line is empty until something saves, so the row is
            as tall as the 44px "Unsubscribe from all" button. */}
        <div
          data-skeleton-section="footer"
          className="flex items-start justify-between gap-4 pt-2"
        >
          <SkeletonBlock width={96} height={16} />
          <SkeletonBlock width={176} height={44} />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function UnsubscribeSkeleton() {
  const t = useTranslations("auth");
  return (
    <div className="space-y-8">
      {/* Real heading, placeholder subtitle: which screen this is was never
          waiting on the token, only whose address it is managing. */}
      <div data-skeleton-section="heading">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
          {t("prefsHeading")}
        </h1>
        <SkeletonBlock width={224} height={20} className="mt-1.5" />
      </div>

      <UnsubscribePrefsSkeleton />
    </div>
  );
}
