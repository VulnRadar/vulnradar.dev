import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonRegion } from "@/components/shared/skeleton-shapes";

/**
 * Pictures of the sign-in, sign-up and reset forms for the Suspense fallbacks
 * of their pages. Each one stands in for the column that waits on
 * useSearchParams, never for the page: the wordmark, the pitch rail and the
 * footer are already on screen from AuthSplitLayout.
 *
 * Sizes are the loaded form's own: h-11 fields under a 20px label, gap-4
 * between fields, an h-8 title over a two-line description. The
 * data-skeleton-section names are the ones AuthSteps, AuthHeading and each
 * form carry, in the same order, so the two can be compared section by
 * section.
 */

function Field({ hint = false }: { hint?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Skeleton className="h-5 w-20" />
      <Skeleton className="h-11 w-full" />
      {hint && <Skeleton className="h-4 w-2/3" />}
    </div>
  );
}

function Steps() {
  return (
    <div
      data-skeleton-section="steps"
      className="mb-5 flex items-center gap-2.5"
    >
      <Skeleton className="h-[3px] w-[60px] rounded-full" />
      <Skeleton className="h-4 w-16" />
    </div>
  );
}

function Heading() {
  return (
    <div data-skeleton-section="heading" className="mb-6">
      <Skeleton className="h-8 w-44" />
      <div className="mt-2 space-y-1">
        <Skeleton className="h-[23px] w-full" />
        <Skeleton className="h-[23px] w-2/3" />
      </div>
    </div>
  );
}

function SecondaryLinks() {
  return (
    <>
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-5 w-48" />
      <Skeleton className="h-[34px] w-36" />
    </>
  );
}

export function LoginFormSkeleton() {
  const t = useTranslations("auth");
  return (
    <SkeletonRegion label={t("loadingLogin")} className="gap-0">
      <Heading />
      <div data-skeleton-section="form" className="flex flex-col gap-4">
        <Field />
        <Field />
        <Skeleton className="mt-1 h-11 w-full" />
        <SecondaryLinks />
      </div>
    </SkeletonRegion>
  );
}

export function SignupFormSkeleton() {
  const t = useTranslations("auth");
  return (
    <SkeletonRegion label={t("loadingSignup")} className="gap-0">
      <Steps />
      <Heading />
      <div data-skeleton-section="form" className="flex flex-col gap-4">
        <Field hint />
        <Field hint />
        <Field />
        <Field />
        <Skeleton className="h-11 w-full" />
        <SecondaryLinks />
      </div>
    </SkeletonRegion>
  );
}

export function ResetFormSkeleton() {
  const t = useTranslations("auth");
  return (
    <SkeletonRegion label={t("loadingReset")} className="gap-0">
      <Steps />
      <Heading />
      <div data-skeleton-section="form" className="flex flex-col gap-4">
        <Field />
        <Field />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-[34px] w-36" />
      </div>
    </SkeletonRegion>
  );
}
