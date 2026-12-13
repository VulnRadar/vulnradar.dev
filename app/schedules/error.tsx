"use client";

import { RouteError } from "@/components/shared/route-error";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteError
      area="Schedules"
      title="Couldn’t load your scheduled scans"
      description="Something went wrong while loading your schedules. They have not been changed or removed, and they keep running."
      error={error}
      reset={reset}
    />
  );
}
