import type { Category } from "./types";
import { classifyPageResponse, type PageVerdict } from "./response-classifier";

/**
 * What the scanner was given back, in the three facts a check's scope needs.
 * Stored as `result_meta.page` so a report and the verifier can see which
 * response the findings were graded on.
 */
export interface ResponseInfo {
  status: number;
  /** Media type only, lowercase, no parameters. Empty when the header is absent. */
  contentType: string;
  verdict: PageVerdict;
}

/**
 * Where a check's finding means something.
 *
 * - `any`: the check exists to read error output (a 404's version banner, a
 *   stack trace, a debug page) or a secret that leaks into whatever the site
 *   returned, so it runs on an error page and on a non-HTML response.
 * - `origin`: a fact about the server or its transport that holds for every
 *   response it sends (HSTS, Server, CORS, X-Content-Type-Options, cookies).
 * - `html-document`: a claim about the page itself (a doctype, framing,
 *   forms, scripts, a CSP meta). Only meaningful on a 2xx HTML document.
 */
export type CheckScope = "any" | "origin" | "html-document";

const ANY =
  /404-disclosure|stack-?trace|traceback|backtrace|panic|exception|debug|error/;

const ORIGIN =
  /^(hsts|strict-transport|server|x-powered-by|x-aspnet|via-header|cors|access-control|xcto|nosniff|cookie|set-cookie|page-cookie|etag-inode|deprecated-tls|x-[a-z-]+-exposed$)|-cookie-/;

// A leaked secret or an exposed file (.env, lockfile, actuator, a key) is
// found in whatever body the URL returned: JSON, plain text or an error page.
const EXPOSED =
  /-(exposed|leaked|exposure|leak)$|hardcoded|^(base64-credentials|api-key-in-url)$/;

// shortcut: scopes are inferred from the check id, not declared per check, so
// a new check lands in html-document (the strict default) until it matches one
// of the patterns above; upgrade to a field on PageCheck if the list grows.
export function scopeOf(id: string, category?: Category): CheckScope {
  // API checks read OpenAPI documents, OIDC discovery JSON, problem+json and
  // API headers: a JSON answer is their target, not a page to skip.
  if (category === "secrets-extended" || category === "api") return "any";
  if (
    id.startsWith("page-presigned-url-") ||
    id === "page-inline-script-high-entropy-secret" ||
    id === "page-url-embedded-credentials"
  ) {
    return "any";
  }
  if (ANY.test(id)) return "any";
  if (category === "cookies" || ORIGIN.test(id)) return "origin";
  if (EXPOSED.test(id)) return "any";
  return "html-document";
}

/** Same rule PageContext applies: an absent Content-Type is read as HTML. */
export function isHtmlContentType(contentType: string): boolean {
  return contentType === "" || contentType.includes("html");
}

/** Whether a check of this scope runs against this response. */
export function scopeApplies(
  scope: CheckScope,
  info: ResponseInfo | undefined,
): boolean {
  if (!info || scope !== "html-document") return true;
  return info.verdict.kind === "page" && isHtmlContentType(info.contentType);
}

/** Blocked and challenge responses are not the site's page: no page checks at all. */
export function runsNoPageChecks(info: ResponseInfo | undefined): boolean {
  return info?.verdict.kind === "blocked" || info?.verdict.kind === "challenge";
}

export function describeResponse(
  status: number,
  headers: Headers,
  body: string,
): ResponseInfo {
  return {
    status,
    contentType: (headers.get("content-type") ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase(),
    verdict: classifyPageResponse(status, headers, body),
  };
}
