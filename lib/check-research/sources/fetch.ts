/**
 * The only outbound path of check research.
 *
 * Every URL is built here from a constant origin and path plus encoded query
 * parameters, or a JSON body for OSV. Nothing a model, an advisory or a setting
 * says ever becomes part of a URL: an advisory's own reference links are
 * stored as text and never fetched, and the one id that goes into a path (OSV
 * /vulns/{id}) has to match a strict pattern first. A redirect fails the
 * request instead of being followed, so an answer from one of these hosts
 * cannot send the server anywhere else.
 *
 * Research asks about a product, never about a scanned host or a version a
 * scan observed, so nothing about any scan or user leaves the server.
 *
 * It never throws: a source that is down, slow, rate limited or unreachable (a
 * self-hosted server with no outbound internet) is a failed result with its
 * reason, and the caller carries on with the other sources.
 */

import { readBoundedBody } from "@/lib/scanner/read-bounded-body";
import { SCANNER_UA_PRODUCT } from "@/lib/scanner/user-agent";

const MB = 1024 * 1024;

const KEV_URL =
  "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
const NVD_URL = "https://services.nvd.nist.gov/rest/json/cves/2.0";
const OSV_URL = "https://api.osv.dev/v1";

/** Every request this module makes starts with one of these. */
export const SOURCE_URL_PREFIXES = [
  "https://www.cisa.gov/",
  `${NVD_URL}?`,
  `${OSV_URL}/`,
] as const;

const LIMITS = {
  // The whole catalog, about 2 MB today.
  kev: { maxBytes: 8 * MB, timeoutMs: 30_000 },
  nvd: { maxBytes: 4 * MB, timeoutMs: 30_000 },
  osv: { maxBytes: 4 * MB, timeoutMs: 20_000 },
} as const;

/** An OSV advisory id, the only caller-supplied text that reaches a path. */
export const OSV_ID_PATTERN = /^[A-Z][A-Z0-9]*-[A-Za-z0-9-]{4,60}$/;

export interface OsvQueryBody {
  package: { name: string; ecosystem: string };
  page_token?: string;
}

export type SourceRequest =
  | { source: "kev" }
  | { source: "nvd"; params: Readonly<Record<string, string>> }
  | { source: "osv-query"; body: OsvQueryBody }
  | { source: "osv-vuln"; id: string };

export type FetchResult =
  { ok: true; data: unknown } | { ok: false; error: string };

/**
 * What one source gave a run. `partial` is a source that answered but was cut
 * off (its request cap, or a failure after the first pages); what it had
 * gathered by then is kept.
 */
export interface SourceOutcome<T> {
  status: "ok" | "partial" | "failed";
  error?: string;
  data: T;
}

function describe(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return "timed out";
    }
    // undici puts the reason (a refused redirect, DNS, TLS) on `cause`.
    const cause = (err as { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message) return cause.message;
    return err.message;
  }
  return String(err);
}

export async function fetchSource(req: SourceRequest): Promise<FetchResult> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": `${SCANNER_UA_PRODUCT} (Check Research)`,
  };
  let url: string;
  let body: string | undefined;
  let limits: { maxBytes: number; timeoutMs: number };

  switch (req.source) {
    case "kev":
      url = KEV_URL;
      limits = LIMITS.kev;
      break;
    case "nvd": {
      url = `${NVD_URL}?${new URLSearchParams(req.params).toString()}`;
      limits = LIMITS.nvd;
      // Read fresh so a key set after boot takes effect; it raises the rate limit.
      const apiKey = process.env.NVD_API_KEY;
      if (apiKey) headers.apiKey = apiKey;
      break;
    }
    case "osv-query":
      url = `${OSV_URL}/query`;
      limits = LIMITS.osv;
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(req.body);
      break;
    case "osv-vuln":
      if (!OSV_ID_PATTERN.test(req.id)) {
        return { ok: false, error: "advisory id refused" };
      }
      url = `${OSV_URL}/vulns/${encodeURIComponent(req.id)}`;
      limits = LIMITS.osv;
      break;
  }

  try {
    const res = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(limits.timeoutMs),
    });
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return {
        ok: false,
        error:
          res.status === 429 ? "HTTP 429 (rate limited)" : `HTTP ${res.status}`,
      };
    }
    if (!/\bjson\b/i.test(res.headers.get("content-type") ?? "")) {
      void res.body?.cancel().catch(() => {});
      return { ok: false, error: "answer was not JSON" };
    }
    const { text, truncated } = await readBoundedBody(
      res,
      limits.maxBytes,
      limits.timeoutMs,
    );
    if (truncated) {
      return {
        ok: false,
        error: `answer cut short or over ${limits.maxBytes / MB} MB`,
      };
    }
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}
