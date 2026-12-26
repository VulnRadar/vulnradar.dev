/**
 * What the network checks share: one DNS deadline, the "could not check" finding, and
 * the race a slow branch loses.
 */

import type { Vulnerability } from "@/lib/scanner/types";
import { type AsyncCheckDef } from "@/lib/scanner/async-check-catalog";
import { makeVuln } from "@/lib/scanner/async-finding";

/**
 * How long a DNS sub-check waits for one lookup before giving up on it. Every
 * lookup in this file is raced against a deadline (withDeadline): without one,
 * a single slow domain could stall `checkDNSSecurity` well past the 15s the
 * scan route allots the whole async layer, discarding every async finding
 * rather than just the slow one.
 */
export const DNS_LOOKUP_TIMEOUT_MS = 4000;

/** True for the rejection a probe's own deadline race produces. */
export function isProbeTimeout(codeOrMessage: string): boolean {
  return /timeout/i.test(codeOrMessage);
}

/**
 * The finding a DNS probe emits when its own deadline fired before the
 * resolver answered.
 *
 * A timed-out probe used to `return []`, exactly like a probe that ran and
 * found nothing wrong, so "this domain's MTA-STS is fine" and "we never found
 * out" were the same result. That is a false negative presented with full
 * confidence: a self-hoster scanning a slow, distant, or rate-limiting target
 * silently loses email/DNS coverage and the report reads as clean.
 * `ScanResult.incomplete` cannot express it either, because that is per branch
 * (dns/tls/live-fetch) and these are individual sub-checks inside the dns
 * branch, so the honest place to say it is the result itself. Info severity:
 * nothing is known to be wrong, and it only appears when a probe genuinely
 * failed to answer. ref: AUDIT-014#magic-01
 */
export function makeProbeIncompleteVuln(
  url: string,
  def: AsyncCheckDef,
  probeName: string,
  target: string,
): Vulnerability {
  return makeVuln(
    url,
    def,
    `The ${probeName} lookup for ${target} did not return an answer, so this scan cannot say whether the record is present or correct.`,
    `DNS lookup of ${target} timed out or failed with an error that is not a "no such record" answer.`,
    "An unanswered check is not a passed check. Treat this area as unverified rather than clean, and re-run the scan.",
    "A slow, distant, or rate-limiting DNS resolver can leave a probe without an answer inside the scan's time budget. Reporting that is the only way to keep the rest of the result trustworthy.",
    [
      `Re-run the scan; a transient resolver timeout usually clears on its own.`,
      `If it persists, check ${target} resolves from a public resolver.`,
    ],
    [],
    // Deliberately low: this states only that the probe did not answer.
    50,
  );
}

/**
 * Settle with `promise`, or resolve with `fallback` once `ms` have passed,
 * whichever comes first. withDeadline's sibling for a caller that wants a
 * value on timeout rather than a rejection.
 *
 * The two Promise.race sites this replaced paired the work with a bare
 * `new Promise(resolve => setTimeout(...))`. That timer was never cleared, so
 * every branch that finished in a second still left a 12 second timer pending
 * behind it, and the 8 second extended-DNS timer likewise: a worker could not
 * go idle, and a test using fake timers saw them as outstanding. The timer is
 * cleared the moment the race is decided and unref'd, as withDeadline's is.
 * The work itself is abandoned, not cancelled; a late rejection is absorbed
 * by the handler attached here.
 */
export function resolveWithin<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    if (typeof timer.unref === "function") timer.unref();
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Which half of the async layer to plan.
 *
 * "all" is every branch and is what a single-URL scan uses.
 *
 * A crawl splits them. "host" is the work that answers a question about the
 * HOST, not the page: DNS (28 sub-checks, including checkDKIM's 26 selector
 * probes), the TLS handshake, reputation, and robots.txt / security.txt /
 * the exposed-file probes. Running that per page meant a 25-page crawl fired
 * roughly 1,300 DKIM DNS queries at one domain, fetched /.git/config, /.env
 * and 21 other paths off the same origin 25 times, and performed 25 TLS
 * handshakes, all to produce 25 identical copies of findings that were then
 * deduped away. "page" is the work that genuinely differs per page: this
 * page's client-side libraries, its bucket references, and the active
 * probes. ref: AUDIT-012#perf-03
 *
 * "network" is for a site that answered the scanner with a bot challenge
 * (lib/scanner/bot-challenge.ts): only the work that never reads an HTTP
 * response from it. DNS, reputation and the TLS handshake still describe the
 * real site; robots.txt, security.txt, the exposed-file probes and the
 * HTTP-to-HTTPS redirect check would each be answered by the same challenge,
 * and a "missing security.txt" read off a challenge page is not a finding.
 */
export type AsyncBranchScope = "all" | "host" | "page" | "network";
