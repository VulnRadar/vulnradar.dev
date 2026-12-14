import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/ui/utils";
import { StillLoading } from "@/components/shared/still-loading";

/**
 * What is left of the old shape library, kept for the admin console only.
 *
 * The app's loading pictures are built from the primitives in
 * components/shared/skeleton (SkeletonBlock, SkeletonRegion, SkeletonRow and
 * the rest), and tests/components/shared/skeleton-invariants.test.ts fails when
 * a file outside components/admin imports this one. SkeletonRows and
 * SkeletonLines went with their last callers; these two stay until the admin
 * panels move to the primitives, at which point this file goes.
 */

/** Stacked label/field pairs for a settings or form panel. */
export function SkeletonForm({
  fields = 3,
  className,
}: {
  fields?: number;
  className?: string;
}) {
  return (
    <div className={cn("space-y-5", className)}>
      {Array.from({ length: fields }).map((_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-10 w-full rounded-md" />
        </div>
      ))}
    </div>
  );
}

/**
 * Wraps a waiting region so screen readers are told once that something is
 * loading, and told what. After eight seconds it also says, in words, that it
 * is still waiting (`StillLoading`).
 *
 * It carries the status role instead of the page's <main>, which is where the
 * old whole-page skeletons put it. That mattered: <main> keeps the role for
 * the entire life of the page, so every later update inside it (a filter
 * change, a fetch, a toast) got announced as though the page were loading
 * again. Scoping it to the region means the role disappears with the region.
 */
export function SkeletonRegion({
  label,
  children,
  className,
}: {
  /** e.g. "Loading your hosts". Read out verbatim, so name the content. */
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      aria-busy="true"
      className={cn("flex flex-col gap-5", className)}
    >
      {children}
      <StillLoading />
    </div>
  );
}
