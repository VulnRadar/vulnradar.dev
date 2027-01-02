// From a finding id to the public fix guide for its check, for the places that
// show a finding to someone who then asks "how do I fix this".
//
// Client-safe on purpose: it reads the generated id list and nothing from the
// scanner, so the finding page can import it without the catalogue.

import { extractCheckId } from "@/lib/scanner/check-id";
import { ROUTES } from "@/lib/config/client-constants";
import {
  ASYNC_CHECK_PAGE_IDS,
  CHECK_PAGE_IDS,
} from "./check-page-ids.generated";

const PAGE_IDS: ReadonlySet<string> = new Set(CHECK_PAGE_IDS);

/** Checks with no page of their own whose fix is the one another page explains. */
export const SHARED_GUIDES: Readonly<Record<string, string>> = {
  "async-environment-file-exposed": "dotenv-file-content-leaked",
  "async-environment-file-exposed-env-local-": "dotenv-file-content-leaked",
  "async-production-environment-file-exposed-env-production-":
    "dotenv-file-content-leaked",
  "async-git-repository-config-exposed": "git-directory-exposed",
  "async-git-head-file-exposed": "git-directory-exposed",
  "async-database-dump-file-exposed": "exposed-sql-dump",
  "async-npm-configuration-file-exposed-npmrc-": "npm-token-exposed",
  "async-terraform-state-file-exposed": "terraform-state-file-exposed",
  "async-arbitrary-cors-origin-reflection-with-credentials":
    "cors-origin-reflection",
  "async-publicly-listable-aws-s3-bucket": "served-storage-listing",
  "async-publicly-listable-google-cloud-storage-bucket":
    "served-storage-listing",
  "async-publicly-listable-azure-blob-storage-bucket": "served-storage-listing",
  "async-phpinfo-page-exposed": "phpinfo-exposed",
  "async-phpinfo-page-exposed-info-php-": "phpinfo-exposed",
  "async-phpmyadmin-admin-panel-exposed": "phpmyadmin-login-exposed",
  "async-jenkins-ci-panel-exposed": "jenkins-version-exposure",
  "async-hashicorp-consul-ui-exposed": "consul-api-exposed",
  "async-symfony-profiler-exposed": "symfony-debug-token",
  "host-listed-threat-intel": "url-flagged-malware",
  "page-cache-public-session-cookie": "cache-control-public-sensitive",
  "page-cookie-missing-httponly": "cookie-httponly-missing",
  "page-cookie-missing-samesite": "cookie-samesite-missing",
  "page-cookie-missing-secure": "cookie-secure-missing",
  "page-csp-frame-ancestors-wildcard": "clickjack-missing",
  "page-csp-http-source-on-https-page": "csp-allows-http-sources",
  "page-csp-nonce-low-entropy": "csp-unsafe-inline-script",
  "page-csp-object-src-unrestricted": "csp-object-src-missing",
  "page-csp-unsafe-eval-effective": "csp-unsafe-eval-script",
  "page-csp-unsafe-inline-effective": "csp-unsafe-inline-script",
  "page-csp-wildcard-host-source": "csp-wildcard-source",
  "page-form-password-over-http": "insecure-form-submission",
  "page-inline-source-map-data-uri": "sourcemap-sourcescontent-exposed",
  "page-jwt-alg-none": "code-jwt-none-algorithm",
  "page-jwt-cookie-not-httponly": "cookie-jwt-value-not-httponly",
  "page-outdated-vulnerable-library": "osv-vulnerable-library",
};

/**
 * The /checks page id for a finding id (`<checkId>--<hash>`) or a bare check
 * id, or null when the check has no page of its own. Findings from the async
 * layer carry `async-<title slug>`, which no page uses as its id, so they go
 * through the map the compiler wrote from each page's `emittedAs`.
 */
export function checkPageId(findingId: string): string | null {
  // Stored findings are JSON read back from the database, not typed input.
  if (typeof findingId !== "string") return null;
  const checkId = extractCheckId(findingId);
  if (PAGE_IDS.has(checkId)) return checkId;
  // hasOwn: a finding id is data, and "constructor" is a key on every object.
  if (Object.hasOwn(ASYNC_CHECK_PAGE_IDS, checkId))
    return ASYNC_CHECK_PAGE_IDS[checkId];
  return Object.hasOwn(SHARED_GUIDES, checkId) ? SHARED_GUIDES[checkId] : null;
}

/** The site-relative path of the fix guide for a finding, or null if there is none. */
export function checkPageHref(findingId: string): string | null {
  const id = checkPageId(findingId);
  return id ? `${ROUTES.CHECKS}/${id}` : null;
}
