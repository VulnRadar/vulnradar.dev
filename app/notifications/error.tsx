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
      area="Notifications"
      title="Couldn’t load your notifications"
      description="Something went wrong while loading notifications. None of them were changed or removed."
      error={error}
      reset={reset}
    />
  );
}
