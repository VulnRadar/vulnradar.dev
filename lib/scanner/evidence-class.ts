/**
 * What kind of evidence a finding stands on, and the confidence that buys.
 *
 *   proof      the scanner retrieved something that is itself the problem: a
 *              Git ref file at /.git/HEAD, a credential in a provider's own
 *              prefixed format, a redirect that went to its own canary
 *   observed   a fact read directly from the response or a record: a header
 *              absent or present, a cookie attribute, a TLS parameter, a DNS
 *              record
 *   inferred   a pattern that usually means the problem but can match harmless
 *              code: a regex over HTML or script, a version mapped to an
 *              advisory where distributions backport
 *   heuristic  a weak signal
 *
 * Every detection method has a default class (METHOD_CLASS). The table below
 * classifies by check id every check the safety rating counts as exploitable
 * (lib/scanner/finding-tier.ts) and every check of critical or high severity,
 * because those are the findings a wrong number hurts most. A check not listed
 * takes its method's class. tests/lib/scanner/evidence-class.test.ts fails on
 * an id listed twice, on one no scan can emit, and on a confidence outside its
 * class's range.
 */

import { METHOD_CONFIDENCE, type DetectionMethod } from "./check-types";

export type EvidenceClass = "proof" | "observed" | "inferred" | "heuristic";

/** The confidence a class starts at when nothing more specific is known. */
export const CLASS_BASE: Readonly<Record<EvidenceClass, number>> = {
  proof: 97,
  observed: 95,
  inferred: 65,
  heuristic: 45,
};

/** The values a check of each class may choose for itself, inclusive. */
export const CLASS_RANGE: Readonly<
  Record<EvidenceClass, readonly [number, number]>
> = {
  proof: [92, 99],
  observed: [88, 98],
  inferred: [50, 79],
  heuristic: [30, 49],
};

/** The class a check has when nothing names one for it. */
export const METHOD_CLASS: Readonly<Record<DetectionMethod, EvidenceClass>> = {
  "header-absence": "observed",
  "header-value": "observed",
  "cookie-attribute": "observed",
  "csp-analysis": "observed",
  "dom-structure": "observed",
  "tls-handshake": "observed",
  "dns-record": "observed",
  "network-probe": "observed",
  "script-analysis": "inferred",
  "url-pattern": "inferred",
  "body-pattern": "inferred",
};

/** The reason a finding shows for its evidence when its check is not listed. */
export const METHOD_REASON: Readonly<Record<DetectionMethod, string>> = {
  "header-absence":
    "A response header was missing, read directly from the response.",
  "header-value": "Read directly from a response header.",
  "cookie-attribute": "Read directly from the cookie's attributes.",
  "csp-analysis": "Read directly from the page's Content-Security-Policy.",
  "dom-structure": "Read from the page's parsed markup.",
  "tls-handshake": "Read from the TLS handshake.",
  "dns-record": "Read from the site's DNS records.",
  "network-probe": "Seen in a follow-up request the scanner made.",
  "script-analysis":
    "A pattern in the page's scripts that usually means the problem, but harmless code can match it too.",
  "url-pattern": "Judged from the shape of a URL, without fetching it.",
  "body-pattern":
    "A pattern in the page that usually means the problem, but harmless text can match it too.",
};

export interface CheckEvidence {
  evidenceClass: EvidenceClass;
  reason: string;
  /** The check's own value inside its class's range, when it differs from the default. */
  confidence?: number;
}

const GIT_HEAD_REASON =
  "The scanner fetched /.git/HEAD and got a Git ref back, which is the exposure itself.";
const FETCHED_FILE =
  "The scanner fetched the file and its contents are the exposure itself.";
const LISTED_BUCKET = "The scanner listed the bucket's contents itself.";
const OWN_CANARY =
  "The scanner's own test value came back as the attack would need it.";
const SYSTEM_FILE_READ =
  "The scanner asked for a system file and its contents came back.";
const REDIRECT_PARAM =
  "The page redirected to the exact address its own query parameter named.";
