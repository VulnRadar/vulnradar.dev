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
      area="Support"
      title="Couldn’t load your tickets"
      description="Something went wrong while loading support. Your tickets have not been changed or removed."
      error={error}
      reset={reset}
    />
  );
}
