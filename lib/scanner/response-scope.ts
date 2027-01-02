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
 *   forms, scripts, a CSP meta). Only meaningful on an HTML page the site
 *   served: a 2xx, or a 404, 410 or other 4xx that is not a refusal.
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

// An absence that only means something on a page: no doctype, no charset
// meta, no defence against being framed. The headers category's other
// browser-policy checks (CSP, Permissions-Policy, COOP) are the same kind.
const DOCUMENT = /clickjack|doctype|charset-meta/;

// shortcut: scopes are inferred from the check id and category, not declared
// per check, so a new check outside the headers category and the parsed-page
// checks runs on every response until it matches DOCUMENT; upgrade to a field
// on PageCheck if the list grows. The "bare JSON answer" engine test fails
// when a new check fires on a response that is not a page.
export function scopeOf(id: string, category?: Category): CheckScope {
  // API checks read OpenAPI documents, OIDC discovery JSON, problem+json and
  // API headers: a JSON answer is their target, not a page to skip.
  if (category === "secrets-extended" || category === "api") return "any";
  if (
    id.startsWith("page-presigned-url-") ||
    id === "page-inline-script-high-entropy-secret" ||
    id === "cache-control-no-store-missing-tokens" ||
    id === "page-url-embedded-credentials"
  ) {
    return "any";
  }
  if (ANY.test(id)) return "any";
  if (category === "cookies" || ORIGIN.test(id)) return "origin";
  // Judges a stylesheet, script or image, which is never an HTML page.
  if (id === "expires-past") return "origin";
  if (EXPOSED.test(id)) return "any";
  if (category === "headers" || id.startsWith("page-") || DOCUMENT.test(id)) {
    return "html-document";
  }
  // Transport and server behaviour (plain HTTP, Host handling, cache and
  // rate-limit headers) holds for whatever the server answered.
  if (
    category === "ssl" ||
    category === "host-validation" ||
    category === "configuration"
  ) {
    return "origin";
  }
  // Everything else looks for something in the body or headers (a takeover
  // banner, an open Elasticsearch root, a version header), and finds it in a
  // 404 or a JSON answer just as well as in a page.
  return "any";
}

const SECRET =
  /secret|token|credential|private-key|connection-string|api-key|-key-exposed$|jwt-in-html|card-pattern|ssn-pattern|env-file/;

/**
 * Whether a check has anything to read in a Markdown file. The file runs
 * nothing, and the code, pages and errors in it are examples: what it can
 * give away is a secret.
 */
export function readsMarkdown(id: string, category: Category): boolean {
  if (category === "code" || category === "vibe-code")
    return /^hardcoded-(?:secrets|credentials)$/.test(id);
  return (
    category === "secrets-extended" ||
    scopeOf(id, category) === "origin" ||
    SECRET.test(id)
  );
}

/** By its media type, or by its name: nginx sends .md as a download. */
export function isMarkdownFile(url: string, info?: ResponseInfo): boolean {
  if (!info || isHtmlContentType(info.contentType)) return false;
  return (
    info.contentType.includes("markdown") ||
    /^[^?#]{1,2000}\.(?:md|mdx|markdown)(?:[?#]|$)/i.test(url)
  );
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
  if (!isHtmlContentType(info.contentType)) return false;
  // 404, 410 and the other 4xx a site serves stay graded as its pages (owner
  // decision T1); a 5xx or a redirect at the hop cap is not the page.
  const { verdict } = info;
  return (
    verdict.kind === "page" ||
    (verdict.kind === "error" && verdict.status >= 400 && verdict.status < 500)
  );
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
