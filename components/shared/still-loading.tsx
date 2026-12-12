"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

/** How long a list may wait before it says so (list-states mockup). */
export const STILL_LOADING_MS = 8000;

/**
 * The line a loading region shows once it has been waiting longer than a fast
 * request ever takes. Without it a slow or stalled request is
 * indistinguishable from a fast one that has not finished, and nothing tells
 * the person the page is not frozen. It is a polite addition to its region, mounted only after
 * the delay, so a request that finishes in time announces nothing.
 */
export function StillLoading({
  afterMs = STILL_LOADING_MS,
}: {
  afterMs?: number;
}) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), afterMs);
    return () => clearTimeout(timer);
  }, [afterMs]);
  if (!late) return null;
  return <LateNotice />;
}

/** Apart from the timer, so a region that finishes in time never asks for a language. */
function LateNotice() {
  const t = useTranslations("common");
  return (
    <p className="text-center text-xs text-muted-foreground">
      {t("stillLoading")}
    </p>
  );
}
