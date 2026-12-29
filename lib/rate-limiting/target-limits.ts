/**
 * Per-TARGET scan volume limit.
 *
 * Every other limiter in this codebase is keyed on the caller: `${userId}` or
 * `${ip}`, plus two per-account email buckets. Nothing was keyed on the
 * victim, so total inbound volume to one third-party site was bounded only by
 * how many accounts a requester was willing to create, and each account's cap
 * applied independently. One single-URL scan sends roughly 40 to 90 requests
 * to the target (the exposed-file table alone is ~23, and the filled packs add
 * up to 25 path probes, 5 referenced URLs and the soft-404 baseline), and a
 * crawl multiplies that by the page count, so a handful of free accounts converging on one domain is
 * real traffic from VulnRadar's IP, which the operator then absorbs the abuse
 * reports and the blocklisting for. ref: AUDIT-012#abuse-05
 *
 * This bucket is shared across ALL accounts and keyed on the registrable
 * domain, not the hostname: `a.example.com` and `b.example.com` are the same
 * victim, and per-hostname keying would be trivially defeated by pointing at
 * subdomains.
 *
 * The domain is not the victim either, the server is: anyone can publish an A
 * record for a server they do not own, so N cheap domains pointed at one
 * address were N separate budgets for it. Every address the name resolves to
 * is counted in a bucket of its own as well, and the scan is refused when any
 * of them is spent. That bucket belongs to the caller (the account, or the
 * client address for the anonymous demo), not to everyone: thousands of
 * unrelated sites share one CDN anycast address, and a global per-address
 * budget let a few users scanning different sites behind it refuse every
 * other account. The threat it answers is one caller pointing many names at
 * one server, and that is what it counts. Many callers each pointing a few
 * names at one server are bounded by a third bucket, keyed on the address
 * alone and shared by everyone, with a ceiling high enough
 * (TARGET_ADDRESS_SCANS_PER_HOUR) that a shared CDN address never reaches it.
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { checkRateLimit } from "./rate-limit";
import { getSetting } from "@/lib/config/runtime-config";
import { extractRootDomain } from "@/lib/scanner/root-domain";

/**
 * Scans of one registrable domain per hour, across every account.
 *
 * Sized off a large batch rather than off typical use: the Team plan's 100
 * URLs are very often 100 paths on one domain. 120/hour leaves room for that
 * batch plus ordinary rescans and still bounds a coordinated flood to roughly
 * two scans a minute at one victim. The Business plan's 250 on one domain need
 * that domain verified, which is what lifts this limit (the scan routes).
 *
 * Deliberately a constant rather than an admin setting: making it editable
 * needs a registry entry and two keys in lib/config/registry.ts, which is
 * outside this change. The number is the one thing an operator would want to
 * tune, so that is the follow-up.
 */
const TARGET_SCANS_PER_HOUR = 120;
const TARGET_WINDOW_SECONDS = 60 * 60;

export interface TargetScanLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  /** The registrable domain the bucket was keyed on, for the error message. */
  rootDomain: string;
}

/**
 * Count one scan against its target's bucket and report whether it may
 * proceed.
 *
 * Counts BEFORE the answer is known to the caller (the shared limiter is an
 * atomic increment-and-read), which is what makes it race-safe across the
 * concurrent requests this exists to bound. A caller that decides to let a
 * rejected scan through anyway (a proven owner of the server: see the scan
 * routes) has still spent every bucket up to the one that refused it, which
 * is the intended reading -- an owner hammering their own site is still
 * traffic at that site, and the exemption is about not blocking THEM, not
 * about making their scans free.
 *
 * Fails OPEN on an unparseable URL: URL validity is the SSRF guard's job and
 * it runs on the same request, so a malformed target is refused there with a
 * useful message rather than here with a rate-limit one.
 */
export function checkTargetScanLimit(
  url: string,
  userId: number,
): Promise<TargetScanLimitResult> {
  return countTargetScan(
    url,
    "scantarget",
    `user:${userId}`,
    TARGET_SCANS_PER_HOUR,
  );
}

/**
 * Anonymous demo scans of one registrable domain per hour.
 *
 * Its own bucket rather than a share of the one above. The demo needs no
 * account, so an IP rotating through its per-IP allowance could otherwise
 * aim the landing page's scanner at one site well past what any signed-in
 * caller may, and sharing the bucket would let that same traffic use up the
 * allowance of the accounts scanning that site. Kept far smaller than the
 * shared bucket because nobody runs a hundred demo scans of their own site:
 * a visitor trying the product scans a handful of URLs.
 */
