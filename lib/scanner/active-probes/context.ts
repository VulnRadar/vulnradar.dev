/**
 * What the probes added in 4.1 share: the places on a page that take a value,
 * one way to send a value there, and one request budget.
 *
 * These probes only ever send a GET, to a URL the page itself showed, on the
 * proven host. They never submit a POST form and never touch a link that signs
 * out or deletes (auth/logout-guard.ts), so nothing they send is a write the
 * site did not already offer to any visitor who follows a link.
 */
import { randomInt } from "node:crypto";
import type { ProvenTarget } from "@/lib/domains/target-proof";
import {
  CONFIG_SCANNER_ACTIVE_PROBE_MAX_REQUESTS,
  CONFIG_SCANNER_ACTIVE_PROBE_SCAN_MAX_REQUESTS,
} from "@/lib/config/config-values";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import type { ActiveProbeId } from "../active-probe-catalog";
import { findAllForms } from "../auth/form-parser";
import { blockedForAuthenticatedRequest } from "../auth/logout-guard";
import { openTags } from "../checks/_tag-scan";
import {
  decodeEntities,
  startTagAttributes,
  tokenize,
} from "../html/tokenizer";
import { stopReasonOf } from "../probe-runner";
import { pinToResolvedIp, safeFetch, validateScanTarget } from "../safe-fetch";
import type { Vulnerability } from "../types";
import {
  REQUEST_TIMEOUT_MS,
  USER_AGENT,
  probeSignal,
  readProbeBody,
} from "./shared";

/** One parameter of one GET address the page showed. */
export interface InjectionPoint {
  url: string;
  param: string;
  /** The value the site itself uses there, or "1" for an empty form field. */
  value: string;
}

export interface ProbeAnswer {
  status: number;
  headers: Headers;
  body: string;
  /** From sending the request to having read the whole answer. */
  ms: number;
}

interface ScanTally {
  sent: number;
  /** probe + address + parameter, so a crawl tests a shared menu link once. */
  tested: Set<string>;
}

// Keyed by the proof, which is issued once per scan and shared by the pages of
// a crawl, so the cap below holds for the whole scan.
const tallies = globalSingleton(
  "vulnradar.active-probes.tallies",
  () => new WeakMap<ProvenTarget, ScanTally>(),
);

export interface ProbeContext {
  /** Untested points for this probe, claimed for it. */
  claim(
    probe: ActiveProbeId,
    accepts?: (point: InjectionPoint) => boolean,
  ): InjectionPoint[];
  /**
   * The answer to `point` carrying `value`, or null when it was not sent or
   * did not arrive. Redirects are returned, never followed.
   */
  send(
    probe: ActiveProbeId,
    point: InjectionPoint,
    value: string,
  ): Promise<ProbeAnswer | null>;
  /** True once a request was refused: the probes did not finish. */
  readonly incomplete: boolean;
}

export type ContextProbe = (ctx: ProbeContext) => Promise<Vulnerability[]>;

/** Every GET parameter the page shows: its own, its links' and its forms'. */
export function injectionPoints(html: string, pageUrl: string) {
  const host = new URL(pageUrl).host;
  const points = new Map<string, InjectionPoint>();
  const add = (address: string, params?: Iterable<string>) => {
    let url: URL;
    try {
      url = new URL(address, pageUrl);
    } catch {
      return;
    }
    if (url.host !== host || !/^https?:$/.test(url.protocol)) return;
    if (blockedForAuthenticatedRequest(url.href)) return;
    url.hash = "";
    for (const param of params ?? url.searchParams.keys()) {
      const key = pointKey(url, param);
      if (points.has(key)) continue;
      points.set(key, {
        url: url.href,
        param,
        value: url.searchParams.get(param) || "1",
      });
    }
  };

  add(pageUrl);
  for (const form of findAllForms(html, pageUrl)) {
    if (form.method !== "GET") continue;
    const url = new URL(form.action);
    for (const [name, value] of Object.entries(form.hiddenFields))
      url.searchParams.set(name, value);
    for (const name of form.testableFields) url.searchParams.set(name, "1");
    add(url.href, form.testableFields);
  }
  for (const tag of openTags(html, "a", Infinity)) {
    const { href } = startTagAttributes(tag);
    if (href?.includes("?")) add(href);
  }
  return [...points.values()];
}

