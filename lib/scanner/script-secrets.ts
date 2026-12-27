import { SCANNER_UA } from "./user-agent";
import { extractCheckId } from "./check-id";
import { runSyncChecksYielding } from "./engine";
import { startTagAt } from "./html/tokenizer";
import {
  describeResponse,
  isHtmlContentType,
  type ResponseInfo,
} from "./response-scope";
import { safeFetch } from "./safe-fetch";
import { safeReadBody } from "./read-bounded-body";
import type { Vulnerability } from "./types";

/**
 * Keys that ship inside the site's own script files. The page checks read the
 * HTML only, and a build tool puts a leaked key in main.js, not in the page.
 *
 * Reads what a browser loading the page would load anyway, from the page's own
 * host, and runs the provider key checks the page already gets. Only the high
 * and critical ones: a Firebase or Sentry browser key belongs in a script.
 */

export const MAX_SCRIPT_FILES = 20;
const MAX_SCRIPT_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 5000;
const TOTAL_TIMEOUT_MS = 12_000;
const IN_FLIGHT = 4;
const MAX_TAGS = 1000;
const MAX_TAG_CHARS = 4000;

const PROVIDER_KEY = /^(?:client-)?secret-/;
const NOT_A_PROVIDER = "secret-generic-high-entropy-value";

/** Only for a page the site served, and only when secrets were asked for. */
export function readsScriptFiles(
  scanners: readonly string[] | null | undefined,
  info: ResponseInfo | undefined,
): boolean {
  return (
    info?.verdict.kind === "page" &&
    isHtmlContentType(info.contentType) &&
    (!scanners?.length || scanners.includes("secrets-extended"))
  );
}

/** The page's own copy of a finding wins: it says where on the page it is. */
export function withoutKnownIds(
  findings: Vulnerability[],
  known: readonly Vulnerability[],
): Vulnerability[] {
  const ids = new Set(known.map((f) => f.id));
  return findings.filter((f) => !ids.has(f.id));
}

/** The scripts a page loads from its own host, in page order, each once. */
export function ownScriptUrls(pageUrl: string, body: string): string[] {
  const host = new URL(pageUrl).host;
  const urls = new Set<string>();
  let tags = 0;
  let readTo = 0;
  for (const { 0: open, index } of body.matchAll(/<(?:script|link)\s/gi)) {
    // Inside the tag just read, so it is not a tag of its own.
    if (index < readTo) continue;
    if (++tags > MAX_TAGS) break;
    const { attrs, end } = startTagAt(body.slice(index, index + MAX_TAG_CHARS));
    readTo = index + end;
    const ref = /script/i.test(open)
      ? attrs.src
      : attrs.rel?.toLowerCase() === "modulepreload"
        ? attrs.href
        : undefined;
    if (!ref) continue;
    try {
      const url = new URL(ref, pageUrl);
      url.hash = "";
      if (/^https?:$/.test(url.protocol) && url.host === host)
        urls.add(url.href);
    } catch {
      /* not an address */
    }
  }
  return [...urls];
}

/**
 * One finding for each kind of key found, naming the file it is in. `identity`
 * is the scanned URL: ids are keyed on it, so a triage mark survives a rebuild
 * that renames the file. `alreadyRead` lets the pages of a crawl share the
 * files they have in common. Never rejects.
 */
export async function findScriptSecrets(
  identity: string,
  pageUrl: string,
  body: string,
  opts: {
    signal?: AbortSignal;
    alreadyRead?: Set<string>;
    /** Called when a check on a file was stopped, so that file is not clean. */
    onCutOff?: () => void;
  } = {},
): Promise<Vulnerability[]> {
  const found = new Map<string, Vulnerability>();
  try {
    const read = opts.alreadyRead ?? new Set<string>();
    const urls = ownScriptUrls(pageUrl, body)
      .filter((u) => !read.has(u))
      .slice(0, MAX_SCRIPT_FILES);
    for (const u of urls) read.add(u);
    const deadline = AbortSignal.timeout(TOTAL_TIMEOUT_MS);
    const signal = opts.signal
      ? AbortSignal.any([opts.signal, deadline])
      : deadline;
    let bytes = 0;
    let refused = false;

    const readOne = async (url: string): Promise<void> => {
      const res = await safeFetch(
        url,
        {
          headers: { "User-Agent": SCANNER_UA, Accept: "*/*" },
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(FETCH_TIMEOUT_MS),
          ]),
        },
        [new URL(url).hostname],
      );
      if (res.status === 429 || res.status === 403) refused = true;
      const type = res.headers.get("content-type") ?? "";
      // A single-page app answers a file that is gone with its HTML shell.
      if (!res.ok || isHtmlContentType(type.toLowerCase())) {
        void res.body?.cancel().catch(() => {});
        return;
      }
      const code = await safeReadBody(res, MAX_SCRIPT_BYTES, FETCH_TIMEOUT_MS);
      bytes += code.length;
      const { findings, checksErrored } = await runSyncChecksYielding(
        identity,
        res.headers,
        code,
        ["secrets-extended"],
        undefined,
        url,
        describeResponse(res.status, res.headers, code),
      );
      if (checksErrored > 0) opts.onCutOff?.();
      for (const f of findings) {
        const check = extractCheckId(f.id);
        if (!PROVIDER_KEY.test(check) || check === NOT_A_PROVIDER) continue;
        if (f.severity !== "critical" && f.severity !== "high") continue;
        if (found.has(f.id)) continue;
        found.set(f.id, {
          ...f,
          evidence: `Script file ${url}: ${f.evidence}`,
        });
      }
    };

    const next = urls.values();
    await Promise.all(
      Array.from({ length: IN_FLIGHT }, async () => {
        for (const url of next) {
          if (refused || signal.aborted || bytes >= MAX_TOTAL_BYTES) return;
          await readOne(url).catch(() => {
            /* unreachable or refused: this file was not read */
          });
        }
      }),
    );
  } catch {
    /* an unreadable page address: nothing to read */
  }
  return [...found.values()];
}