const DEMO_TARGET_SCANS_PER_HOUR = 15;

/** `clientKey` is the demo limiter's own key for the caller (rateLimitIpKey). */
export function checkDemoTargetScanLimit(
  url: string,
  clientKey: string,
): Promise<TargetScanLimitResult> {
  return countTargetScan(
    url,
    "scantarget-demo",
    `ip:${clientKey}`,
    DEMO_TARGET_SCANS_PER_HOUR,
  );
}

/**
 * Link checks of one site an hour, all visitors together. Higher than the
 * demo's: a check is one request per hop, and one shortener carries many
 * people's links.
 */
const LINK_TARGET_CHECKS_PER_HOUR = 60;

/** `clientKey` as for checkDemoTargetScanLimit. */
export function checkLinkTargetLimit(
  url: string,
  clientKey: string,
): Promise<TargetScanLimitResult> {
  return countTargetScan(
    url,
    "linktarget",
    `ip:${clientKey}`,
    LINK_TARGET_CHECKS_PER_HOUR,
  );
}

async function countTargetScan(
  url: string,
  keyPrefix: string,
  principal: string,
  maxAttempts: number,
): Promise<TargetScanLimitResult> {
  let hostname: string;
  let rootDomain: string;
  try {
    hostname = new URL(url).hostname;
    rootDomain = extractRootDomain(hostname).toLowerCase();
  } catch {
    return { allowed: true, retryAfterSeconds: 0, rootDomain: "" };
  }
  if (!rootDomain) {
    return { allowed: true, retryAfterSeconds: 0, rootDomain: "" };
  }

  const addresses = await serverAddresses(hostname);
  const addressCeiling =
    addresses.length > 0
      ? await getSetting("TARGET_ADDRESS_SCANS_PER_HOUR")
      : 0;
  // Charged in stages, narrowest first, and a stage runs only when every
  // bucket before it allowed the scan: the caller's own address budget, then
  // the domain's, then the server's total. Charging them all at once let a
  // caller already refused by its own budget keep spending the shared ones,
  // so spamming refused requests could use up a CDN address's total and lock
  // out every other account. Not all-or-none: each bucket is its own guarded
  // upsert in checkRateLimit, so a scan refused at a later stage has still
  // spent the earlier ones. That is the caller's own allowance (and the
  // domain's, which it was asking to scan) either way.
  const stages = [
    addresses.map((ip) => ({
      key: `${keyPrefix}-ip:${principal}:${ip}`,
      maxAttempts,
    })),
    [{ key: `${keyPrefix}:${rootDomain}`, maxAttempts }],
    // Shared by accounts and demo visitors alike: it is the server's total.
    addresses.map((ip) => ({
      key: `scantarget-address:${ip}`,
      maxAttempts: addressCeiling,
    })),
  ];
  let retryAfterSeconds = 0;
  for (const stage of stages) {
    const results = await Promise.all(
      stage.map((bucket) =>
        checkRateLimit({ ...bucket, windowSeconds: TARGET_WINDOW_SECONDS }),
      ),
    );
    const refused = results.filter((r) => !r.allowed);
    if (refused.length > 0) {
      retryAfterSeconds = Math.max(...refused.map((r) => r.retryAfterSeconds));
      return { allowed: false, retryAfterSeconds, rootDomain };
    }
  }

  return { allowed: true, retryAfterSeconds, rootDomain };
}

/**
 * The addresses `hostname` reaches, deduplicated. Empty when it does not
 * resolve: the SSRF guard on the same request refuses that target anyway, and
 * the domain bucket still counts it.
 */
async function serverAddresses(hostname: string): Promise<string[]> {
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (isIP(bare) !== 0) return [bare.toLowerCase()];
  try {
    const answers = await lookup(bare, { all: true });
    return [...new Set(answers.map((a) => a.address.toLowerCase()))];
  } catch {
    return [];
  }
}

/** The message a rejected caller sees. Shared so every entry point agrees. */
export function targetScanLimitMessage(rootDomain: string): string {
  return `This target has been scanned too many times in the last hour. ${rootDomain} is temporarily rate limited to protect it from scan volume. Verify ownership of the domain on the Attack surface page (/attack-surface) to scan it without this limit, or try again later.`;
}

/** The demo's refusal: there is no account to verify a domain with. */
export function demoTargetScanLimitMessage(rootDomain: string): string {
  return `${rootDomain} has had too many demo scans in the last hour. Try again later, or create a free account to scan it.`;
}
