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
      area="Alerts"
      title="Couldn’t load your alerts"
      description="Something went wrong while loading your webhooks. They have not been changed or removed."
      error={error}
      reset={reset}
    />
  );
}