const ZONE_TRANSFER =
  "The scanner asked a name server for the whole zone and it sent it.";
const SOURCE_MAP_FETCHED =
  "The scanner downloaded the source map and it carries the original source code.";
const PREFIXED_SECRET =
  "A credential in the provider's own prefixed format, which prose and placeholders do not produce.";

const DB_ERROR_AFTER_PROBE =
  "A database error string appeared in the page after the scanner's probe.";
const TRUE_FALSE_PAIR =
  "The page changed with a false comparison and not with a true one, twice, which only a database working it out does.";
const ASKED_PAUSE =
  "The page's waiting time followed the pause the value asked for, five times in a row, which a slow server does not do.";
const CERT = "Read from the certificate or the TLS handshake.";
const DNS = "Read from the site's DNS records.";
const HEADER = "Read directly from a response header.";
const COOKIE = "Read directly from the cookie's attributes.";
const CSP = "Read directly from the page's Content-Security-Policy.";
const MARKUP_FACT =
  "Read from the page's parsed markup: the element is there as reported.";
const URL_FACT = "Read from the scanned address itself.";
const REPUTATION = "Read from a reputation service's record for this address.";
const PANEL =
  "The scanner requested the path and recognised the product's own page in the answer.";
const CORS_ECHO =
  "The response echoed the scanner's own test Origin in its CORS headers.";
const API_DOCUMENT = "Read from the API description the site itself serves.";
const SIGNED_URL =
  "A signed storage URL in the page, recognised by its signature parameters.";
const TOKEN_DECODED = "Read by decoding the token found in the page.";
const INLINE_MAP = "An inline source map is embedded in the page's script.";

const CODE_PATTERN =
  "A code pattern in the page's scripts that usually means the flaw, but safe code can match it too.";
const MARKUP_PATTERN =
  "A pattern in the page's markup that usually means the problem, but harmless markup can match it too.";
const INDICATOR =
  "An indicator in the page text that often accompanies the flaw but does not show it.";
const KEYWORD_SECRET =
  "A value next to a provider's name, which a placeholder or an example can match too.";
const SECRET_SHAPE =
  "A value shaped like a credential, which an identifier or an example can match too.";
const ERROR_TEXT =
  "An error string in the page, which a page that talks about errors can contain too.";
const PRODUCT_SIGNATURE =
  "A product's own page signature in the body, which a page quoting it can match too.";
const DANGLING =
  "A dangling record or a provider's error page suggests a takeover; only claiming the name would prove it.";
const VERSION_FROM_URL =
  "A version read from the script's address and matched to an advisory; a patched build can keep its old name.";
const VERSION_FROM_TAG =
  "A version read from the generator tag, which some sites leave unchanged after upgrading.";
const HOST_ECHO =
  "The scanner's Host value came back in the response, which does not show it reaches a link or a cache.";
const REQUEST_SHAPE =
  "Judged from how the server answered an unusual request, not from an attack that worked.";
const FORM_GUESS =
  "Judged from the form's markup; a token or a policy outside the markup can cover it.";
const COOKIE_NAME_GUESS =
  "The attribute is read directly, but whether the cookie holds a session is guessed from its name.";
const HOST_LIST =
  "The script's host is on a list of suspicious domains; the script itself was not read.";
const REDIRECT_PARAM_NAME =
  "A link parameter named like a redirect target, which most of the time is harmless.";

type Group = readonly [
  EvidenceClass,
  string,
  readonly string[],
  number | undefined,
];

const group = (
  evidenceClass: EvidenceClass,
  reason: string,
  ids: readonly string[],
  confidence?: number,
): Group => [evidenceClass, reason, ids, confidence];

/**
 * The per-check calibration, grouped by the reason each id is in its class.
 * Exported for the test that keeps it honest.
 */
