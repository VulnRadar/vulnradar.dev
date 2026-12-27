/**
 * What a site answers for a path that does not exist, so a path probe can tell
 * a real file from the site's way of saying "not here".
 *
 * Path probes are where scanners earn their false-positive reputation. A
 * single-page app answers every path with 200 and its index page, a custom
 * error page is often served with 200, and a probe that reads the status alone
 * reports /.env on every one of them. Before any probe runs, the scan asks the
 * same origin for one random path beside the scanned page and one at the
 * root, and keeps what came back. A probe answer that looks like one of those
 * (same status class, same media type, a body of about the same size and
 * nearly the same text) is not evidence, whatever its status.
 *
 * The baseline is read once per scan: a single-URL scan reads it in the
 * live-fetch branch, and a crawl runs that branch's host half once for the
 * whole crawl, so a crawl reads it once per host.
 */

import { randomBytes } from "crypto";

/** The parts of a probe's answer the baseline compares. */
export interface ProbeAnswerLike {
  url: string;
  status: number;
  headers: Headers;
  body: string;
}

/**
 * How alike two bodies must be, as the share of word triples they have in
 * common, for the probe's answer to count as the baseline. A single-page
 * app's shell measures 1.0 against itself on another path; a real file and
 * that shell measure close to 0. The line sits where a template that echoes a
 * different path, nonce or request id still matches.
 */
export const SOFT_404_SIMILARITY = 0.85;

/**
 * Only the start of a body is compared, and its length is capped at the same
 * point: the exposed-file table reads 8 KB of each answer and the pack probes
 * read more, so anything past this would compare the read limits rather than
 * the pages. A template shows well before it.
 */
export const COMPARED_CHARS = 8192;

/** A token this long is an id, a nonce or a hash, never a word of the page. */
const OPAQUE_TOKEN = /[a-z0-9+/=_-]{24,}/g;

export interface AnswerPrint {
  statusClass: number;
  mediaType: string;
  /** floor(log2(length + 1)): a body twice the size is a different body. */
  lengthBucket: number;
  /** Hashed word triples of the normalised body. */
  shingles: ReadonlySet<number>;
  /** A HEAD answer, or one with no body: only status, type and size compare. */
  bodyless: boolean;
  /**
   * Whether lengthBucket says anything: a body was read, or a Content-Length
   * was declared. A chunked or compressed HEAD answer declares none.
   */
  lengthKnown: boolean;
}

export interface Soft404Side<A extends ProbeAnswerLike = ProbeAnswerLike> {
  answer: A;
  print: AnswerPrint;
}

export interface Soft404Baseline<A extends ProbeAnswerLike = ProbeAnswerLike> {
  /** The random path beside the scanned page first, then the root one. */
  sides: readonly Soft404Side<A>[];
}

function mediaTypeOf(headers: Headers): string {
  return (headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
}

function lengthBucketOf(length: number): number {
  return Math.floor(Math.log2(length + 1));
}

/** FNV-1a, 32 bit: enough to tell word triples apart in one body. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * The body with everything that differs between two answers of one template
 * taken out: the requested path (an error page often echoes it), opaque
 * tokens (nonces, request ids, build hashes) and numbers (timestamps).
 */
function normalise(body: string, url: string): string {
  let text = body.slice(0, COMPARED_CHARS).toLowerCase();
  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {
    /* no path to strip */
  }
  // Only the whole path: a page that happens to contain one segment's word
  // ("config", "metrics") must not lose it.
  if (parsed && parsed.pathname.length > 1) {
    const raw = (parsed.pathname + parsed.search).toLowerCase();
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      /* a malformed escape is compared as sent */
    }
    for (const echo of new Set([raw, decoded]))
      if (echo.length <= 2048) text = text.split(echo).join(" ");
  }
  return text.replace(OPAQUE_TOKEN, "#").replace(/\d+/g, "0");
}

