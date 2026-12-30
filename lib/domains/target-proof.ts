/**
 * Proof that the caller controls the SERVER a scan will hit, not only the name.
 *
 * Verifying a domain (lib/domains/verification.ts) proves control of its DNS
 * zone. That was treated as permission to port-sweep and actively probe every
 * host in the zone, and a zone owner chooses what every name in it resolves
 * to: publish `v1.attacker.example A <someone else's server>` and the sweep
 * went out from this service's IP at a server the caller has nothing to do
 * with (gap-domain-verification-active-gating-1).
 *
 * The binding is the same one ACME HTTP-01 uses. The server at the exact
 * address that will be swept has to answer
 * `GET /.well-known/vulnradar-verify/<token>` for the host with the domain's
 * own verification value, and that address is then pinned for the run: the
 * sweep connects to it and nothing else, so a DNS answer that changes after
 * the proof cannot move the sweep somewhere new.
 *
 * Two refusals come before the request, both from DNS alone:
 *   - a host whose CNAME chain leaves the verified zone. The addresses at the
 *     end of an out-of-zone hop belong to whoever runs that zone (a CDN, a
 *     SaaS, a stranger), and one tenant serving a file on a shared edge does
 *     not make sweeping the edge's address theirs to authorize.
 *   - a host that resolves to any non-public address, the same fail-closed
 *     rule the sweep itself applies.
 *
 * The plan also allowed a second route: accept a host that resolves inside an
 * A/AAAA set recorded at verification time. That is not built. The domains
 * table has no column for it, and recorded from DNS it would not bind to the
 * server anyway: point the apex at the victim before verifying and the
 * victim's address IS the recorded set.
 *
 * Every refusal carries DOMAIN_NOT_VERIFIED, the code the scan routes already
 * return for an unverified domain, so a client needs no new case.
 */

import { lookup, resolveCname } from "node:dns/promises";
import { isIP } from "node:net";
import { findVerifiedDomainForHost, isUrlOwnedByUser } from "./scope";
import { firstHopOutsideZone } from "./covering";
import { verificationRecordValue } from "./verification";
import pool from "@/lib/database/db";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import {
  isPrivateIP,
  pinToResolvedIp,
  runPinnedToAddress,
} from "@/lib/scanner/safe-fetch";
import { readBoundedBody } from "@/lib/scanner/read-bounded-body";
import { SCANNER_UA } from "@/lib/scanner/user-agent";
import { targetProofPath } from "./target-proof-path";

export { TARGET_PROOF_PATH_PREFIX, targetProofPath } from "./target-proof-path";

/** A host the caller proved, and the one address the proof came from. */
export interface ProvenTarget {
  readonly host: string;
  readonly ip: string;
  readonly domainId: number;
  readonly domain: string;
  /** Forms this scan's form tests have sent. A proof is issued once per scan,
   *  and the pages of a crawl share it. */
  readonly testedForms?: Set<string>;
}

export type TargetProofResult =
  | { ok: true; target: ProvenTarget }
  | { ok: false; code: "DOMAIN_NOT_VERIFIED"; reason: string };

// Only proveTargetControl adds to this, so a caller cannot hand the sweep an
// object literal with an address of its choosing and call it a proof. One set
// per process, not per bundled copy: a proof issued by the route's copy of
// this module has to be recognised by the copy port-scan.ts imports.
const issued = globalSingleton(
  "vulnradar.targetProof.issued",
  () => new WeakSet<object>(),
);

// Proofs good for a port sweep and nothing else (proveSweepTarget).
const issuedForSweep = globalSingleton(
  "vulnradar.targetProof.issuedForSweep",
  () => new WeakSet<object>(),
);

/** Whether `value` is a proof this module issued, rather than a look-alike. */
export function isProvenTarget(value: unknown): value is ProvenTarget {
  return typeof value === "object" && value !== null && issued.has(value);
}

/** Whether `value` is a proof a port sweep may use. */
export function isSweepTarget(value: unknown): value is ProvenTarget {
  return (
    isProvenTarget(value) ||
    (typeof value === "object" && value !== null && issuedForSweep.has(value))
  );
}

