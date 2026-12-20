import { STATUS_WORD } from "./format";
import type { InstanceCheckStatus } from "./types";

/**
 * One request to a check research route. A refusal throws with a message that
 * carries what the dialog needs to show: the route's own words, the status the
 * check is in now (a 409) and the gate's refusals (a 422). The dialog that
 * made the request stays open and prints it.
 */
export async function researchRequest<T>(
  url: string,
  init?: { method?: string; body?: unknown },
  fallback = "The request did not go through.",
): Promise<T> {
  const res = await fetch(url, {
    method: init?.method ?? "GET",
    ...(init?.body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(init.body),
        }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    status?: string;
    refusals?: string[];
  };
  if (res.ok) return body as T;
  const parts = [typeof body.error === "string" ? body.error : fallback];
  if (res.status === 409 && body.status) {
    const word = STATUS_WORD[body.status as InstanceCheckStatus] ?? body.status;
    parts.push(`It is ${word.toLowerCase()} now.`);
  }
  if (res.status === 422 && Array.isArray(body.refusals)) {
    parts.push(...body.refusals.map((r) => `Gate: ${r}`));
  }
  throw new Error(parts.join(" "));
}