function shinglesOf(text: string): Set<number> {
  const words = text.split(/[^a-z0-9#]+/).filter(Boolean);
  const out = new Set<number>();
  if (words.length < 3) {
    if (words.length > 0) out.add(hash(words.join(" ")));
    return out;
  }
  for (let i = 0; i + 2 < words.length; i++) {
    out.add(hash(`${words[i]} ${words[i + 1]} ${words[i + 2]}`));
  }
  return out;
}

export function printAnswer(answer: ProbeAnswerLike): AnswerPrint {
  const declared = Number(answer.headers.get("content-length"));
  const bodyless = answer.body.length === 0;
  const declaredLength = Number.isFinite(declared) && declared > 0;
  const length = Math.min(
    COMPARED_CHARS,
    bodyless && declaredLength ? declared : answer.body.length,
  );
  return {
    statusClass: Math.floor(answer.status / 100),
    mediaType: mediaTypeOf(answer.headers),
    lengthBucket: lengthBucketOf(length),
    shingles: bodyless
      ? new Set()
      : shinglesOf(normalise(answer.body, answer.url)),
    bodyless,
    lengthKnown: !bodyless || declaredLength,
  };
}

/** Jaccard similarity of two shingle sets; two empty bodies are alike. */
export function similarity(
  a: ReadonlySet<number>,
  b: ReadonlySet<number>,
): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const s of small) if (large.has(s)) shared++;
  return shared / (a.size + b.size - shared);
}

function printsMatch(probe: AnswerPrint, side: AnswerPrint): boolean {
  if (probe.statusClass !== side.statusClass) return false;
  if (probe.mediaType !== side.mediaType) return false;
  // A bodyless answer with no declared length has nothing to compare sizes by.
  const sizesComparable = probe.lengthKnown && side.lengthKnown;
  if (sizesComparable && Math.abs(probe.lengthBucket - side.lengthBucket) > 1)
    return false;
  if (probe.bodyless || side.bodyless) return true;
  return similarity(probe.shingles, side.shingles) >= SOFT_404_SIMILARITY;
}

/** Whether a probe's answer is the site's answer for a path that does not exist. */
export function matchesBaseline(
  answer: ProbeAnswerLike,
  baseline: Soft404Baseline | null,
): boolean {
  if (!baseline || baseline.sides.length === 0) return false;
  const print = printAnswer(answer);
  return baseline.sides.some((side) => printsMatch(print, side.print));
}

function directoryOf(pathname: string): string {
  return pathname.slice(0, pathname.lastIndexOf("/") + 1) || "/";
}

/**
 * The baseline answer to hand a check for a probe at `probeUrl`: the one from
 * the same directory when there is one, else the other.
 */
export function baselineAnswerFor<A extends ProbeAnswerLike>(
  baseline: Soft404Baseline<A> | null,
  probeUrl: string,
): A | null {
  if (!baseline || baseline.sides.length === 0) return null;
  let dir = "/";
  try {
    dir = directoryOf(new URL(probeUrl).pathname);
  } catch {
    /* root */
  }
  const same = baseline.sides.find((side) => {
    try {
      return directoryOf(new URL(side.answer.url).pathname) === dir;
    } catch {
      return false;
    }
  });
  return (same ?? baseline.sides[0]!).answer;
}

/**
 * The random paths to ask for: one in the scanned page's directory and one at
 * the root, or only the root one when the page is at the root.
 */
export function baselineUrls(
  scannedUrl: string,
  token: string = randomBytes(8).toString("hex"),
): string[] {
  const page = new URL(scannedUrl);
  const root = new URL(`/${token}`, page.origin).href;
  const dir = directoryOf(page.pathname);
  if (dir === "/") return [root];
  return [new URL(`${dir}${token}`, page.origin).href, root];
}

/**
 * Ask the origin for its random paths through `fetchAnswer`, the same fetch the
 * probes use so the two are comparable. A side that fails is left out; with
 * neither, there is no baseline and every probe is judged as it was before.
 */
export async function readSoft404Baseline<A extends ProbeAnswerLike>(
  scannedUrl: string,
  fetchAnswer: (url: string) => Promise<A>,
): Promise<Soft404Baseline<A> | null> {
  let urls: string[];
  try {
    urls = baselineUrls(scannedUrl);
  } catch {
    return null;
  }
  const settled = await Promise.allSettled(urls.map((u) => fetchAnswer(u)));
  const sides: Soft404Side<A>[] = [];
  for (const r of settled) {
    if (r.status !== "fulfilled") continue;
    try {
      sides.push({ answer: r.value, print: printAnswer(r.value) });
    } catch {
      /* an answer without the parts to compare is no baseline */
    }
  }
  return sides.length > 0 ? { sides } : null;
}
