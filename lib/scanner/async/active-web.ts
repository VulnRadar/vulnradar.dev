/**
 * The opt-in web probes: CORS reflection, HTTP methods, X-Forwarded-Host and
 * GraphQL. A default scan never runs them.
 */

import type { Vulnerability } from "@/lib/scanner/types";
import { ASYNC_CHECKS as A } from "@/lib/scanner/async-check-catalog";
import {
  isPrivateHostname,
  validateScanTarget,
} from "@/lib/scanner/safe-fetch";
import { siteStopsProbes } from "@/lib/scanner/active-probes/shared";
import { makeVuln } from "@/lib/scanner/async-finding";
import { safeReadBody } from "@/lib/scanner/read-bounded-body";
import {
  applyPinnedTarget,
  FETCH_OPTS,
  validateAndPinOrigin,
} from "@/lib/scanner/async/pinned";

// ── Active CORS Origin Reflection Test ───────────────────────────────────────

/**
 * A 5s request timeout combined with this scan's cancellation signal (see
 * getCancelSignal in scan-jobs.ts), the same "stop sending payloads to the
 * target the moment a scan is cancelled" contract lib/scanner/active-probes/
 * shared.ts's probeSignal applies to the form-submission probes.
 */
export function activeProbeSignal(cancelSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(5000);
  return cancelSignal
    ? AbortSignal.any([timeoutSignal, cancelSignal])
    : timeoutSignal;
}

// These probes read a redirect as the answer and never follow it, so none of
// them can be sent on to a private address.

/** No findings, and said to be unchecked rather than clean. */
function notChecked(onIncomplete?: () => void): Vulnerability[] {
  onIncomplete?.();
  return [];
}

export async function checkActiveCORS(
  url: string,
  cancelSignal?: AbortSignal,
  onIncomplete?: () => void,
): Promise<Vulnerability[]> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];
    // isPrivateHostname above is a syntactic check on the hostname string only.
    // validateScanTarget additionally resolves DNS, so a hostname that looked
    // public when the scan started but has since been rebound to an internal
    // or cloud-metadata IP is still rejected before this probe fires.
    const safety = await validateScanTarget(url);
    if (!safety.safe) return notChecked(onIncomplete);

    // .test TLD is IANA-reserved — never a real domain
    const testOrigin = "https://cors-probe.vulnradar.test";
    // Pin to the IP validateScanTarget just resolved so the OS can't
    // re-resolve the hostname to a rebound private/metadata IP at connect
    // time. Both schemes connect to that address, with the hostname in Host
    // and SNI.
    const { url: fetchUrl, init: fetchInit } = applyPinnedTarget(url, safety, {
      ...FETCH_OPTS,
      redirect: "manual",
      signal: activeProbeSignal(cancelSignal),
      headers: {
        ...FETCH_OPTS.headers,
        Origin: testOrigin,
      },
    });
    // Safe: fetchUrl/fetchInit come from applyPinnedTarget(url, safety, ...),
    // where `safety` = validateScanTarget(url) was DNS-resolved and rejects
    // private IPs above, the target is a verified-owned domain (route gate),
    // and the connection is pinned to the resolved public IP.
    // codeql[js/request-forgery]
    const res = await fetch(fetchUrl, fetchInit);
    if (siteStopsProbes(res)) return notChecked(onIncomplete);

    const acao = res.headers.get("access-control-allow-origin") ?? "";
    // Only fire on exact reflection; wildcard is caught by passive cors-wildcard check
    if (acao !== testOrigin) return [];

    const acac = res.headers.get("access-control-allow-credentials") ?? "";
    const withCredentials = acac.toLowerCase() === "true";

    return [
      makeVuln(
        url,
        withCredentials
          ? A.arbitraryCorsOriginReflectionWithCredentials
          : A.arbitraryCorsOriginReflection,
        withCredentials
          ? "The server reflects any Origin header back in Access-Control-Allow-Origin and also sets Access-Control-Allow-Credentials: true. Any website can make authenticated cross-origin requests to this server."
          : "The server reflects any Origin header back in Access-Control-Allow-Origin, allowing any website to make cross-origin requests and read responses.",
        `Sent Origin: ${testOrigin}\nAccess-Control-Allow-Origin: ${acao}\nAccess-Control-Allow-Credentials: ${acac || "not set"}`,
        withCredentials
          ? "Any attacker-controlled website can send authenticated requests (with cookies/sessions) to this server and read the response, enabling account takeover and data exfiltration."
          : "Any attacker-controlled website can make cross-origin requests to this server and read the response, enabling data theft from authenticated endpoints.",
        "CORS origin reflection occurs when a server copies the request Origin header directly into Access-Control-Allow-Origin without validating it against an allowlist.",
        [
          "Maintain an explicit allowlist of trusted origins.",
          "Never reflect the request Origin header directly without validation.",
          "If credentials are needed, specify the exact origin(s) explicitly.",
          "Use a CORS library that validates origins against a configured allowlist.",
        ],
        [
          {
            label: "Secure CORS (Express.js)",
            language: "javascript",
            code: "const ALLOWED = new Set(['https://app.example.com']);\napp.use(cors({ origin: (o, cb) => cb(null, ALLOWED.has(o ?? '')) }));",
          },
        ],
        95,
      ),
    ];
  } catch {
    return notChecked(onIncomplete);
  }
}

