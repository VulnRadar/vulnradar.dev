"use client";

import { useEffect, useState } from "react";
import { API } from "@/lib/config/client-constants";

/**
 * Whether this account has a GitHub connection, which is what "File as GitHub
 * issue" needs: POST /api/v3/scan/github-issue reads the stored token and
 * refuses without one.
 *
 * One answer shared by every caller for a minute: the scan actions menu asks
 * when it is first opened, and a person browsing ten scans used to cost ten
 * identical requests. The limit is there because GitHub can be disconnected
 * from the profile page without a reload, and a connection kept for the whole
 * page load would go on offering "File as GitHub issue" after that. A request
 * that never got an answer (offline) is not kept, so the next look asks again.
 */
const CONNECTION_TTL_MS = 60_000;

let connection: { at: number; answer: Promise<boolean> } | null = null;

/** Forgets the shared answer. Tests only. */
export function resetGithubConnectedCache(): void {
  connection = null;
}

function loadConnection(): Promise<boolean> {
  if (connection && Date.now() - connection.at < CONNECTION_TTL_MS) {
    return connection.answer;
  }
  const request: Promise<boolean> = fetch(API.ACCOUNT_GITHUB)
    .then((res) => (res.ok ? res.json() : { connected: false }))
    .then((data: { connected?: boolean }) => Boolean(data.connected))
    .catch(() => {
      if (connection?.answer === request) connection = null;
      return false;
    });
  connection = { at: Date.now(), answer: request };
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
