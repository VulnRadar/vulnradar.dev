"use client";

import { useEffect, useState } from "react";
import { API } from "@/lib/config/client-constants";

/** The release check can wait 10s on GitHub, and Overview is what an operator
 *  opens when something is wrong. */
export const UPDATE_CHECK_CAP_MS = 1000;

/**
 * Whether a newer release is out. Null only for the first second at most, so
 * the health list can usually be drawn once with the release row already sorted
 * into it; a later answer still adds the row.
 */
export function useUpdateAvailable(): boolean | null {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    const cap = setTimeout(
      () => setAvailable((v) => v ?? false),
      UPDATE_CHECK_CAP_MS,
    );
    // ?summary=1: the cached release and no cosign or tar probes. This runs on
    // every /admin load for one boolean that changes once per release.
    fetch(`${API.ADMIN}/updater/status?summary=1`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setAvailable(data?.status === "behind"))
      .catch(() => setAvailable(false));
    return () => clearTimeout(cap);
  }, []);
  return available;
}