export const CHECK_EVIDENCE_GROUPS: readonly Group[] = [
  // ── proof ────────────────────────────────────────────────────────────────
  group("proof", GIT_HEAD_REASON, ["async-git-head-file-exposed"]),
  group("proof", FETCHED_FILE, [
    "async-database-dump-file-exposed",
    "async-environment-file-exposed",
    "async-environment-file-exposed-env-local-",
    "async-git-repository-config-exposed",
    "async-htpasswd-file-exposed",
    "async-npm-configuration-file-exposed-npmrc-",
    "async-production-environment-file-exposed-env-production-",
    "async-terraform-state-file-exposed",
  ]),
  group("proof", LISTED_BUCKET, [
    "async-publicly-listable-aws-s3-bucket",
    "async-publicly-listable-azure-blob-storage-bucket",
    "async-publicly-listable-google-cloud-storage-bucket",
  ]),
  group("proof", OWN_CANARY, [
    "confirmed-open-redirect",
    "crlf-header-injection",
    "os-command-injection",
    "reflected-input-xss",
    "reflected-parameter-xss",
    "server-side-template-injection",
  ]),
  group("proof", SYSTEM_FILE_READ, ["path-traversal-file-read"]),
  group("proof", REDIRECT_PARAM, [
    "open-redirect-location-confirmed",
    "open-redirect-meta-refresh-confirmed",
  ]),
  group("proof", ZONE_TRANSFER, [
    "async-dns-zone-transfer-axfr-allowed-from-public-ips",
  ]),
  group("proof", SOURCE_MAP_FETCHED, ["sourcemap-sourcescontent-exposed"]),
  group("proof", PREFIXED_SECRET, [
    "aws-credentials-exposed",
    "docker-hub-token-exposed",
    "github-token-exposed",
    "npm-token-exposed",
    "secret-digitalocean-pat",
    "secret-github-pat",
    "secret-gitlab-deploy-token",
    "secret-gitlab-runner-registration",
    "secret-groq-api-key",
    "secret-huggingface-write-token",
    "secret-linear-api-key",
    "secret-mapbox-secret-token",
    "secret-npm-token",
    "secret-nuget-api-key",
    "secret-okta-api-token",
    "secret-perplexity-api-key",
    "secret-pypi-token",
    "secret-replicate-api-token",
    "secret-rubygems-api-key",
    "secret-square-webhook-signature",
    "secret-stripe-webhook-endpoint",
    "secret-tailscale-key",
    "sendgrid-key-exposed",
    "stripe-key-exposed",
  ]),

  // ── observed ─────────────────────────────────────────────────────────────
  // A database error string in the page is a fact about the response; the
  // probe that provoked it is what makes it more than any error page.
  group("observed", DB_ERROR_AFTER_PROBE, ["sql-injection-error-based"], 92),
  group("observed", TRUE_FALSE_PAIR, ["sql-injection-boolean"]),
  group("observed", ASKED_PAUSE, ["sql-injection-time"]),
  group("observed", CERT, [
    "async-expired-certificate-in-ca-chain",
    "async-expired-tls-certificate",
    "async-self-signed-tls-certificate",
    "async-subject-alternative-name-san-missing",
    "async-tls-certificate-does-not-match-the-hostname",
    "async-tls-certificate-expiring-soon",
    "async-untrusted-tls-certificate",
    "async-weak-tls-certificate-key-size",
    "async-weak-tls-protocol-version",
    "tls-cert-not-yet-valid",
    "tls-cert-signature-algorithm-weak",
    "tls-must-staple-not-stapled",
  ]),
  group("observed", DNS, [
    "async-dnskey-record-missing",
    "async-dnssec-validation-failing",
    "async-single-authoritative-nameserver",
    "async-spf-exceeds-10-dns-lookup-limit",
    "async-spf-redirect-loop",
    "async-weak-spf-record-all-",
  ]),
  group("observed", HEADER, [
    "access-control-allow-private-network-wildcard",
    "basic-auth-over-http",
    "cache-control-public-sensitive",
    "cs-csp-unsafe-inline-script",
    "csp-unsafe-inline-script",
    "docker-registry-v2-exposed",
    "x-frame-options-allowall",
  ]),
  group("observed", CORS_ECHO, [
    "async-arbitrary-cors-origin-reflection",
    "async-arbitrary-cors-origin-reflection-with-credentials",
  ]),
  group("observed", COOKIE, [
    "cookie-host-prefix-not-secure",
    "cookie-host-prefix-wrong-path",
    "cookie-jwt-value-not-httponly",
    "cookie-partitioned-without-secure",
    "cookie-secure-prefix-not-secure",
    "page-cache-public-session-cookie",
    "page-cookie-samesite-none-without-secure",
    "set-cookie-samesite-none-no-secure",
  ]),
  // The attribute is read directly and the value is shaped like a JWT, a
  // shape prose does not produce; declared at 82, which no class holds.
  group("observed", COOKIE, ["page-jwt-cookie-not-httponly"], 88),
  group("observed", CSP, [
    "page-csp-http-source-on-https-page",
    "page-csp-nonce-low-entropy",
    "page-csp-unsafe-inline-effective",
  ]),
  group("observed", MARKUP_FACT, [
    "form-action-http",
    "insecure-form-submission",
    "page-form-password-over-http",
    "page-mixed-content-active",
    "page-password-field-prefilled-value",
  ]),
  // Both were declared at a value between the inferred and observed ranges.
  group("observed", MARKUP_FACT, ["page-mixed-content-passive"], 90),
  group("observed", MARKUP_FACT, ["page-anchor-target-blank-no-noopener"], 88),
  group("observed", INLINE_MAP, ["page-inline-source-map-data-uri"], 90),
  group(
    "observed",
    "The script carries a sourceMappingURL comment; whether the map is served is not checked.",
    ["page-source-map-reference"],
    88,
  ),
  group("observed", TOKEN_DECODED, ["page-jwt-alg-none"], 88),
  group("observed", URL_FACT, [
    "api-bearer-header-leak",
    "deprecated-tls",
    "ssl-https-only-cookie-on-http",
    "unencrypted-connection",
  ]),
  group("observed", REPUTATION, [
    "url-flagged-malware",
    "url-flagged-social-engineering",
    "url-flagged-unwanted-software",
  ]),
  group("observed", PANEL, [
    "async-adminer-database-admin-panel-exposed",
    "async-go-pprof-debug-endpoints-exposed",
    "async-hashicorp-consul-ui-exposed",
    "async-jenkins-ci-panel-exposed",
    "async-mcp-server-configuration-exposed",
    "async-minio-object-storage-console-exposed",
    "async-phpinfo-page-exposed",
    "async-phpinfo-page-exposed-info-php-",
    "async-phpmyadmin-admin-panel-exposed",
    "async-symfony-profiler-exposed",
  ]),
  group(
    "observed",
    API_DOCUMENT,
    [
      "api-oidc-discovery-alg-none-supported",
      "api-openapi-security-scheme-weak",
    ],
    90,
  ),
  group(
    "observed",
    SIGNED_URL,
    [
      "page-presigned-url-aws-exposed",
      "page-presigned-url-azure-sas-exposed",
      "page-presigned-url-gcs-exposed",
    ],
    88,
  ),

  // ── inferred ─────────────────────────────────────────────────────────────
  // Proof when the matched shape carries a provider prefix (see
  // INSTANCE_RULES); this is the class for any other shape.
  group(
    "inferred",
    "A credential-shaped value without a provider prefix, which an identifier can match too.",
    ["hardcoded-secrets-high-risk"],
  ),
  // Observed when the version came from the file's own banner (INSTANCE_RULES).
  group(
    "inferred",
    VERSION_FROM_URL,
    ["osv-vulnerable-library", "page-outdated-vulnerable-library"],
    75,
  ),
  group("inferred", VERSION_FROM_TAG, ["page-cms-core-severely-outdated"]),
  group("inferred", INDICATOR, [
    "command-injection-indicators",
    "debug-indicators",
    "ldap-injection-indicators",
    "path-traversal-indicators",
    "ssti-indicators",
  ]),
  group("inferred", ERROR_TEXT, [
    "exposed-error-messages",
    "nosql-error-exposed",
    "sql-error-exposure",
  ]),
  group("inferred", ERROR_TEXT, ["sql-error-in-page"], 65),
  group("inferred", DANGLING, [
    "async-potential-subdomain-takeover-via-dangling-cname",
    "subdomain-takeover-fingerprint",
  ]),
  group("inferred", HOST_ECHO, [
    "async-host-header-injection-risk",
    "host-header-injection",
  ]),
  group("inferred", REQUEST_SHAPE, [
    "cache-poisoning-unkeyed-header",
    "http-request-smuggling",
  ]),
  group(
    "inferred",
    PRODUCT_SIGNATURE,
    [
      "apache-htaccess-content-leaked",
      "consul-api-exposed",
      "debug-toolbar-assets-exposed",
      "django-debug-page",
      "django-debug-page-exposure",
      "dotenv-file-content-leaked",
      "dotnet-core-developer-exception-page",
      "elasticsearch-api-unauthenticated",
      "etcd-api-exposed",
      "flask-debug-page-exposure",
      "git-directory-exposed",
      "jupyter-server-unauthenticated",
      "laravel-debug-page",
      "phpinfo-exposed",
      "phpmyadmin-login-exposed",
      "rails-error-page-disclosure",
      "spring-boot-actuator",
      "spring-boot-actuator-exposed",
      "spring-boot-h2-console-exposed",
      "supply-chain-composer-auth-json-exposed",
      "supply-chain-dockerfile-exposed",
      "supply-chain-env-file-exposed",
      "terraform-state-file-exposed",
      "vite-client-exposed",
    ],
    75,
  ),
  // The key ID beside it has a prefix; the secret itself does not, so the
  // match is a label or an entropy test, never a format only AWS produces.
  group(
    "inferred",
    "A value labeled as an AWS secret key or found beside an access key ID; the secret has no prefix, so an example can match too.",
    ["secret-aws-secret-key"],
    75,
  ),
  group("inferred", KEYWORD_SECRET, [
    "heroku-api-key-exposed",
    "secret-algolia-admin-key",
    "secret-auth0-client-secret",
    "secret-bitbucket-app-password",
    "secret-braintree-token",
    "secret-cloudflare-api-key",
    "secret-cloudflare-r2-access-key",
    "secret-cohere-api-key",
    "secret-datadog-api-key",
    "secret-google-oauth-client-secret",
    "secret-honeycomb-write-key",
    "secret-ibm-cloud-iam-key",
    "secret-jfrog-api-key",
    "secret-keycloak-realm-key",
    "secret-linode-api-key",
    "secret-meilisearch-master-key",
    "secret-messagebird-access-key",
    "secret-mistral-api-key",
    "secret-pagerduty-key",
    "secret-paypal-client-secret",
    "secret-pinecone-api-key",
    "secret-planetscale-password",
    "secret-supabase-service-role",
    "secret-typesense-admin-key",
    "secret-vonage-nexmo-key",
    "secret-vultr-api-key",
  ]),
  group("inferred", SECRET_SHAPE, [
    "api-key-hardcoded-in-js",
    "aws-metadata-reference",
    "base64-credentials",
    "bearer-token-exposed",
    "code-cloud-aws-hardcoded-credentials",
    "credit-card-pattern",
    "cs-clipboard-writetext-hardcoded-secret",
    "database-connection-string",
    "default-credentials",
    "hardcoded-credentials",
    "hardcoded-secrets",
    "html-comment-leaks",
    "mailchimp-key-exposed",
    "page-inline-script-high-entropy-secret",
    "password-hash-exposed",
    "page-url-embedded-credentials",
    "private-key-exposed",
    "secret-oracle-cloud-credentials",
    "secret-private-key-pem",
    "secret-resend-api-key",
    "secret-twilio-api-key-sk",
    "ssn-pattern",
    "token-exposure",
    "vibe-password-in-comment",
  ]),
  group("inferred", CODE_PATTERN, [
    "angular-bypass-security",
    "api-graphql-introspection-mutation-heavy",
    "api-jwt-hs256-weak-secret",
    "api-soap-soapaction-injection",
    "api-soap-xxe-enabled",
    "code-auth-sessionstorage-passwords",
    "code-clickjack-target-blank-js-href",
    "code-cloud-aws-s3-upload-no-acl",
    "code-cloud-azure-blob-upload-no-acl",
    "code-cmdi-bin-sh-concat",
    "code-cmdi-exec",
    "code-cmdi-os-exec",
    "code-cmdi-popen",
    "code-cmdi-process-spawn",
    "code-cmdi-spawn-shell-true",
    "code-cookie-samesite-none-http",
    "code-deser-base64-eval",
    "code-deser-dotnet-binaryformatter",
    "code-deser-java-objectinputstream",
    "code-deser-jsonparse-newfunction",
    "code-deser-node-serialize",
    "code-deser-php-unserialize",
    "code-deser-pickle-loads",
    "code-deser-ruby-marshal-load",
    "code-deser-yaml-load",
    "code-cors-request-origin",
    "code-csrf-protection-off",
    "code-debug-mode-on",
    "code-eval-groovyshell",
    "code-eval-php-assert-string",
    "code-eval-request-input",
    "code-eval-setinterval-string",
    "code-eval-vm-module",
    "code-jquery-html",
    "code-jwt-decode-only",
    "code-jwt-hs256-weak-secret",
    "code-jwt-none-algorithm",
    "code-jwt-verify-no-secret",
    "code-proto-pollution-deep-merge",
    "code-proto-pollution-lodash-merge",
    "code-proto-pollution-recursive-merge",
    "code-redirect-location-replace",
    "code-redirect-top-location",
    "code-redirect-window-location-href",
    "code-sqli-mongodb-where",
    "code-sqli-mongoose-find-user",
    "code-sqli-raw-query-string",
    "code-sqli-sequelize-literal",
    "code-sqli-template-literal-query",
    "code-ssrf-axios-user-input",
    "code-ssrf-fetch-port",
    "code-ssrf-fetch-user-input",
    "code-ssrf-got-user-input",
    "code-timing-hmac-equality",
    "code-xss-angular-bypass-dynamic",
    "code-xss-createcontextualfragment",
    "code-xss-dangerouslysetinnerhtml-dynamic",
    "code-xss-documentwrite-jsonparse",
    "code-xss-insertadjacentelement",
    "code-xss-vue-v-html-dynamic",
    "code-xss-response-html",
    "command-injection",
    "cs-dynamic-import-untrusted-specifier",
    "cs-unsanitized-markdown-render",
    "cs-websocket-eval-message-data",
    "dom-xss-location-hash",
    "dom-xss-sinks",
    "function-constructor",
    "insecure-auth",
    "insecure-crypto",
    "insecure-deserialization",
    "localstorage-sensitive-data",
    "open-redirect-client-js",
    "path-traversal",
    "postmessage-no-origin-check",
    "postmessage-star-origin",
    "prototype-pollution",
    "prototype-pollution-client",
    "sql-injection-patterns",
    "ssrf-vulnerability",
    "vibe-auth-check-fails-open",
    "vibe-base64-sensitive",
    "vibe-client-controlled-price",
    "vibe-cors-wildcard",
    "vibe-debug-endpoint",
    "vibe-disabled-ssl-verify",
    "vibe-dynamic-import-user-input",
    "vibe-eval-usage",
    "vibe-insecure-deserialize",
    "vibe-jwt-none-alg",
    "vibe-llm-api-called-from-client",
    "vibe-mass-assignment",
    "vibe-md5-sha1-usage",
    "vibe-no-input-validation",
    "vibe-open-redirect",
    "vibe-path-traversal",
    "vibe-placeholder-auth",
    "vibe-prototype-pollution",
    "vibe-sql-string-concat",
    "vibe-template-injection",
    "vibe-unrestricted-file-upload",
    "vibe-weak-random",
    "vibe-xss-via-innerhtml",
    "vue-v-html-directive",
    "weak-crypto",
    "xml-external-entity",
  ]),
  group("inferred", MARKUP_PATTERN, [
    "api-key-in-url",
    "base-tag-insecure",
    "cross-site-websocket",
    "cs-dev-tunnel-script-reference",
    "dangerous-html-attrs",
    "data-uri-script",
    "env-file-reference",
    "exposed-session-id",
    "form-action-javascript-scheme",
    "form-method-get-sensitive",
    "html-injection-patterns",
    "iframe-allow-scripts-allow-same-origin",
    "jwt-in-html",
    "jwt-in-url",
    "oauth-state-missing",
    "outdated-angular",
    "password-in-get",
    "password-visible-default",
    "reflected-input",
    "script-loaded-from-raw-ip",
    "session-replay-unmasked-sensitive-field",
    "ssrf-vectors",
    "supply-chain-http-script-on-https",
    "supply-chain-importmap-insecure-source",
    "supply-chain-malicious-install-script",
    "svg-external-entity-reference",
    "svg-onload-handler",
    "svg-script-injection",
    "websocket-unencrypted",
  ]),
  group(
    "inferred",
    "The debug flag is recognised from text in the page, which some production builds keep.",
    ["page-debug-mode-enabled"],
  ),
  group("inferred", HOST_LIST, ["page-script-from-suspicious-host"], 75),
  group("inferred", FORM_GUESS, [
    "page-form-cross-origin-action",
    "page-form-missing-csrf-token",
    "page-form-password-cross-origin",
    "page-password-field-autocomplete-wrong",
    "page-third-party-iframe-no-sandbox",
    "page-third-party-script-unconstrained-by-csp",
  ]),
  group("inferred", COOKIE_NAME_GUESS, [
    "page-cookie-session-missing-host-prefix",
  ]),
  // Declared at 80, between the inferred and observed ranges.
  group(
    "inferred",
    COOKIE_NAME_GUESS,
    ["page-cookie-session-samesite-none-review"],
    75,
  ),
  group(
    "inferred",
    "AngularJS is recognised from the script's address, not from the file itself.",
    ["page-angularjs-legacy-detected"],
    75,
  ),
  group(
    "inferred",
    "An IP-shaped string in the page, which a version number or an example can match too.",
    ["hardcoded-ip-addresses"],
    60,
  ),

  // ── heuristic ────────────────────────────────────────────────────────────
  group("heuristic", REDIRECT_PARAM_NAME, ["page-open-redirect-param-shape"]),
  group(
    "heuristic",
    "One response with no RateLimit headers says nothing about whether the API limits requests; many do, without announcing it.",
    ["rate-limiting"],
  ),
  group(
    "heuristic",
    "One response cannot show that the server echoes whatever Origin it is sent; the active CORS probe is what proves it.",
    ["cors-origin-reflection"],
  ),
];

