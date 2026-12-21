/**
 * The API quality report's methods item (lib/scanner/api-quality): one
 * OPTIONS with an Origin header and one TRACE to the scanned URL, reporting
 * the Allow header, the CORS answer to that Origin, and whether TRACE echoes
 * the request back.
 *
 * Active, so it runs only when the scan names active-probes:api-methods, and
 * only inside the server proof the API quality pass enters
 * (lib/domains/target-proof.ts onProvenTarget). It produces no finding: the answers go into the report. The existing
 * http-methods probe keeps reporting TRACE as a finding.
 *
 * fetch refuses TRACE outright ("'TRACE' HTTP method is unsupported"), so the
 * requests go through safe-fetch's PinnedDispatcher directly: the same socket
 * pinned to the address validateScanTarget approved, the hostname in Host and
 * SNI, and a read capped at a few kilobytes.
 */

import { randomBytes } from "node:crypto";
import { PinnedDispatcher, validateScanTarget } from "../safe-fetch";
import { REQUEST_TIMEOUT_MS, USER_AGENT } from "./shared";

/** An echo of one request is a few hundred bytes; nothing past this is read. */
const MAX_ANSWER_BYTES = 8192;

/** .test is reserved (RFC 2606), so this Origin can never be a real site. */
export const API_METHODS_ORIGIN = "https://api-quality-probe.vulnradar.test";

export interface RawRequest {
  method: "OPTIONS" | "TRACE" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: string;
}

export interface RawAnswer {
  status: number;
  headers: Headers;
  body: string;
}

export type RawSend = (
  request: RawRequest,
  signal?: AbortSignal,
) => Promise<RawAnswer>;

/**
 * Send one request to the address validateScanTarget approves for its host,
 * and nowhere else: no redirect is followed, and the answer is read to
 * MAX_ANSWER_BYTES within REQUEST_TIMEOUT_MS.
 */
export const sendPinned: RawSend = async (request, signal) => {
  const target = new URL(request.url);
  if (target.protocol !== "http:" && target.protocol !== "https:")
    throw new Error("Only http and https targets are probed.");
  const safety = await validateScanTarget(target.href);
  if (!safety.safe || !safety.resolvedIp)
    throw new Error("The target address is not allowed.");
  const dispatcher = new PinnedDispatcher(target.hostname, safety.resolvedIp);

  return new Promise<RawAnswer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let status = 0;
    const headers = new Headers();
    let abort: ((reason?: unknown) => void) | undefined;
    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCancel);
      settle();
    };
    const answer = (): RawAnswer => ({
      status,
      headers,
      body: Buffer.concat(chunks)
        .subarray(0, MAX_ANSWER_BYTES)
        .toString("utf8"),
    });
    const timer = setTimeout(
      () => abort?.(new Error("The probe timed out.")),
      REQUEST_TIMEOUT_MS,
    );
    const onCancel = () => abort?.(new Error("The scan was cancelled."));
    signal?.addEventListener("abort", onCancel, { once: true });

    dispatcher.dispatch(
      {
        origin: target.origin,
        path: `${target.pathname}${target.search}`,
        method: request.method,
        headers: {
          ...request.headers,
          "user-agent": USER_AGENT,
          ...(request.body !== undefined
            ? { "content-length": String(Buffer.byteLength(request.body)) }
            : {}),
        },
        body: request.body ?? null,
      },
      {
        onConnect(a) {
          abort = a;
          if (signal?.aborted) a(new Error("The scan was cancelled."));
        },
        onHeaders(code, raw) {
          status = code;
          for (let i = 0; i + 1 < raw.length; i += 2) {
            try {
              headers.append(
                raw[i]!.toString("latin1"),
                raw[i + 1]!.toString("latin1"),
              );
            } catch {
              /* a header value fetch would refuse is left out */
            }
          }
          return true;
        },
        onData(chunk) {
          chunks.push(chunk);
          size += chunk.length;
          // Enough read: what is in hand is the answer, and the rest is not
          // downloaded.
          if (size >= MAX_ANSWER_BYTES) {
            finish(() => resolve(answer()));
            abort?.(new Error("Read enough."));
          }
          return true;
        },
        onComplete() {
          finish(() => resolve(answer()));
        },
        onError(err) {
          finish(() => reject(err));
        },
      },
    );
  });
};

export interface MethodsProbeResult {
  /** The OPTIONS answer's status, or null when it got none. */
  optionsStatus: number | null;
  allow: string | null;
  /** What the OPTIONS answer said to API_METHODS_ORIGIN. */
  allowOrigin: string | null;
  allowCredentials: string | null;
  /** The TRACE answer's status, or null when it got none. */
  traceStatus: number | null;
  /** TRACE came back with this probe's own marker header in the body. */
  traceEchoes: boolean;
}

/**
 * OPTIONS then TRACE to `url`. Null when neither got an answer, which the
 * report shows as not checked rather than as a clean result.
 */
export async function probeApiMethods(
  url: string,
  options: { send?: RawSend; signal?: AbortSignal } = {},
): Promise<MethodsProbeResult | null> {
  const { send = sendPinned, signal } = options;
  const marker = randomBytes(8).toString("hex");
  const ask = (request: RawRequest) =>
    signal?.aborted
      ? Promise.resolve(null)
      : send(request, signal).catch(() => null);

  const optionsAnswer = await ask({
    method: "OPTIONS",
    url,
    headers: {
      origin: API_METHODS_ORIGIN,
      "access-control-request-method": "GET",
    },
  });
  const trace = await ask({
    method: "TRACE",
    url,
    headers: { "x-vulnradar-trace": marker },
  });
  if (!optionsAnswer && !trace) return null;
  return {
    optionsStatus: optionsAnswer?.status ?? null,
    allow: optionsAnswer?.headers.get("allow") ?? null,
    allowOrigin:
      optionsAnswer?.headers.get("access-control-allow-origin") ?? null,
    allowCredentials:
      optionsAnswer?.headers.get("access-control-allow-credentials") ?? null,
    traceStatus: trace?.status ?? null,
    // The marker is random per scan, so only an echo of this very request
    // carries it. A 200 that does not is a page, not an echo.
    traceEchoes: !!trace && trace.status < 300 && trace.body.includes(marker),
  };
}