// ── Active HTTP Method Probing ────────────────────────────────────────────────

export async function checkActiveHttpMethods(
  origin: string,
  cancelSignal?: AbortSignal,
  onIncomplete?: () => void,
): Promise<Vulnerability[]> {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];
    // isPrivateHostname above is a syntactic check on the hostname string only.
    // validateScanTarget additionally resolves DNS, so a hostname that looked
    // public when the scan started but has since been rebound to an internal
    // or cloud-metadata IP is still rejected before either probe below fires.
    const safety = await validateScanTarget(origin);
    if (!safety.safe) return notChecked(onIncomplete);

    // Pin to the IP validateScanTarget just resolved so a DNS rebind can't
    // redirect the connect to a private/metadata IP, for http and https.
    const optionsTarget = applyPinnedTarget(origin, safety, {
      method: "OPTIONS",
      ...FETCH_OPTS,
      redirect: "manual",
      signal: activeProbeSignal(cancelSignal),
    });
    // Safe: pinned to the IP validateScanTarget(origin) resolved above; target
    // is a verified-owned domain (route gate). codeql[js/request-forgery]
    const res = await fetch(optionsTarget.url, optionsTarget.init);
    if (siteStopsProbes(res)) return notChecked(onIncomplete);

    const allow = res.headers.get("allow") ?? "";
    if (!allow) return [];

    const findings: Vulnerability[] = [];

    if (/\bTRACE\b|\bTRACK\b/i.test(allow)) {
      let confirmed = false;
      try {
        // Same origin as the OPTIONS probe; pin the resolved IP the same way.
        const traceTarget = applyPinnedTarget(origin, safety, {
          method: "TRACE",
          ...FETCH_OPTS,
          redirect: "manual",
          signal: activeProbeSignal(cancelSignal),
        });
        // Safe: same origin as the OPTIONS probe, pinned to the validated IP;
        // verified-owned domain. codeql[js/request-forgery]
        const traceRes = await fetch(traceTarget.url, traceTarget.init);
        // An echo of this request is a few hundred bytes; the cap only
        // stops a server that answers TRACE with something endless.
        const traceBody = await safeReadBody(traceRes, 8192, 5000);
        confirmed =
          traceRes.status === 200 &&
          /^TRACE\s|^User-Agent:|Via:/im.test(traceBody);
      } catch {
        // TRACE request blocked or failed — still report from Allow header
      }

      findings.push(
        makeVuln(
          origin,
          confirmed
            ? A.httpTraceMethodEnabled
            : A.httpTraceAdvertisedInAllowHeader,
          confirmed
            ? "The HTTP TRACE method is enabled. TRACE echoes the request back, enabling Cross-Site Tracing (XST) attacks that can bypass HttpOnly cookie restrictions in combination with XSS."
            : "The server's OPTIONS response includes TRACE in the Allow header, indicating TRACE may be enabled.",
          `OPTIONS ${origin} → Allow: ${allow}${confirmed ? "\nTRACE request confirmed: server echoed request headers." : ""}`,
          "Cross-Site Tracing (XST) can be used with XSS to steal HttpOnly cookies or bypass CSRF protections.",
          "HTTP TRACE is a debugging method that echoes the full request back to the client. Combined with XSS, it can expose HttpOnly cookies.",
          [
            "Disable TRACE in your web server configuration.",
            "Nginx: `if ($request_method = TRACE) { return 405; }`",
            "Apache: `TraceEnable Off` in httpd.conf.",
            "IIS: Use URLScan or Request Filtering to block TRACE.",
          ],
          [],
          confirmed ? 92 : 70,
        ),
      );
    }

    if (/\bCONNECT\b/i.test(allow)) {
      findings.push(
        makeVuln(
          origin,
          A.httpConnectMethodExposed,
          "The HTTP CONNECT method is advertised in the Allow header. CONNECT is used for proxy tunneling and should not be exposed on application servers.",
          `OPTIONS ${origin} → Allow: ${allow}`,
          "An exposed CONNECT method may allow attackers to use the server as a proxy to reach internal services or bypass network controls.",
          "HTTP CONNECT is intended for proxy tunneling. Application servers should not expose this method.",
          [
            "Disable the CONNECT method in your web server or WAF configuration.",
            "Restrict HTTP methods to only those required by your application.",
          ],
          [],
          80,
        ),
      );
    }

    return findings;
  } catch {
    return notChecked(onIncomplete);
  }
}