function pointKey(url: URL, param: string): string {
  return `${url.origin}${url.pathname}?${param}`;
}

/** Null when the page could not be read, so there was nothing to test. */
export async function createProbeContext(
  url: string,
  proof: ProvenTarget,
  deadlineAt: number,
  cancelSignal?: AbortSignal,
): Promise<ProbeContext | null> {
  const safety = await validateScanTarget(url);
  // No address means nothing to pin to, and an unpinned request could land
  // somewhere the proof does not cover.
  if (!safety.safe || !safety.resolvedIp || cancelSignal?.aborted) return null;
  const { resolvedIp } = safety;

  let pageHtml: string;
  try {
    const res = await safeFetch(
      url,
      {
        headers: { "User-Agent": USER_AGENT },
        signal: probeSignal(cancelSignal),
      },
      [new URL(url).hostname],
    );
    if (!res.ok) return null;
    pageHtml = await readProbeBody(res);
  } catch {
    return null;
  }

  const points = injectionPoints(pageHtml, url);
  const tally = tallies.get(proof) ?? { sent: 0, tested: new Set() };
  tallies.set(proof, tally);
  const sentBy = new Map<ActiveProbeId, number>();
  let stopped = false;
  let incomplete = false;

  return {
    get incomplete() {
      return incomplete;
    },
    claim(probe, accepts = () => true) {
      return points.filter((point) => {
        const key = `${probe} ${pointKey(new URL(point.url), point.param)}`;
        if (tally.tested.has(key) || !accepts(point)) return false;
        tally.tested.add(key);
        return true;
      });
    },
    async send(probe, point, value) {
      const left = deadlineAt - Date.now();
      const used = sentBy.get(probe) ?? 0;
      if (
        stopped ||
        cancelSignal?.aborted ||
        left <= 0 ||
        used >= CONFIG_SCANNER_ACTIVE_PROBE_MAX_REQUESTS ||
        tally.sent >= CONFIG_SCANNER_ACTIVE_PROBE_SCAN_MAX_REQUESTS
      ) {
        incomplete = true;
        return null;
      }
      sentBy.set(probe, used + 1);
      tally.sent++;

      const target = new URL(point.url);
      target.searchParams.set(point.param, value);
      const timeout = AbortSignal.timeout(Math.min(left, REQUEST_TIMEOUT_MS));
      const pinned = pinToResolvedIp(target.href, resolvedIp, {
        headers: { "User-Agent": USER_AGENT },
        redirect: "manual",
        signal: cancelSignal
          ? AbortSignal.any([timeout, cancelSignal])
          : timeout,
      });
      const sentAt = performance.now();
      try {
        // Safe: injectionPoints kept this to the host validated above, and it
        // connects to the address that check resolved.
        // codeql[js/request-forgery]
        const res = await fetch(pinned.url, pinned.init);
        const body = await readProbeBody(res);
        const answer = {
          status: res.status,
          headers: res.headers,
          body,
          ms: performance.now() - sentAt,
        };
        // A site that limits or challenges the scanner gets no more of these,
        // and that answer says nothing about the parameter.
        if (stopReasonOf(answer)) {
          stopped = true;
          incomplete = true;
          return null;
        }
        return answer;
      } catch {
        incomplete = true;
        return null;
      }
    },
  };
}

/**
 * What a visitor would read in an answer, with every value the probe sent
 * taken out, so two answers can be compared though the page repeats the search
 * term. Scripts and styles are left out: nonces and build ids live there.
 */
export function comparableText(
  answer: ProbeAnswer,
  sent: readonly string[],
): string {
  let hidden = false;
  let text = "";
  for (const token of tokenize(answer.body)) {
    if (token.kind === "start")
      hidden = token.tag === "script" || token.tag === "style";
    else if (token.kind === "end") hidden = false;
    else if (token.kind === "text" && !hidden) text += ` ${token.text}`;
  }
  text = decodeEntities(text);
  for (const value of [...sent].sort((a, b) => b.length - a.length))
    text = text.replaceAll(value, "");
  return `${answer.status} ${text.replace(/\s+/g, " ").trim()}`;
}

/** Two different three-digit numbers, so every payload has the same length. */
export function twoNumbers(): [number, number] {
  const a = randomInt(100, 500);
  return [a, a + randomInt(100, 400)];
}