const CHECK_EVIDENCE = new Map<string, CheckEvidence>(
  CHECK_EVIDENCE_GROUPS.flatMap(([evidenceClass, reason, ids, confidence]) =>
    ids.map(
      (id) =>
        [
          id,
          {
            evidenceClass,
            reason,
            ...(confidence === undefined ? {} : { confidence }),
          },
        ] as const,
    ),
  ),
);

/** The listed calibration for a check id, if it has one. */
export function listedEvidence(checkId: string): CheckEvidence | undefined {
  return CHECK_EVIDENCE.get(checkId);
}

/**
 * The class of a check by id alone, for code that cannot load the registry
 * (the SARIF export runs in the browser).
 * shortcut: unlisted checks return undefined because their class needs the
 * registry's method; move the method map client-side if exports need them all.
 */
export function evidenceClassOf(checkId: string): EvidenceClass | undefined {
  return CHECK_EVIDENCE.get(checkId)?.evidenceClass;
}

/** What one finding instance offers the rules below. */
export interface EvidenceInstance {
  evidence?: string;
  evidenceExcerpts?: readonly { label: string }[];
}

// The ELEVATED_RISK_SECRET_PATTERNS names in checks/code.ts whose shapes carry
// a provider prefix (hf_, r8_, AAAA...: then 140 characters).
const PREFIXED_ELEVATED_SECRETS =
  /^(?:Firebase Cloud Messaging Server Key|HuggingFace Token|Replicate Token):/m;

