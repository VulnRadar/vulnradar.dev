/** Gathers the facts for judge(): for one pasted link, and for a scan that
 *  already holds most of them. */
import { isIP } from "node:net";
import { logError } from "@/lib/logging/log";
import {
  WEB_RISK_METHOD,
  gatherReputation,
  type ThreatIntelSummary,
} from "../reputation-lookup";
import { detectUnusablePage } from "../response-classifier";
import { registrableDomain } from "../root-domain";
import type { Vulnerability } from "../types";
import { lookalikeOf } from "./brands";
import { domainAge, type DomainAge } from "./domain-age";
import { readPageSigns, type PageSigns } from "./page-signs";
import { reportableLink } from "./report-shared";
import { staffDecisionFor } from "./reports";
import { isSharedHost } from "./shared-hosts";
import { traceLink, type StopReason } from "./trace";
import {
  judge,
  type Listing,
  type PageUnread,
  type ScamCheck,
  type StaffDecision,
} from "./verdict";

export interface PageRead {
  page: PageSigns | null;
  unread: PageUnread | null;
}

/** The signs on a fetched page, or why it says nothing about the site. */
export function readPage(
  url: string,
  status: number,
  headers: Headers,
  body: string,
  cut = false,
): PageRead {
  if (detectUnusablePage(status, headers, body) || status >= 400) {
    return { page: null, unread: "pageBlocked" };
  }
  return readPageSigns(url, headers, body, cut);
}

function listingsOf(
  host: string,
  findings: readonly Vulnerability[],
  summary: ThreatIntelSummary | null | undefined,
): Listing[] {
  const shared = isSharedHost(host);
  const listings: Listing[] = [];
  if (findings.some((f) => f.detectionMethod === WEB_RISK_METHOD)) {
    listings.push({ source: "Google Web Risk", names: "link", shared });
  }
  for (const s of summary?.sources ?? []) {
    if (s.verdict !== "flagged" || s.source === "Google Web Risk") continue;
    // URLhaus lists files seen on a host at any time, very often on an honest
    // site somebody broke into, so it is a sign and not an exact listing.
    const names = s.source.startsWith("URLhaus") ? "files" : "host";
    listings.push({ source: s.source, names, shared });
  }
  return listings;
}

/** Null rather than an error: without it the check still says what it saw. */
async function staffDecision(
  urls: readonly URL[],
): Promise<StaffDecision | null> {
  try {
    return await staffDecisionFor(urls);
  } catch (err) {
    logError("scan", "the staff decision lookup failed", err);
    return null;
  }
}

/** The verdict for a finished scan, from what the scan already fetched. Absent
 *  rather than an error: it is an extra, and must not cost somebody a scan. */
export async function scamCheckForScan(scan: {
  /** Where the page was read from. */
  url: string;
  read: () => PageRead;
  findings: readonly Vulnerability[];
  threatIntel: ThreatIntelSummary | undefined;
  age: DomainAge;
}): Promise<ScamCheck | undefined> {
  try {
    const url = new URL(scan.url);
    const host = url.hostname;
    return judge({
      staff: await staffDecision([url]),
      listings: listingsOf(host, scan.findings, scan.threatIntel),
      listsReached: (scan.threatIntel?.reachableCount ?? 0) > 0,
      age: scan.age,
      lookalike: lookalikeOf(host),
      // A scan never leaves the site it was given.
      sites: 1,
      ...scan.read(),
    });
  } catch (err) {
    logError("scan", "the scam check failed", err);
    return undefined;
  }
}

export interface LinkCheck extends ScamCheck {
  /** The registrable domain the link ends on, or null for a bare address. */
  domain: string | null;
  /** The addresses in order, safe to show: no query, which is where private
   *  links keep their tokens. */
  chain: { address: string; status: number | null }[];
  stopped: StopReason | null;
  /** The address the chain ends on, as a report names it (reportableLink). */
  end: string;
}

const MAX_SHOWN = 300;

function shown(url: URL): string {
  // host, not href: it leaves out a name and password written before the @.
  const address = `${url.protocol}//${url.host}${url.pathname}${url.search ? "?..." : ""}`;
  return address.length > MAX_SHOWN
    ? `${address.slice(0, MAX_SHOWN)}...`
    : address;
}

export async function checkLink(
  start: URL,
  allowed: (url: URL) => Promise<boolean>,
): Promise<LinkCheck> {
  const trace = await traceLink(start, allowed);
  const end = trace.hops.at(-1)!.url;
  // Never look up an address we refused to visit: it may be a private one.
  const askable = trace.hops.filter((h) => h.status !== null).map((h) => h.url);
  if (trace.stopped !== "refused" && !askable.includes(end)) askable.push(end);

  // The path is part of what a list names; the query is where tokens live.
  const asked = [askable[0], askable.at(-1)]
    .filter((u) => u !== undefined)
    .map((u) => `${u.origin}${u.pathname}`)
    .filter((u, i, all) => all.indexOf(u) === i);
  const [staff, age, ...reputations] = await Promise.all([
    staffDecision(trace.hops.map((h) => h.url)),
    trace.stopped === "refused"
      ? ({ notChecked: "ageFailed" } as const)
      : domainAge(end.hostname),
    ...asked.map(gatherReputation),
  ]);

  const read: PageRead = trace.page
    ? readPage(
        end.href,
        trace.page.status,
        trace.page.headers,
        trace.page.body,
        trace.page.cut,
      )
    : { page: null, unread: "pageUnreachable" };
  const isAddress = isIP(end.hostname.replace(/^\[|\]$/g, "")) !== 0;

  return {
    ...judge({
      staff,
      listings: reputations.flatMap((r, i) =>
        listingsOf(new URL(asked[i]!).hostname, r.findings, r.summary),
      ),
      listsReached: reputations.some(
        (r) => (r.summary?.reachableCount ?? 0) > 0,
      ),
      age,
      lookalike: isAddress ? null : lookalikeOf(end.hostname),
      sites: new Set(trace.hops.map((h) => registrableDomain(h.url.hostname)))
        .size,
      ...read,
    }),
    domain: isAddress ? null : registrableDomain(end.hostname),
    chain: trace.hops.map((h) => ({ address: shown(h.url), status: h.status })),
    stopped: trace.stopped,
    end: reportableLink(end),
  };
}
