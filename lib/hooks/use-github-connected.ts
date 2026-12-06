"use client";

import { useEffect, useState } from "react";
import { API } from "@/lib/config/client-constants";

/**
 * Whether this account has a GitHub connection, which is what "File as GitHub
 * issue" needs: POST /api/v3/scan/github-issue reads the stored token and
 * refuses without one.
 *
 * One answer per page load, shared by every caller: the scan actions menu
 * asks when it is first opened, and a person browsing ten scans used to cost
 * ten identical requests. A failed or refused request is not kept, so the next
 * look asks again.
 */
let connection: Promise<boolean> | null = null;

/** Forgets the shared answer. Tests only. */
export function resetGithubConnectedCache(): void {
  connection = null;
}

function loadConnection(): Promise<boolean> {
  if (connection) return connection;
  const request: Promise<boolean> = fetch(API.ACCOUNT_GITHUB)
    .then((res) => (res.ok ? res.json() : { connected: false }))
    .then((data: { connected?: boolean }) => Boolean(data.connected))
    .catch(() => {
      if (connection === request) connection = null;
      return false;
    });
  connection = request;
  return request;
}

/** `enabled` holds the request until the answer is wanted. */
export function useGithubConnected({
  enabled = true,
}: { enabled?: boolean } = {}): boolean {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    loadConnection().then((value) => {
      if (!cancelled) setConnected(value);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return connected;
}