// A chain longer than this is a loop or a misconfiguration, and either way
// nothing a proof should be built on.
const MAX_CNAME_HOPS = 8;
const PROOF_FETCH_TIMEOUT_MS = 5_000;
// The expected body is under 100 bytes. Anything far past that is a page, not
// a proof, and is not worth reading to the end.
const PROOF_BODY_MAX_BYTES = 4_096;

function refuse(reason: string): TargetProofResult {
  return { ok: false, code: "DOMAIN_NOT_VERIFIED", reason };
}

function isNoAnswer(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "ENODATA" || code === "ENOTFOUND";
}

/**
 * The names `host` is an alias for, in order. `ok: false` when DNS could not
 * say: a resolver failure is not evidence the chain is clean.
 */
async function walkCnameChain(
  host: string,
): Promise<{ ok: true; chain: string[] } | { ok: false }> {
  const chain: string[] = [];
  let name = host;
  for (let hop = 0; hop < MAX_CNAME_HOPS; hop++) {
    let answer: string[];
    try {
      answer = await resolveCname(name);
    } catch (err) {
      return isNoAnswer(err) ? { ok: true, chain } : { ok: false };
    }
    const next = answer[0]?.toLowerCase().replace(/\.$/, "");
    if (!next) return { ok: true, chain };
    if (next === host || chain.includes(next)) return { ok: false };
    chain.push(next);
    name = next;
  }
  return { ok: false };
}

function bodyCarriesProof(body: string, expected: string): boolean {
  return body.split(/\r?\n/).some((line) => line.trim() === expected);
}

/**
 * Whether the server at `ip` serves the proof for `host`. HTTPS first, since
 * most hosts redirect port 80 there, then plain HTTP. Redirects are never
 * followed: a 3xx would hand the answer to another server, possibly at another
 * address, and the point is what THIS address says.
 */
async function serverAnswersProof(
  host: string,
  ip: string,
  token: string,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  const expected = verificationRecordValue(token);
  for (const scheme of ["https", "http"]) {
    const timeout = AbortSignal.timeout(PROOF_FETCH_TIMEOUT_MS);
    const pinned = pinToResolvedIp(
      `${scheme}://${host}${targetProofPath(token)}`,
      ip,
      {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": SCANNER_UA },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      },
    );
    try {
      const res = await fetch(pinned.url, pinned.init);
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => {});
        continue;
      }
      const body = await readBoundedBody(
        res,
        PROOF_BODY_MAX_BYTES,
        PROOF_FETCH_TIMEOUT_MS,
      );
      if (bodyCarriesProof(body.text, expected)) return true;
    } catch {
      // Refused, reset, timed out or a bad certificate: no proof on this
      // scheme, so try the next one.
    }
  }
  return false;
}

/**
 * Prove that `userId` controls the server `host` resolves to, and pin it.
 *
 * Call this immediately before the intrusive work and use `target.ip` for it.
 * Never throws: every failure, including a database or resolver error, is a
 * refusal with a reason a person can act on.
 */
export async function proveTargetControl(
  host: string,
  userId: number,
  options: { signal?: AbortSignal } = {},
): Promise<TargetProofResult> {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  if (!name) return refuse("The target has no hostname.");
  if (isIP(name.replace(/^\[|\]$/g, "")) !== 0) {
    return refuse(
      "A raw IP address has no domain to verify. Scan it by a hostname inside a domain you have verified.",
    );
  }

  let match: { id: number; domain: string } | null;
  let token: string | undefined;
  try {
    match = await findVerifiedDomainForHost(name, userId);
    if (match) {
      const row = await pool.query<{ verification_token: string }>(
        `SELECT verification_token FROM domains
          WHERE id = $1 AND status = 'verified'`,
        [match.id],
      );
      token = row.rows[0]?.verification_token;
    }
  } catch (err) {
    console.error(
      "[domains] Target proof lookup failed (failing closed):",
      err,
    );
    return refuse(
      "Domain verification could not be checked right now. Try again in a moment.",
    );
  }
  if (!match || !token) {
    return refuse(
      `No verified domain covers ${name}. Verify ownership of this domain (or its parent) on the Attack surface page (/attack-surface).`,
    );
  }

  const cnames = await walkCnameChain(name);
  if (!cnames.ok) {
    return refuse(
      `Could not follow the DNS aliases for ${name}, so the server behind it could not be confirmed. Try again in a moment.`,
    );
  }
  const outside = firstHopOutsideZone(cnames.chain, match.domain);
  if (outside) {
    return refuse(
      `${name} is an alias for ${outside}, which is outside ${match.domain}. Port sweeps and active probes only run against servers inside the domain you verified.`,
    );
  }

  let addresses: string[];
  try {
    addresses = (await lookup(name, { all: true })).map((a) => a.address);
  } catch {
    addresses = [];
  }
  if (addresses.length === 0) {
    return refuse(`${name} did not resolve to any address.`);
  }
  if (addresses.some((a) => isPrivateIP(a))) {
    return refuse(`${name} resolves to an internal address.`);
  }
  const ip = addresses[0];

  if (!(await serverAnswersProof(name, ip, token, options.signal))) {
    return refuse(
      `Verifying ${match.domain} proves you control its DNS, not the server ${name} points to. Prove the server at ${ip} is yours: serve the text ${verificationRecordValue(token)} at https://${name}${targetProofPath(token)} (or over http), then try again.`,
    );
  }

  const target: ProvenTarget = Object.freeze({
    host: name,
    ip,
    domainId: match.id,
    domain: match.domain,
    testedForms: new Set<string>(),
  });
  issued.add(target);
  return { ok: true, target };
}