/**
 * Checks whose class depends on what one instance saw. Each returns the class
 * and reason for that instance, or undefined to keep the listed ones.
 */
const INSTANCE_RULES: Record<
  string,
  (instance: EvidenceInstance) => CheckEvidence | undefined
> = {
  "hardcoded-secrets-high-risk": (instance) =>
    PREFIXED_ELEVATED_SECRETS.test(instance.evidence ?? "")
      ? { evidenceClass: "proof", reason: PREFIXED_SECRET }
      : undefined,
  "page-outdated-vulnerable-library": (instance) =>
    instance.evidenceExcerpts?.some((e) => /banner/i.test(e.label))
      ? {
          evidenceClass: "observed",
          reason:
            "The version was read from the library file's own banner and matched to an advisory.",
          confidence: 90,
        }
      : undefined,
};

export function inClassRange(
  evidenceClass: EvidenceClass,
  confidence: number,
): boolean {
  const [low, high] = CLASS_RANGE[evidenceClass];
  return confidence >= low && confidence <= high;
}

export interface ResolvedEvidence {
  evidenceClass?: EvidenceClass;
  confidence: number;
  reason: string;
}

/** Used for a finding nothing classifies and nothing scored: the default getEngineConfidence has always used. */
export const UNCLASSIFIED_CONFIDENCE = 85;

