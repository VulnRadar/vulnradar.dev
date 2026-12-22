"use client";

import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { CreditsOverview } from "./credits-overview";

/**
 * Loading states for /credits and the three top-up pages.
 *
 * Both mirror the real page they stand in for, block for block, at the same
 * container width and the same vertical rhythm. The skeleton these replace did
 * not: it drew a two-column order summary and payment form for a page whose
 * first screen is a single-column list of prices, so it promised a shape the
 * page never had and then reflowed into a different one.
 *
 * The heights are the loaded lines': a 16px font-semibold name is 24px, a
 * text-sm leading-relaxed sentence 22.75px, a text-xs caption 16px, the
 * allowance track h-2. `max-w-5xl` is the argument both pages pass to
 * AppPageShell, so the width is stated in one place per page.
 *
 * Only the shell exports exist, because only loading.tsx consumes them. Both
 * pages read their balances on the server and render them on the first frame,
 * so neither has a client-side loading branch that would want the region on
 * its own.
 */

export function CreditsHubSkeleton() {
  const t = useTranslations("billing");
  return (
    <AppPageShell maxWidth="max-w-5xl">
      <SkeletonRegion label={t("skeleton.credits")}>
        <div inert>
          <CreditsOverview />
        </div>
      </SkeletonRegion>
    </AppPageShell>
  );
}

export function CreditTopUpSkeleton() {
  const t = useTranslations("billing");
  return (
    <AppPageShell maxWidth="max-w-5xl">
      <SkeletonRegion label={t("skeleton.creditOptions")}>
        <div className="flex flex-col gap-6">
          <div data-skeleton-section="header">
            {/* The "All credits" pill is 44px on a phone and 32px from sm up
                (components/billing/credit-topup.tsx), so the placeholder
                shrinks with it rather than reserving the touch height on
                desktop. */}
            <SkeletonBlock width={112} className="h-11 sm:h-8" />
            <SkeletonBlock width={160} className="mt-3 h-7 sm:h-8" />
            <SkeletonBlock height={22.75} className="mt-2 w-full max-w-2xl" />
          </div>

          <div
            data-skeleton-section="balance"
            className="rounded-xl border border-border bg-card p-5"
          >
            <SkeletonBlock width={128} height={24} />
            <SkeletonBlock width={176} height={16} className="mt-1.5" />
            <SkeletonBlock
              height={8}
              className="mt-4 w-full max-w-md rounded-full"
            />
            <SkeletonBlock height={20} className="mt-2 w-full max-w-md" />
          </div>

          <div data-skeleton-section="tiers" className="flex flex-col gap-3">
            <SkeletonBlock width={128} height={24} />
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-4 p-4 sm:p-5"
                >
                  <div className="min-w-0">
                    <SkeletonBlock width={160} height={24} />
                    <SkeletonBlock width={144} height={16} className="mt-0.5" />
                  </div>
                  <div className="shrink-0">
                    <SkeletonBlock width={56} height={28} className="ml-auto" />
                    <SkeletonBlock width={64} height={16} className="ml-auto" />
                  </div>
                </div>
              ))}
            </div>
            <SkeletonBlock height={16} className="w-full max-w-2xl" />
          </div>
        </div>
      </SkeletonRegion>
    </AppPageShell>
  );
}
