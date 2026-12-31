/**
 * Where a link really goes: one ordinary GET per hop, nothing submitted and
 * nothing run.
 *
 * safeFetch refuses a redirect to another host, which is right for a scan and
 * useless here, where the other host is the question. So this walks the chain
 * itself and puts every hop through the same two steps safeFetch uses:
 * validateScanTarget approves the address, and the socket is pinned to it, so
 * a name cannot answer differently the second time.
 */
import { withDeadline } from "../_helpers";
import { readBoundedBody } from "../read-bounded-body";
import { pinToResolvedIp, validateScanTarget } from "../safe-fetch";
import { HAS_SCHEME } from "../scan-identity";
import { SCANNER_UA } from "../user-agent";

export const MAX_HOPS = 10;
const TOTAL_MS = 12_000;
const MAX_BODY = 512 * 1024;
const MAX_URL = 4_096;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export type StopReason =
  /** The address is one we do not visit: private, blocked, or malformed. */
  "refused" | "unreachable" | "tooManyRedirects";

export interface Hop {
  url: URL;
  /** Null when this address was not reached. */
  status: number | null;
}

export interface Trace {
  hops: Hop[];
  /** The last page, or null when the chain stopped before one. */
  page: { status: number; headers: Headers; body: string; cut: boolean } | null;
  stopped: StopReason | null;
}

/** A link as somebody typed or pasted it, or null when it is not one. */
export function parseLink(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > MAX_URL) return null;
  const typed = value.trim();
  const full = HAS_SCHEME.test(typed) ? typed : `https://${typed}`;
  return typed !== "" && URL.canParse(full) ? new URL(full) : null;
}

/** Whether an address may be asked for at all, before anything is resolved. */
export function followable(url: URL): boolean {
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.username === "" &&
    url.password === "" &&
    // A link to a service on some other port is not a page to check, and
    // following one would let a stranger try doors through us.
    url.port === "" &&
    url.href.length <= MAX_URL &&
    // Leaves out bare names on a network and IPv6 literals, which
    // validateScanTarget would look up as a name.
    url.hostname.includes(".")
  );
}

export async function traceLink(
  start: URL,
  /** The block lists: asked about every hop, not only the first. */
  allowed: (url: URL) => Promise<boolean>,
): Promise<Trace> {
  const until = Date.now() + TOTAL_MS;
  const left = () => Math.max(1, until - Date.now());
  const signal = AbortSignal.timeout(TOTAL_MS);
  const hops: Hop[] = [];
  const stop = (stopped: StopReason): Trace => ({ hops, page: null, stopped });

  let url = start;
  while (hops.length < MAX_HOPS) {
    const hop: Hop = { url, status: null };
    hops.push(hop);
    if (!followable(url)) return stop("refused");
    try {
      if (!(await withDeadline(allowed(url), left()))) return stop("refused");
      const safety = await withDeadline(validateScanTarget(url.href), left());
      if (!safety.safe || !safety.resolvedIp) {
        return stop(safety.code === "unreachable" ? "unreachable" : "refused");
      }
      const pinned = pinToResolvedIp(url.href, safety.resolvedIp, {
        method: "GET",
        headers: { "User-Agent": SCANNER_UA },
        redirect: "manual",
        signal,
      });
      // Safe: validateScanTarget approved this hop just above, and the
      // dispatcher connects to the address it approved and to nothing else.
      // codeql[js/request-forgery]
      const response = await fetch(pinned.url, pinned.init);
      hop.status = response.status;

      const location = response.headers.get("location");
      if (REDIRECTS.has(response.status) && location) {
        await response.body?.cancel().catch(() => {});
        if (!URL.canParse(location, url.href)) return stop("refused");
        url = new URL(location, url);
        continue;
      }
      const { text, truncated } = await readBoundedBody(
        response,
        MAX_BODY,
        left(),
      );
      return {
        hops,
        page: {
          status: response.status,
          headers: response.headers,
          body: text,
          cut: truncated,
        },
        stopped: null,
      };
    } catch {
      return stop("unreachable");
    }
  }
  return stop("tooManyRedirects");
}