/**
 * The evidence a finding stands on: its class, its confidence and why.
 *
 * `confidence` is what the check itself said (a hit's own value, a check's
 * declared one, or nothing). A listed check keeps a value inside its class's
 * range, so a check that lowers one weaker instance still can; a value outside
 * it is the default of a different class, and the listed value, or the nearest
 * end of the range, replaces it. An unlisted check keeps what it said: the
 * engine set it from METHOD_CONFIDENCE or from the check's own choice.
 */
export function resolveEvidence(
  checkId: string,
  method: DetectionMethod | undefined,
  confidence: number | undefined,
  instance: EvidenceInstance = {},
  declared?: { evidenceClass?: EvidenceClass; evidenceNote?: string },
): ResolvedEvidence {
  const ruled = INSTANCE_RULES[checkId]?.(instance);
  const listed =
    ruled ??
    (declared?.evidenceClass
      ? {
          evidenceClass: declared.evidenceClass,
          reason: METHOD_REASON[method ?? "body-pattern"],
        }
      : listedEvidence(checkId));

  if (!listed) {
    if (!method) {
      return {
        confidence: confidence ?? UNCLASSIFIED_CONFIDENCE,
        reason: declared?.evidenceNote ?? "Set by the check that found it.",
      };
    }
    return {
      evidenceClass: METHOD_CLASS[method],
      confidence: confidence ?? METHOD_CONFIDENCE[method],
      reason: declared?.evidenceNote ?? METHOD_REASON[method],
    };
  }

  const { evidenceClass } = listed;
  const reason = ruled
    ? ruled.reason
    : (declared?.evidenceNote ?? listed.reason);
  if (confidence !== undefined && inClassRange(evidenceClass, confidence)) {
    return { evidenceClass, confidence, reason };
  }
  if (listed.confidence !== undefined) {
    return { evidenceClass, confidence: listed.confidence, reason };
  }
  if (confidence !== undefined) {
    const [low, high] = CLASS_RANGE[evidenceClass];
    return {
      evidenceClass,
      confidence: Math.min(high, Math.max(low, confidence)),
      reason,
    };
  }
  return {
    evidenceClass,
    confidence:
      method && METHOD_CLASS[method] === evidenceClass
        ? METHOD_CONFIDENCE[method]
        : CLASS_BASE[evidenceClass],
    reason,
  };
}