// ── X-Forwarded-Host Header Injection Test ───────────────────────────────────

export async function checkXForwardedHostInjection(
  url: string,
  cancelSignal?: AbortSignal,
  onIncomplete?: () => void,
): Promise<Vulnerability[]> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];
    // isPrivateHostname above is a syntactic check on the hostname string only.
    // validateScanTarget additionally resolves DNS, so a hostname that looked
    // public when the scan started but has since been rebound to an internal
    // or cloud-metadata IP is still rejected before this probe fires.
    const safety = await validateScanTarget(url);
    if (!safety.safe) return notChecked(onIncomplete);

    const testHost = "vulnradar-host-probe.invalid";

    // Pin to the IP validateScanTarget just resolved so a DNS rebind can't
    // point the connect at a private/metadata IP, for http and https.
    const hostProbeTarget = applyPinnedTarget(url, safety, {
      ...FETCH_OPTS,
      redirect: "manual",
      headers: {
        ...FETCH_OPTS.headers,
        "X-Forwarded-Host": testHost,
      },
      signal: activeProbeSignal(cancelSignal),
    });
    // Safe: pinned to the IP validateScanTarget(url) resolved above;
    // verified-owned domain (route gate). codeql[js/request-forgery]
    const res = await fetch(hostProbeTarget.url, hostProbeTarget.init);
    if (siteStopsProbes(res)) return notChecked(onIncomplete);

    const body = await safeReadBody(res, 8192, 5000);
    const locationHeader = res.headers.get("location") ?? "";

    if (!body.includes(testHost) && !locationHeader.includes(testHost)) {
      return [];
    }

    const foundIn: string[] = [];
    if (body.includes(testHost)) foundIn.push("response body");
    if (locationHeader.includes(testHost))
      foundIn.push(`Location header: ${locationHeader}`);

    return [
      makeVuln(
        url,
        A.hostHeaderInjectionRisk,
        "The server reflects an attacker-controlled X-Forwarded-Host header value in its response. This enables password reset link poisoning and web cache poisoning attacks.",
        `Sent X-Forwarded-Host: ${testHost} → Found in: ${foundIn.join(", ")}`,
        "An attacker can send a request with X-Forwarded-Host pointing to their domain. If the application uses this header to construct password reset URLs, victims receive reset links pointing to the attacker's domain.",
        "Many web frameworks trust X-Forwarded-Host to determine the current host for URL generation. Without an allowlist, this becomes an attacker-controlled input that flows into emails, redirects, and cached responses.",
        [
          "Validate X-Forwarded-Host against an explicit allowlist of known domain names.",
          "Use a hardcoded APP_URL / BASE_URL environment variable for absolute URL construction instead of trusting forwarded headers.",
          "In Django: ensure ALLOWED_HOSTS is set and USE_X_FORWARDED_HOST is False unless needed.",
          "In Laravel: configure TrustedProxies with specific trusted proxy IPs.",
          "In Express: set `app.set('trust proxy', false)` or configure trusted proxy IPs explicitly.",
        ],
        [],
        85,
      ),
    ];
  } catch {
    return notChecked(onIncomplete);
  }
}