/**
 * proveTargetControl for a port sweep, which a subdomain may also pass on the
 * verified domain's own proof when both names share the proven address. A
 * sweep opens connections to an address, so sweeping it under the second name
 * reaches nothing the owner could not already sweep under the first.
 *
 * Not for probes or logins. Those go to whatever answers for the NAME, and
 * behind a proxy or on shared hosting two names at one address can be two
 * different servers, one of them somebody else's.
 */
export async function proveSweepTarget(
  host: string,
  userId: number,
  options: { signal?: AbortSignal } = {},
): Promise<TargetProofResult> {
  const own = await proveTargetControl(host, userId, options);
  if (own.ok) return own;
  try {
    const name = host.trim().toLowerCase().replace(/\.$/, "");
    const match = await findVerifiedDomainForHost(name, userId);
    if (!match || match.domain === name) return own;
    const main = await proveTargetControl(match.domain, userId, options);
    if (!main.ok) return own;
    const addresses = (await lookup(name, { all: true })).map((a) => a.address);
    if (!addresses.includes(main.target.ip)) return own;
    const target: ProvenTarget = Object.freeze({ ...main.target, host: name });
    issuedForSweep.add(target);
    return { ok: true, target };
  } catch {
    return own;
  }
}

/**
 * The proof for a scan URL, with the verified-domain check first:
 * isUrlOwnedByUser also honours FEATURE_DOMAIN_VERIFICATION, which
 * proveTargetControl alone does not read. This is what the routes ask before
 * active probes or a form login, and what the per-target limit's owner
 * exemption asks, so a zone owner who pointed a name at someone else's server
 * gets neither the probes nor a way past the limit.
 */
export async function proveUrlTarget(
  url: string,
  userId: number,
): Promise<TargetProofResult> {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return refuse("The target is not a valid URL.");
  }
  if (!(await isUrlOwnedByUser(url, userId))) {
    return refuse(
      `No verified domain covers ${host}. Verify ownership of this domain (or its parent) on the Attack surface page (/attack-surface).`,
    );
  }
  return proveTargetControl(host, userId);
}

/**
 * Run `fn` with every request it makes confined to the proven server: the
 * host `url` names, at the address that served the proof, with no further DNS
 * lookup. Null when `proof` is not an issued proof for that host, so the
 * caller does nothing rather than probing an address nobody proved.
 */
export function onProvenTarget<T>(
  proof: unknown,
  url: string,
  fn: (target: ProvenTarget) => Promise<T>,
): Promise<T> | null {
  if (!hasProofFor(proof, url)) return null;
  return runPinnedToAddress(proof.host, proof.ip, () => fn(proof));
}

/** Whether `proof` is an issued proof for the host `url` names: the test
 *  onProvenTarget applies before it lets anything run. */
export function hasProofFor(
  proof: unknown,
  url: string,
): proof is ProvenTarget {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return false;
  }
  return isProvenTarget(proof) && proof.host === host;
}