// ── GraphQL Introspection Test ────────────────────────────────────────────────

export async function checkGraphQLIntrospection(
  origin: string,
  url: string,
  cancelSignal?: AbortSignal,
  onIncomplete?: () => void,
): Promise<Vulnerability[]> {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];

    // isPrivateHostname above is a syntactic check on the hostname string
    // only. validateAndPinOrigin additionally resolves DNS (once, reused
    // across all endpoint probes below) and rejects a hostname that has
    // since been rebound to an internal or cloud-metadata IP.
    const pinned = await validateAndPinOrigin(origin);
    if (!pinned.safe) return notChecked(onIncomplete);

    const endpoints = ["/graphql", "/api/graphql", "/graphql/v1", "/query"];
    const introspectionQuery = JSON.stringify({
      query: "{ __schema { types { name } } }",
    });

    for (const endpoint of endpoints) {
      let endpointUrl: string;
      try {
        endpointUrl = new URL(endpoint, origin).href;
      } catch {
        continue;
      }

      try {
        const { url: fetchUrl, init: fetchInit } = applyPinnedTarget(
          endpointUrl,
          pinned,
          {
            method: "POST",
            headers: {
              ...FETCH_OPTS.headers,
              "Content-Type": "application/json",
            },
            body: introspectionQuery,
            signal: activeProbeSignal(cancelSignal),
            redirect: "manual",
          },
        );
        const res = await fetch(fetchUrl, fetchInit);
        if (siteStopsProbes(res)) return notChecked(onIncomplete);

        if (!res.ok) continue;
        const ct = res.headers.get("content-type") ?? "";
        if (
          !ct.includes("application/json") &&
          !ct.includes("application/graphql")
        )
          continue;

        const body = await safeReadBody(res, 16384, 6000);
        if (!body.includes("__schema") || !body.includes("types")) continue;

        let typeCount = 0;
        try {
          const parsed = JSON.parse(body);
          typeCount = parsed?.data?.__schema?.types?.length ?? 0;
        } catch {
          // body contains the strings but isn't valid JSON — still worth flagging
        }

        const typeInfo =
          typeCount > 0
            ? `Introspection returned ${typeCount} types.`
            : "Introspection response contains __schema data.";

        return [
          makeVuln(
            url,
            A.graphqlIntrospectionEnabled,
            "The GraphQL API has introspection enabled in production. Introspection allows any client to query the full schema, including all types, fields, mutations, and relationships, providing a complete map of the API surface.",
            `POST ${endpointUrl} with introspection query returned schema data. ${typeInfo}`,
            "Attackers can enumerate the entire API schema to discover undocumented mutations, sensitive fields (user data, admin operations), and design targeted injection or business logic attacks.",
            "GraphQL introspection is a development tool that exposes the full schema structure. In production it gives attackers a complete blueprint of every query, mutation, and data type the API supports.",
            [
              "Disable introspection in production: most GraphQL servers support `introspection: false` in their configuration.",
              "In Apollo Server: `new ApolloServer({ introspection: process.env.NODE_ENV !== 'production' })`",
              "In Strawberry (Python): set `introspection=False` on the schema.",
              "If introspection is required for legitimate clients, restrict it to authenticated users only.",
              "Use query depth and complexity limits to mitigate abuse regardless of introspection setting.",
            ],
            [],
            70,
          ),
        ];
      } catch {
        onIncomplete?.();
        continue;
      }
    }
  } catch {
    return notChecked(onIncomplete);
  }
  return [];
}
