import type { EvidenceExcerpt } from "../check-types";
import type { CheckPack, ProbeResponse } from "./types";

/**
 * Check pack: exposed admin panels and developer tools.
 *
 * Every check is a GET or HEAD of a fixed path on the scanned origin, judged
 * by what the answer holds and never by the status alone: a single-page app
 * answers any path with 200, and the probe runner already drops an answer
 * that looks like the site's own not-found page. What is left has to carry
 * the product's own structure, the shape of its JSON, its magic bytes or its
 * page markup, before a check fires. A login page, a 401, a 403 and a page
 * that talks about the product are all quiet: only an answer that hands over
 * data or a control surface without a credential is a finding.
 *
 * Nothing here sends a body, a credential or a write method. Bodies are read
 * up to 32 KB, so a check that expects a large JSON document reads its first
 * keys with an anchored pattern instead of parsing the whole thing.
 *
 * What each list holds: lib/scanner/packs/types.ts.
 */

/**
 * Every pattern a check below runs, so the test can hold each to a linear
 * time bound. A pattern is anchored or bounded: the body is whatever the
 * scanned site chose to send.
 */
export const PATTERNS = {
  envHead:
    /^\s*\{\s*"activeProfiles"\s*:\s*\[([^\]]{0,300})\]\s*,\s*(?:"defaultProfiles"\s*:\s*\[[^\]]{0,300}\]\s*,\s*)?"propertySources"\s*:\s*\[/,
  envHeadLegacy:
    /^\s*\{\s*"profiles"\s*:\s*\[[^\]]{0,300}\]\s*,\s*"(?:server\.ports|systemProperties|systemEnvironment|applicationConfig[^"]{0,80})"\s*:\s*\{/,
  sourceName: /"name"\s*:\s*"([^"\\]{1,80})"/g,
  mappingsHead:
    /^\s*\{\s*"contexts"\s*:\s*\{\s*"[^"]{1,80}"\s*:\s*\{\s*"mappings"\s*:\s*\{\s*"dispatcher(?:Servlets|Handlers)"/,
  configpropsHead:
    /^\s*\{\s*"contexts"\s*:\s*\{\s*"[^"]{1,80}"\s*:\s*\{\s*"beans"\s*:\s*\{/,
  configpropsEntry: /"prefix"\s*:\s*"[^"]{1,100}"\s*,\s*"properties"\s*:\s*\{/,
  loggersHead:
    /^\s*\{\s*"levels"\s*:\s*\[\s*"OFF"[^\]]{0,100}\]\s*,\s*"loggers"\s*:\s*\{/,
  jolokiaHead:
    /^\s*\{\s*"request"\s*:\s*\{\s*"type"\s*:\s*"list"[^}]{0,200}\}\s*,\s*"value"\s*:\s*\{/,
  jolokiaDomain:
    /"(java\.lang|java\.nio|java\.util\.logging|com\.sun\.management|jdk\.management\.jfr|JMImplementation|Catalina|Tomcat|org\.springframework\.boot|ch\.qos\.logback\.classic)"\s*:\s*\{/g,
  telescopeConfig:
    /window\.Telescope\s*=\s*\{[^}]{0,400}"path"\s*:\s*"([^"]{0,80})"/,
  telescopeRoot: /\bid=["']telescope["']/,
  routeTable: /<table[^>]{0,80}\bid=["']route_table["']/i,
  railsVersion:
    /Rails version\s{0,20}<\/t[dh]>\s{0,20}<t[dh][^>]{0,80}>\s{0,20}([0-9][\w.-]{0,20})/i,
  werkzeugTitle: /<title>[^<]{0,80}Werkzeug Debugger<\/title>/i,
  werkzeugConsole: /\bCONSOLE_MODE\s*=\s*true\b/,
  werkzeugTrusted: /\bEVALEX_TRUSTED\s*=\s*true\b/,
  kibanaHead:
    /^\s*\{\s*"name"\s*:\s*"([^"]{1,100})"\s*,\s*"uuid"\s*:\s*"[0-9a-fA-F-]{36}"\s*,\s*"version"\s*:\s*\{\s*"number"\s*:\s*"([0-9][\w.-]{0,30})"/,
  prometheusTargetsHead:
    /^\s*\{\s*"status"\s*:\s*"success"\s*,\s*"data"\s*:\s*\{\s*"activeTargets"\s*:\s*\[/,
  jenkinsScriptTitle: /<title>\s{0,10}Script Console\b[^<]{0,40}<\/title>/i,
  jenkinsApiHead:
    /^\s*\{\s*"_class"\s*:\s*"(?:hudson\.model\.Hudson|jenkins\.model\.Jenkins)"/,
  jenkinsApiMode: /"numExecutors"\s*:\s*\d+/,
  jenkinsApiJobs: /"jobs"\s*:\s*\[/,
  traefikRawHead:
    /^\s*\{\s*"(?:routers|middlewares|services|tcpRouters)"\s*:\s*\{/,
  traefikRule: /"rule"\s*:\s*"/,
  traefikEntryPoints: /"entryPoints"\s*:\s*\[/,
  traefikOverviewHead:
    /^\s*\{\s*"http"\s*:\s*\{\s*"routers"\s*:\s*\{\s*"total"\s*:\s*\d+/,
  traefikProviders: /"providers"\s*:\s*\[([^\]]{0,200})\]/,
  consulHead:
    /^\s*\{\s*"Config"\s*:\s*\{\s*"Datacenter"\s*:\s*"([^"]{1,64})"\s*,/,
  consulNode: /"NodeName"\s*:\s*"[^"]{1,100}"/,
  consulVersion: /"Version"\s*:\s*"([0-9][\w.+-]{0,20})"/,
  etcdHead:
    /^\s*\{\s*"action"\s*:\s*"get"\s*,\s*"node"\s*:\s*\{\s*"dir"\s*:\s*true/,
  elasticHead:
    /^\s*\[\s*\{\s*"health"\s*:\s*"(?:green|yellow|red)"\s*,\s*"status"\s*:\s*"(?:open|close)"\s*,\s*"index"\s*:\s*"[^"]{1,200}"/,
  solrHead:
    /^\s*\{\s*"responseHeader"\s*:\s*\{\s*"status"\s*:\s*0\s*,\s*"QTime"\s*:\s*\d+\s*\}\s*,\s*"initFailures"\s*:/,
  nginxActive: /^Active connections:\s{0,4}(\d{1,9})\s{0,4}$/,
  nginxHeader: /^server accepts handled requests\s{0,4}$/,
  nginxTotals: /^\s{0,4}(\d{1,12})\s{1,4}(\d{1,12})\s{1,4}(\d{1,12})\s{0,4}$/,
  nginxLast:
    /^Reading:\s{0,4}\d{1,9}\s{1,4}Writing:\s{0,4}\d{1,9}\s{1,4}Waiting:\s{0,4}\d{1,9}\s{0,4}$/,
  haproxyTitle:
    /<title>\s{0,10}Statistics Report for (?:pid \d{1,10}|HAProxy)[^<]{0,40}<\/title>/i,
  viteClient: /\bcreateHotContext\b/,
  viteTag: /\[vite\]/,
  storybookHead:
    /^\s*\{\s*"v"\s*:\s*\d{1,2}\s*,\s*"(?:entries|stories)"\s*:\s*\{/,
  dockerApi: /^\d{1,2}\.\d{1,3}$/,
  goVersion: /^go\d/,
  airflowHead: /^\s*\{\s*"dags"\s*:\s*\[/,
  apacheInfoHeading: /Apache Server Information/,
  apacheInfoVersion:
    /Server Version:\s{0,10}(?:<[^>]{0,40}>\s{0,10}){0,4}([^<]{1,80})/,
  apacheInfoModule: /Module Name:/,
} as const;

/** The path and query of the URL a probe was answered from, for the evidence line. */
function at(r: ProbeResponse): string {
  try {
    const u = new URL(r.url);
    return u.pathname + u.search;
  } catch {
    return r.url;
  }
}

function mediaType(r: ProbeResponse): string {
  return (r.headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
}

/** An HTML document by its type or its first characters, whatever the status. */
function isHtml(r: ProbeResponse): boolean {
  return (
    mediaType(r).includes("html") ||
    /^\s{0,64}<(?:!doctype|html)\b/i.test(r.body.slice(0, 128))
  );
}

/** A 200 that is not a web page: the shape the data endpoints answer in. */
function isData(r: ProbeResponse): boolean {
  return r.status === 200 && !isHtml(r);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The body as a JSON object, or null when it is not one or was cut at the read limit. */
function parseObject(r: ProbeResponse): Record<string, unknown> | null {
  if (!isData(r)) return null;
  try {
    const value: unknown = JSON.parse(r.body);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function occurrences(body: string, needle: string): number {
  let n = 0;
  for (let i = body.indexOf(needle); i !== -1; i = body.indexOf(needle, i + 1))
    n++;
  return n;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const SPRING_ACTUATOR_YAML = `management:
  endpoints:
    web:
      exposure:
        include: "health"   # nothing else is served on the web port
  server:
    port: 8081              # the rest, if you need it, on an internal port only
  endpoint:
    health:
      show-details: never`;

const SPRING_SECURITY_JAVA = `@Bean
SecurityFilterChain actuator(HttpSecurity http) throws Exception {
  http.securityMatcher(EndpointRequest.toAnyEndpoint())
      .authorizeHttpRequests(a -> a
          .requestMatchers(EndpointRequest.to("health")).permitAll()
          .anyRequest().hasRole("OPS"))
      .httpBasic(Customizer.withDefaults());
  return http.build();
}`;

const SPRING_REFS = [
  "https://docs.spring.io/spring-boot/reference/actuator/endpoints.html",
  "https://cwe.mitre.org/data/definitions/200.html",
];

const NGINX_DENY = `location = /nginx_status {
  stub_status;
  allow 127.0.0.1;
  deny all;
}`;

export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [
    {
      id: "actuator-env-readable",
      title: "Spring Boot /actuator/env answers without a login",
      category: "information-disclosure",
      severity: "high",
      description:
        "The scanner requested /actuator/env and Spring Boot sent back its environment: active profiles and the property sources the application was configured from.",
      riskImpact:
        "The response names every configuration source and its keys, which maps the database, cache, queue and cloud services the application talks to. Values whose key looks secret are masked by default, but a plain-named property, a connection URL or a key stored under an unexpected name is not, and any secret that was ever passed in a property that Spring does not recognise is shown as is.",
      explanation:
        "The actuator's env endpoint is a diagnostic: it reports the same Environment object the application resolves its settings from. The scanner did not send a credential, so the endpoint is on the web port without authentication. This is rated high rather than critical because what leaks depends on what the application keeps in its properties, and Spring masks the obvious secret keys.",
      fixSteps: [
        "Expose only what you need on the web port: management.endpoints.web.exposure.include=health, and put every other endpoint on an internal management port.",
        "If env must stay reachable, require a role for it with Spring Security's EndpointRequest matcher.",
        "Rotate any value the endpoint showed you in the clear, then check the access log for who else requested it.",
      ],
      codeExamples: [
        {
          label: "application.yml: serve only health",
          language: "yaml",
          code: SPRING_ACTUATOR_YAML,
        },
        {
          label: "Spring Security: protect the rest",
          language: "java",
          code: SPRING_SECURITY_JAVA,
        },
      ],
      references: [
        ...SPRING_REFS,
        "https://docs.spring.io/spring-boot/reference/actuator/endpoints.html#actuator.endpoints.security",
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "Spring Boot's /actuator/env answered with the application's environment and no login. How to confirm it and serve only the health endpoint.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner requested /actuator/env and the application's own environment came back, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/actuator/env"],
      method: "GET",
      scanTier: "quick",
      verify(r) {
        if (!isData(r)) return null;
        const head = r.body.slice(0, 8192);
        const modern = PATTERNS.envHead.exec(head);
        const legacy = !modern && PATTERNS.envHeadLegacy.test(head);
        if (!modern && !legacy) return null;
        const names = new Set<string>();
        for (const m of head.matchAll(PATTERNS.sourceName)) {
          names.add(m[1]!);
          if (names.size === 3) break;
        }
        const profiles = (modern?.[1] ?? "").replace(/\s+/g, "");
        return {
          evidence: `${at(r)} answered 200 with the Spring Boot environment (${profiles ? `active profiles ${profiles}` : "no active profile"})${names.size ? `, its first property sources are ${[...names].join(", ")}` : ""}.`,
        };
      },
    },
    {
      id: "actuator-heapdump-readable",
      title: "Spring Boot heap dump downloadable without a login",
      category: "information-disclosure",
      severity: "critical",
      description:
        "The scanner requested the first bytes of /actuator/heapdump and got a JVM heap dump header, so the whole process memory can be downloaded.",
      riskImpact:
        "A heap dump is a copy of the running application's memory. It holds the session tokens, API keys, database passwords, decrypted personal data and recent request bodies that were in memory when it was taken, and an attacker can search it offline for all of them. It can also be requested repeatedly, so what is in memory later is available too.",
      explanation:
        "The scanner asked for 64 bytes with a Range header and the answer began with the HPROF header the JVM writes at the start of every heap dump. It did not download the dump. The heapdump endpoint needs no extra flag to be served once it is exposed on the web, which is why this is critical and not a configuration note.",
      fixSteps: [
        "Remove heapdump from management.endpoints.web.exposure.include, or set management.endpoint.heapdump.access=none on Spring Boot 3.4 and later.",
        "Serve the actuator on a separate internal port and require a role for anything that stays.",
        "Treat every secret that was in memory as exposed: rotate session signing keys, API keys and database credentials, and check the access log for earlier downloads.",
      ],
      codeExamples: [
        {
          label: "application.yml: no heapdump on the web",
          language: "yaml",
          code: `management:
  endpoints:
    web:
      exposure:
        include: "health,info"
  endpoint:
    heapdump:
      access: none`,
        },
      ],
      references: [
        "https://docs.spring.io/spring-boot/api/rest/actuator/heapdump.html",
        "https://docs.spring.io/spring-boot/reference/actuator/endpoints.html#actuator.endpoints.security",
        "https://cwe.mitre.org/data/definitions/200.html",
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "A Spring Boot /actuator/heapdump that answers without a login hands out the process memory, secrets included. How to confirm and close it.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner requested the first bytes of the file and they were the JVM heap dump header, which is the exposure itself.",
      paths: ["/actuator/heapdump", "/heapdump"],
      method: "GET",
      range: { start: 0, end: 63 },
      scanTier: "quick",
      verify(r) {
        if (r.status !== 200 && r.status !== 206) return null;
        const head = new TextDecoder("latin1").decode(r.bytes.subarray(0, 17));
        // The header is "JAVA PROFILE 1.0.<n>" followed by a NUL byte.
        const hprof =
          head === "JAVA PROFILE 1.0." &&
          r.bytes.length > 18 &&
          r.bytes[17]! >= 0x31 &&
          r.bytes[17]! <= 0x33 &&
          r.bytes[18] === 0;
        const gzipped =
          r.bytes[0] === 0x1f &&
          r.bytes[1] === 0x8b &&
          /heapdump/i.test(r.headers.get("content-disposition") ?? "");
        if (!hprof && !gzipped) return null;
        const total = /\/(\d{1,15})$/.exec(
          r.headers.get("content-range") ?? "",
        )?.[1];
        // A 206 without Content-Range carries the slice length, not the file size.
        const size =
          total ?? (r.status === 200 ? r.headers.get("content-length") : null);
        const excerpt: EvidenceExcerpt = {
          label: "First bytes",
          value: hprof
            ? new TextDecoder("latin1").decode(r.bytes.subarray(0, 18))
            : "1f 8b (gzip), Content-Disposition names a heapdump",
        };
        return {
          evidence: `${at(r)} began with ${hprof ? "the JVM heap dump header" : "a gzip stream named as a heap dump"}${size && /^\d+$/.test(size) ? `; the file is ${size} bytes` : ""}. Only 64 bytes were read.`,
          excerpts: [excerpt],
        };
      },
    },
    {
      id: "actuator-mappings-readable",
      title: "Spring Boot /actuator/mappings lists every route",
      category: "information-disclosure",
      severity: "medium",
      description:
        "The scanner requested /actuator/mappings and Spring Boot returned its request-mapping table, every route and handler method in the application.",
      riskImpact:
        "The table names each URL the application serves, including admin and internal routes that no page links to, the HTTP methods they accept and the controller class and method behind them. It turns blind path guessing into reading a list, and it shows which routes have no security filter in front of them.",
      explanation:
        "The mappings endpoint reports the dispatcher's routing table. The scanner read the start of it without a credential. It is rated medium because it discloses structure and not data, but structure is what an attacker needs before attacking the routes that matter.",
      fixSteps: [
        "Drop mappings from management.endpoints.web.exposure.include so only health is served on the web port.",
        "Move the actuator to an internal management port, or require a role for it.",
        "Review the routes it listed: any admin or internal route that had no authentication should get one.",
      ],
      codeExamples: [
        {
          label: "application.yml: serve only health",
          language: "yaml",
          code: SPRING_ACTUATOR_YAML,
        },
      ],
      references: SPRING_REFS,
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "Spring Boot's /actuator/mappings answered with the full route table and no login. How to confirm it and stop serving it on the web port.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /actuator/mappings and recognised Spring Boot's own routing table in the answer.",
      paths: ["/actuator/mappings"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r) || !PATTERNS.mappingsHead.test(r.body.slice(0, 2048)))
          return null;
        const handlers = occurrences(r.body, '"handler"');
        return {
          evidence: `${at(r)} answered 200 with Spring Boot's request-mapping table${handlers ? `, ${plural(handlers, "handler", "handlers")} in the part read` : ""}.`,
        };
      },
    },
    {
      id: "actuator-configprops-readable",
      title: "Spring Boot /actuator/configprops shows the configuration",
      category: "information-disclosure",
      severity: "medium",
      description:
        "The scanner requested /actuator/configprops and Spring Boot returned its bound configuration properties, grouped by prefix.",
      riskImpact:
        "Each configuration class is listed with its prefix and the values bound to it: datasource URLs and usernames, mail hosts, cloud endpoints, feature flags and timeouts. Keys that look secret are masked by default and from Spring Boot 3 values are hidden unless allowed, but older versions and custom property names show the real value.",
      explanation:
        "The scanner read the start of the response and found Spring Boot's configuration report: a contexts object, a beans map, and a prefix with its properties for each entry. A different actuator document, such as the beans list, does not have that pair, so it does not trigger this check.",
      fixSteps: [
        "Remove configprops from the web exposure list and serve only health.",
        "On Spring Boot 3 and later leave management.endpoint.configprops.show-values at its default of never.",
        "Rotate any credential the report showed unmasked.",
      ],
      codeExamples: [
        {
          label: "application.yml: values stay hidden",
          language: "yaml",
          code: `management:
  endpoints:
    web:
      exposure:
        include: "health"
  endpoint:
    configprops:
      show-values: never`,
        },
      ],
      references: SPRING_REFS,
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "Spring Boot's /actuator/configprops answered with the bound configuration and no login. How to confirm it and keep values hidden.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner requested /actuator/configprops and the application's bound configuration came back, which is the exposure itself.",
      paths: ["/actuator/configprops"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r)) return null;
        if (!PATTERNS.configpropsHead.test(r.body.slice(0, 2048))) return null;
        if (!PATTERNS.configpropsEntry.test(r.body)) return null;
        const prefixes = occurrences(r.body, '"prefix"');
        return {
          evidence: `${at(r)} answered 200 with Spring Boot's configuration report, ${plural(prefixes, "property prefix", "property prefixes")} in the part read.`,
        };
      },
    },
    {
      id: "actuator-loggers-readable",
      title: "Spring Boot /actuator/loggers answers without a login",
      category: "information-disclosure",
      severity: "low",
      description:
        "The scanner requested /actuator/loggers and Spring Boot listed its loggers with their configured levels.",
      riskImpact:
        "The list shows the application's package and class names and which of them are set to DEBUG or TRACE, which is both a map of the code and a hint at where verbose logs, with request data in them, are being written. The same endpoint accepts a write that changes a level, which is why it is worth closing along with the rest.",
      explanation:
        "The scanner only read: it sent no request that changes a level. Seeing the loggers document without a credential shows the actuator is on the web port without authentication, and this is the least sensitive of the endpoints the pack checks, so it is rated low.",
      fixSteps: [
        "Remove loggers from the web exposure list.",
        "Serve the actuator on an internal port or behind a role.",
        "Set production loggers back to INFO if the list showed DEBUG or TRACE.",
      ],
      codeExamples: [
        {
          label: "application.yml: serve only health",
          language: "yaml",
          code: SPRING_ACTUATOR_YAML,
        },
      ],
      references: SPRING_REFS,
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "Spring Boot's /actuator/loggers answered with every logger and its level, no login needed. How to confirm it and close the endpoint.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /actuator/loggers and recognised Spring Boot's own logger report in the answer.",
      paths: ["/actuator/loggers"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r) || !PATTERNS.loggersHead.test(r.body.slice(0, 1024)))
          return null;
        const debug = occurrences(r.body, '"configuredLevel":"DEBUG"');
        const trace = occurrences(r.body, '"configuredLevel":"TRACE"');
        return {
          evidence: `${at(r)} answered 200 with the logger report${debug + trace ? `, ${plural(debug + trace, "logger", "loggers")} set to DEBUG or TRACE in the part read` : ""}.`,
        };
      },
    },
    {
      id: "jolokia-list-readable",
      title: "Jolokia JMX gateway lists its MBeans without a login",
      category: "configuration",
      severity: "high",
      description:
        "The scanner requested Jolokia's list operation and the JVM's MBean registry came back over HTTP.",
      riskImpact:
        "Jolokia turns JMX into a web API: anyone who can read the MBean list can read every attribute it names, including heap and thread data, logging and connection pool settings, and can call the operations it lists. Public Jolokia endpoints have been used to reconfigure logging and, through the operations of some MBeans, to run code.",
      explanation:
        "The scanner sent a GET, which Jolokia answers for read operations, and received the list with its request type echoed back. It did not read any attribute and did not call any operation. An exposed Jolokia agent is high because the same endpoint serves operations as well as the listing.",
      fixSteps: [
        "Remove the Jolokia agent or its servlet from production, or exclude jolokia from the actuator's web exposure list.",
        "If it must stay, bind it to an internal interface and require authentication, and restrict operations with a jolokia-access.xml policy.",
        "Check the access log for requests to /jolokia/exec and /jolokia/write.",
      ],
      codeExamples: [
        {
          label: "jolokia-access.xml: read only, internal callers",
          language: "xml",
          code: `<restrict>
  <remote><host>10.0.0.0/8</host></remote>
  <commands><command>read</command><command>list</command></commands>
</restrict>`,
        },
      ],
      references: [
        "https://jolokia.org/reference/html/manual/security.html",
        "https://docs.spring.io/spring-boot/reference/actuator/jmx.html",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "A Jolokia endpoint that lists the JVM's MBeans without a login exposes JMX over HTTP. How to confirm it and lock the agent down.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested Jolokia's list operation and the answer carried Jolokia's own response envelope.",
      tier: "exploitable",
      paths: ["/jolokia/list", "/actuator/jolokia/list"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (r.status !== 200 || isHtml(r)) return null;
        if (!PATTERNS.jolokiaHead.test(r.body.slice(0, 1024))) return null;
        const domains = new Set<string>();
        for (const m of r.body.slice(0, 16384).matchAll(PATTERNS.jolokiaDomain))
          domains.add(m[1]!);
        return {
          evidence: `${at(r)} answered 200 with the JMX MBean list${domains.size ? `, including ${[...domains].slice(0, 4).join(", ")}` : ""}.`,
        };
      },
    },
    {
      id: "laravel-telescope-dashboard-open",
      title: "Laravel Telescope dashboard open to visitors",
      category: "configuration",
      severity: "high",
      description:
        "The scanner requested /telescope and got Telescope's dashboard page, which Laravel only serves when the Telescope gate lets the visitor in.",
      riskImpact:
        "Telescope records every request the application handles with its headers, cookies and session, each database query with its bindings, queued jobs, mail, cache keys and exceptions. A visitor who can open the dashboard can read other users' session cookies and password reset links as they pass through.",
      explanation:
        "Outside the local environment Telescope answers 403 unless the gate in TelescopeServiceProvider allows the user. A 200 with the dashboard's page therefore means the gate admits an anonymous visitor, or Telescope is running in an environment where it should be off. The scanner read the page and the script configuration it carries, nothing more.",
      fixSteps: [
        "Disable Telescope in production with TELESCOPE_ENABLED=false, or install it as a dev dependency so it is not deployed.",
        "If it must run, write the gate in TelescopeServiceProvider so it admits named staff only, never a closure that returns true.",
        "Prune the Telescope tables and rotate anything they hold: session secrets, tokens, reset links.",
      ],
      codeExamples: [
        {
          label: "TelescopeServiceProvider: staff only",
          language: "php",
          code: `protected function gate(): void
{
    Gate::define('viewTelescope', function ($user) {
        return in_array($user->email, ['ops@example.com']);
    });
}`,
        },
      ],
      references: [
        "https://laravel.com/docs/telescope#dashboard-authorization",
        "https://laravel.com/docs/telescope#installation",
        "https://cwe.mitre.org/data/definitions/489.html",
      ],
      cwe: "CWE-489",
      owasp: "A05:2021",
      seoDescription:
        "Laravel Telescope's dashboard opened for an anonymous visitor, so recorded requests and sessions may be readable. How to confirm and close it.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /telescope and the answer carried Telescope's own page script and root element.",
      tier: "exploitable",
      paths: ["/telescope"],
      method: "GET",
      scanTier: "quick",
      verify(r) {
        if (r.status !== 200) return null;
        const body = r.body.slice(0, 32768);
        const config = PATTERNS.telescopeConfig.exec(body);
        if (!config || !PATTERNS.telescopeRoot.test(body)) return null;
        return {
          evidence: `${at(r)} answered 200 with the Telescope dashboard page, configured at the path "${config[1]}".`,
        };
      },
    },
    {
      id: "laravel-horizon-api-open",
      title: "Laravel Horizon API answers without a login",
      category: "configuration",
      severity: "medium",
      description:
        "The scanner requested /horizon/api/stats and Horizon returned the queue supervisor's status as JSON.",
      riskImpact:
        "Horizon's API shows throughput, wait times, failed job counts and queue names, and the same gate covers its job endpoints, which list queued and failed jobs with their payloads. Payloads carry whatever the job was given: user ids, email addresses, tokens, webhook bodies.",
      explanation:
        "Horizon's routes answer 403 outside the local environment unless the gate in HorizonServiceProvider admits the user. A 200 with the stats document means the gate lets an anonymous visitor in. The scanner read only the stats endpoint, which is why this is rated medium: the payload endpoints are what make it serious, and they sit behind the same gate.",
      fixSteps: [
        "Edit the viewHorizon gate in HorizonServiceProvider so only named staff pass.",
        "Keep Horizon off the public hostname: serve it on an internal host or behind your VPN.",
        "Flush failed jobs whose payloads held personal data once you have the incident cleared.",
      ],
      codeExamples: [
        {
          label: "HorizonServiceProvider: staff only",
          language: "php",
          code: `protected function gate(): void
{
    Gate::define('viewHorizon', function ($user) {
        return in_array($user->email, ['ops@example.com']);
    });
}`,
        },
      ],
      references: [
        "https://laravel.com/docs/horizon#dashboard-authorization",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "Laravel Horizon's /horizon/api/stats answered without a login, so the queue dashboard is open. How to confirm it and tighten the gate.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /horizon/api/stats and the answer had the fields Horizon's own stats endpoint returns.",
      paths: ["/horizon/api/stats"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        const stats = parseObject(r);
        if (!stats) return null;
        const state = stats.status;
        if (
          typeof stats.jobsPerMinute !== "number" ||
          typeof stats.processes !== "number" ||
          (state !== "running" && state !== "paused" && state !== "inactive")
        )
          return null;
        return {
          evidence: `${at(r)} answered 200 with Horizon's queue stats: status ${state}, ${plural(stats.processes, "process", "processes")}, ${stats.jobsPerMinute} jobs a minute.`,
        };
      },
    },
    {
      id: "laravel-ignition-health-check-open",
      title: "Laravel Ignition routes are reachable on a live site",
      category: "configuration",
      severity: "medium",
      description:
        "The scanner requested /_ignition/health-check and the application answered with Ignition's own capability report, so debug mode is on.",
      riskImpact:
        "Ignition's routes exist only while APP_DEBUG is true. When the report says commands can be executed, the site runs a version of Ignition that CVE-2021-3129 let an unauthenticated visitor turn into remote code execution through a file write. When it says false, debug mode still serves full stack traces with source and environment values on every error.",
      explanation:
        "The answer is a one-key JSON document, can_execute_commands, which only Ignition sends. The scanner read it with a GET and sent nothing else. It reports critical when the value is true, because that is the precondition of the published exploit chain, and medium when false, because debug mode is the finding then.",
      fixSteps: [
        "Set APP_DEBUG=false and APP_ENV=production in the live environment, then clear the config cache with php artisan config:cache.",
        "Upgrade facade/ignition (or spatie/laravel-ignition) to a patched release and keep it in require-dev only.",
        "If it was true on a public host for any period, treat the server as possibly compromised and rotate APP_KEY and every secret in .env.",
      ],
      codeExamples: [
        {
          label: ".env on the live server",
          language: "ini",
          code: "APP_ENV=production\nAPP_DEBUG=false",
        },
      ],
      references: [
        "https://nvd.nist.gov/vuln/detail/CVE-2021-3129",
        "https://laravel.com/docs/configuration#debug-mode",
        "https://cwe.mitre.org/data/definitions/489.html",
      ],
      cwe: "CWE-489",
      owasp: "A05:2021",
      seoDescription:
        "Laravel's /_ignition/health-check answered, so debug mode is on, and a true value is the opening for CVE-2021-3129. How to confirm and fix.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested the health-check route and the answer was Ignition's own one-key report.",
      paths: ["/_ignition/health-check"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        const report = parseObject(r);
        if (!report) return null;
        const keys = Object.keys(report);
        if (keys.length !== 1 || keys[0] !== "can_execute_commands")
          return null;
        const can = report.can_execute_commands;
        if (typeof can !== "boolean") return null;
        return {
          evidence: `${at(r)} answered 200 with {"can_execute_commands": ${can}}, so Ignition is mounted and debug mode is on.`,
          ...(can ? { severity: "critical" as const } : {}),
        };
      },
    },
    {
      id: "rails-info-pages-exposed",
      title: "Rails development info pages served on a live site",
      category: "configuration",
      severity: "medium",
      description:
        "The scanner requested /rails/info/routes or /rails/info/properties and got a Rails development page, so the app is running with development error handling.",
      riskImpact:
        "The routes page lists every route the application defines, including admin and internal ones, and the properties page names the Rails, Ruby and Rack versions, the environment and the middleware stack. Both are only mounted when Rails treats requests as local, which also means every error page carries a full backtrace with source lines and environment details.",
      explanation:
        "Rails serves /rails/info only when consider_all_requests_local is true, which is the development default and never the production one. The scanner recognised the routes table by its element id, or the properties page by its version rows. It read the page and sent nothing else.",
      fixSteps: [
        "Run the live app with RAILS_ENV=production, and confirm config.consider_all_requests_local is false in config/environments/production.rb.",
        "Check that the process manager does not start the app with the development server or a development environment variable.",
        "Review the routes the page listed and add authentication to any admin route that had none.",
      ],
      codeExamples: [
        {
          label: "config/environments/production.rb",
          language: "ruby",
          code: "config.consider_all_requests_local = false",
        },
      ],
      references: [
        "https://guides.rubyonrails.org/configuring.html",
        "https://cwe.mitre.org/data/definitions/489.html",
      ],
      cwe: "CWE-489",
      owasp: "A05:2021",
      seoDescription:
        "Rails' /rails/info/routes or /rails/info/properties answered, which only happens in development mode. How to confirm it and run in production.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested the Rails info page and recognised its own route table or version rows in the answer.",
      paths: ["/rails/info/routes", "/rails/info/properties"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (r.status !== 200) return null;
        const body = r.body.slice(0, 32768);
        if (PATTERNS.routeTable.test(body))
          return {
            evidence: `${at(r)} answered 200 with the Rails route table (a table with the id route_table).`,
          };
        if (
          body.includes("Rails version") &&
          body.includes("Ruby version") &&
          /<table\b/i.test(body)
        ) {
          const version = PATTERNS.railsVersion.exec(body)?.[1];
          return {
            evidence: `${at(r)} answered 200 with the Rails properties page${version ? `, Rails ${version}` : ""}.`,
          };
        }
        return null;
      },
    },
    {
      id: "werkzeug-console-reachable",
      title: "Werkzeug interactive console reachable",
      category: "configuration",
      severity: "high",
      description:
        "The scanner requested /console and got the Werkzeug debugger's interactive console page, so the Flask app is running in debug mode.",
      riskImpact:
        "The console runs Python in the server process. By default it is locked behind a PIN, but the PIN is derived from values read off the machine, and any file-read bug in the app, or a leaked username and machine id, lets an attacker compute it. When the page says the console is already trusted there is no PIN to defeat.",
      explanation:
        "The debugger serves /console whenever it is attached, and its page carries CONSOLE_MODE in a script. The scanner reads that and the page title, nothing else. The page is reported at high when the console is locked and critical when it is already trusted (EVALEX_TRUSTED is true), because then a visitor can type commands immediately.",
      fixSteps: [
        "Run the app with a production server (gunicorn, uWSGI, waitress) and never with flask run --debug or app.run(debug=True) on a public host.",
        "Make sure FLASK_DEBUG is unset and the debugger is not enabled through a wrapper or a Dockerfile command.",
        "If a debug build was public, assume the host was reachable by an attacker and rotate the secrets it holds.",
      ],
      codeExamples: [
        {
          label: "Serve with a production server",
          language: "bash",
          code: "gunicorn --workers 4 --bind 0.0.0.0:8000 app:app",
        },
      ],
      references: [
        "https://werkzeug.palletsprojects.com/en/stable/debug/",
        "https://flask.palletsprojects.com/en/stable/debugging/",
        "https://cwe.mitre.org/data/definitions/489.html",
      ],
      cwe: "CWE-489",
      owasp: "A05:2021",
      seoDescription:
        "The Werkzeug debugger console answered at /console, so a Flask app is running in debug mode. How to confirm it and serve production code safely.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /console and the page carried the Werkzeug debugger's own title and console flag.",
      paths: ["/console"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (r.status !== 200) return null;
        const body = r.body.slice(0, 32768);
        if (
          !PATTERNS.werkzeugTitle.test(body) ||
          !PATTERNS.werkzeugConsole.test(body)
        )
          return null;
        const trusted = PATTERNS.werkzeugTrusted.test(body);
        return {
          evidence: `${at(r)} answered 200 with the Werkzeug debugger console, ${trusted ? "already trusted, with no PIN prompt" : "behind its PIN prompt"}.`,
          ...(trusted ? { severity: "critical" as const } : {}),
        };
      },
    },
    {
      id: "kibana-status-api-open",
      title: "Kibana status API answers without a login",
      category: "information-disclosure",
      severity: "medium",
      description:
        "The scanner requested /api/status and Kibana (or OpenSearch Dashboards) returned its name, instance id and exact version.",
      riskImpact:
        "The exact version and instance id tell an attacker which published Kibana flaws apply. Kibana only answers this endpoint anonymously when security is switched off or status.allowAnonymous is true, so the dashboards, saved queries and the Elasticsearch data behind them are often open as well.",
      explanation:
        "Kibana's status API returns 401 for anonymous callers once Elastic security is on, unless status.allowAnonymous is set. The scanner read the first fields of a 200 answer, which carry the instance name, a UUID and a version number in the shape only Kibana and its OpenSearch fork send, and went no further.",
      fixSteps: [
        "Turn on Elastic security (or the OpenSearch security plugin) so Kibana asks for a login.",
        "Leave status.allowAnonymous at false in kibana.yml.",
        "Keep Kibana on an internal network or behind a VPN or an authenticating proxy.",
      ],
      codeExamples: [
        {
          label: "kibana.yml",
          language: "yaml",
          code: "status.allowAnonymous: false\nxpack.security.enabled: true",
        },
      ],
      references: [
        "https://www.elastic.co/guide/en/kibana/current/xpack-security.html",
        "https://www.elastic.co/guide/en/kibana/current/settings.html",
        "https://cwe.mitre.org/data/definitions/200.html",
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "Kibana's /api/status answered with its version and instance id and no login, which often means security is off. How to confirm and fix it.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /api/status and the answer began with the name, UUID and version fields Kibana sends.",
      paths: ["/api/status"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r)) return null;
        const head = PATTERNS.kibanaHead.exec(r.body.slice(0, 1024));
        if (!head) return null;
        return {
          evidence: `${at(r)} answered 200 with the status of instance "${head[1]}", version ${head[2]}.`,
        };
      },
    },
    {
      id: "prometheus-targets-api-open",
      title: "Prometheus targets API answers without a login",
      category: "information-disclosure",
      severity: "medium",
      description:
        "The scanner requested /api/v1/targets and a Prometheus server listed its active scrape targets.",
      riskImpact:
        "Each target is an internal host and port with its job name and labels, so the answer is an inventory of the internal services being monitored, with their addresses. The same server's query API usually answers too, which lets anyone read the metrics, including the ones named after customers or internal systems.",
      explanation:
        "Prometheus ships with no authentication, which is why the targets endpoint is open on any server that was put on a public address without a proxy in front. The scanner read the start of the standard API envelope and counted entries, and did not run a query.",
      fixSteps: [
        "Put Prometheus behind a reverse proxy that requires authentication, or bind it to an internal interface only.",
        "Use --web.config.file to enable basic auth and TLS if the server must be reachable.",
        "Check which labels the targets carried and remove any that hold credentials or customer names.",
      ],
      codeExamples: [
        {
          label: "web.yml: basic authentication",
          language: "yaml",
          code: `basic_auth_users:
  ops: $2y$10$replace-with-a-bcrypt-hash`,
        },
      ],
      references: [
        "https://prometheus.io/docs/operating/security/",
        "https://prometheus.io/docs/prometheus/latest/querying/api/#targets",
        "https://cwe.mitre.org/data/definitions/200.html",
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "A Prometheus /api/v1/targets that answers without a login lists your internal scrape targets. How to confirm it and put auth in front.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /api/v1/targets and the answer was Prometheus's own API envelope with an activeTargets list.",
      paths: ["/api/v1/targets"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (
          !isData(r) ||
          !PATTERNS.prometheusTargetsHead.test(r.body.slice(0, 512))
        )
          return null;
        const targets = occurrences(r.body, '"scrapeUrl"');
        return {
          evidence: `${at(r)} answered 200 with Prometheus's active targets, ${plural(targets, "scrape URL", "scrape URLs")} in the part read.`,
        };
      },
    },
    {
      id: "jenkins-script-console-open",
      title: "Jenkins script console open to visitors",
      category: "configuration",
      severity: "critical",
      description:
        "The scanner requested /script and Jenkins served the Groovy script console, which runs code on the controller for whoever can submit it.",
      riskImpact:
        "The console executes arbitrary Groovy in the Jenkins controller's JVM. Whoever can open it can read the credentials store, every job's secrets and the build logs, run commands on the host, and reach every agent and every deployment target Jenkins holds keys for.",
      explanation:
        "Jenkins renders this page only for a user with the overall RunScripts permission, and answers 403 or a login redirect to everyone else. A 200 with the console's title and its Groovy form therefore means the anonymous user holds that permission. The scanner read the page and did not submit anything.",
      fixSteps: [
        "Enable security in Manage Jenkins, Security, and set Authorization to a matrix or role strategy where Anonymous has no permissions.",
        "Remove Overall/RunScripts from every group except administrators.",
        "Treat the controller as compromised until proven otherwise: rotate the credentials stored in Jenkins and review recent builds and the system log.",
      ],
      codeExamples: [
        {
          label: "Configuration as Code: no anonymous access",
          language: "yaml",
          code: `jenkins:
  authorizationStrategy:
    globalMatrix:
      permissions:
        - "Overall/Administer:admin"
        - "Overall/Read:authenticated"`,
        },
      ],
      references: [
        "https://www.jenkins.io/doc/book/managing/script-console/",
        "https://www.jenkins.io/doc/book/security/",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "Jenkins' Groovy script console answered an anonymous visitor, which is remote code execution on the controller. How to confirm it and lock Jenkins.",
      evidenceClass: "proof",
      evidenceNote:
        "Jenkins serves the script console only to a user allowed to run scripts, so the page itself shows that this visitor is.",
      paths: ["/script", "/jenkins/script"],
      method: "GET",
      scanTier: "quick",
      verify(r) {
        if (r.status !== 200) return null;
        const body = r.body.slice(0, 32768);
        if (
          !PATTERNS.jenkinsScriptTitle.test(body) ||
          !body.includes("Groovy") ||
          !/<textarea\b/i.test(body)
        )
          return null;
        const version = r.headers.get("x-jenkins");
        return {
          evidence: `${at(r)} answered 200 with the Jenkins script console and its Groovy form${version ? ` (X-Jenkins ${version})` : ""}.`,
        };
      },
    },
    {
      id: "jenkins-api-anonymous-read",
      title: "Jenkins JSON API readable by anonymous visitors",
      category: "information-disclosure",
      severity: "medium",
      description:
        "The scanner requested /api/json and Jenkins returned its controller description and job list without a login.",
      riskImpact:
        "Anonymous read access lists every job name, its URL and build status, the controller's node and label setup, and usually the build logs and workspaces behind each job, where secrets and internal hostnames end up. It also names the projects and pipelines worth attacking next.",
      explanation:
        "The root API document is what Jenkins sends when Overall/Read is granted to Anonymous. The scanner recognised the hudson.model class name and the controller fields in the first part of the answer. It is rated medium because the job list is the visible part and the build logs behind it vary by installation.",
      fixSteps: [
        "In Manage Jenkins, Security, remove Overall/Read from Anonymous, or enable 'Logged-in users can do anything' with anonymous access off.",
        "Mark internal projects with folder permissions so being logged in is not enough to read every job.",
        "Check recent build logs for secrets that were printed, and rotate them.",
      ],
      codeExamples: [
        {
          label: "Configuration as Code: authenticated read only",
          language: "yaml",
          code: `jenkins:
  authorizationStrategy:
    loggedInUsersCanDoAnything:
      allowAnonymousRead: false`,
        },
      ],
      references: [
        "https://www.jenkins.io/doc/book/security/",
        "https://www.jenkins.io/doc/book/using/remote-access-api/",
        "https://cwe.mitre.org/data/definitions/200.html",
      ],
      cwe: "CWE-200",
      owasp: "A01:2021",
      seoDescription:
        "Jenkins' /api/json answered an anonymous visitor with its job list and controller details. How to confirm it and turn anonymous read off.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /api/json and the answer had Jenkins's own class name, executor count and job list.",
      paths: ["/api/json"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r)) return null;
        const body = r.body.slice(0, 8192);
        if (
          !PATTERNS.jenkinsApiHead.test(body) ||
          !PATTERNS.jenkinsApiMode.test(body) ||
          !PATTERNS.jenkinsApiJobs.test(body)
        )
          return null;
        return {
          evidence: `${at(r)} answered 200 with the Jenkins controller description and its job list.`,
        };
      },
    },
    {
      id: "traefik-api-open",
      title: "Traefik API answers without a login",
      category: "configuration",
      severity: "medium",
      description:
        "The scanner requested Traefik's API and got its routing configuration or overview as JSON.",
      riskImpact:
        "The raw data lists every router with its host rules, the internal address of every backend service, the middlewares in front of them and the providers in use. It is a complete map of what the proxy fronts, including services that are not linked from anywhere and the internal hostnames they run on.",
      explanation:
        "The API is switched on by api.insecure=true or by routing the api@internal service to a public entrypoint without a middleware. The scanner recognised either the rawdata structure (routers with a rule and entryPoints) or the overview document (router totals and a providers list), and only read.",
      fixSteps: [
        "Set api.insecure to false and expose api@internal through a router on a private entrypoint only.",
        "Put an authentication middleware (basicAuth, forwardAuth) on the dashboard router.",
        "Take the dashboard and API off public hostnames when you do not need them there.",
      ],
      codeExamples: [
        {
          label: "traefik.yml: no insecure API",
          language: "yaml",
          code: `api:
  dashboard: true
  insecure: false`,
        },
      ],
      references: [
        "https://doc.traefik.io/traefik/operations/api/",
        "https://doc.traefik.io/traefik/operations/dashboard/",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "A Traefik API that answers without a login lists your routers, backends and middlewares. How to confirm it and take the dashboard private.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested Traefik's API and the answer had the router, rule and provider structure only Traefik sends.",
      paths: ["/api/rawdata", "/api/overview"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r)) return null;
        const body = r.body.slice(0, 32768);
        if (
          PATTERNS.traefikRawHead.test(body) &&
          PATTERNS.traefikRule.test(body) &&
          PATTERNS.traefikEntryPoints.test(body)
        ) {
          const routers = occurrences(body, '"entryPoints"');
          return {
            evidence: `${at(r)} answered 200 with Traefik's raw configuration, ${plural(routers, "router", "routers")} in the part read.`,
          };
        }
        if (PATTERNS.traefikOverviewHead.test(body)) {
          const providers = PATTERNS.traefikProviders.exec(body)?.[1];
          if (providers === undefined) return null;
          return {
            evidence: `${at(r)} answered 200 with Traefik's overview, providers ${providers.replace(/\s+/g, "")}.`,
          };
        }
        return null;
      },
    },
    {
      id: "consul-agent-self-open",
      title: "Consul agent API answers without a token",
      category: "configuration",
      severity: "high",
      description:
        "The scanner requested /v1/agent/self and a Consul agent returned its configuration without an ACL token.",
      riskImpact:
        "An agent that answers its own configuration with no token has ACLs off or in default-allow. The same API then lets a caller read the key/value store, list and register services, and run health-check scripts when script checks are enabled, which is a path to commands on every node in the datacenter.",
      explanation:
        "The scanner recognised Consul's agent document by its Config object with a Datacenter and a NodeName. It read the answer and sent no other request. This is high because the missing token is the finding: what an unauthenticated agent allows next depends on the ACL default policy, which is allow when ACLs are not enabled.",
      fixSteps: [
        "Enable ACLs with a default policy of deny and bootstrap a management token.",
        "Bind the HTTP API to localhost or an internal interface, and set enable_script_checks and enable_local_script_checks to false.",
        "Do not publish port 8500 or 8501 on a public address; put the UI behind an authenticating proxy.",
      ],
      codeExamples: [
        {
          label: "Consul agent configuration",
          language: "hcl",
          code: `acl {
  enabled        = true
  default_policy = "deny"
}
client_addr = "127.0.0.1"`,
        },
      ],
      references: [
        "https://developer.hashicorp.com/consul/docs/security/acl",
        "https://developer.hashicorp.com/consul/api-docs/agent",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "A Consul agent answered /v1/agent/self with no ACL token, so its API is open. How to confirm it and enable ACLs with a deny default.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /v1/agent/self and the answer was Consul's own agent document with its datacenter and node name.",
      tier: "exploitable",
      paths: ["/v1/agent/self"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r)) return null;
        const head = r.body.slice(0, 4096);
        const dc = PATTERNS.consulHead.exec(head);
        if (!dc || !PATTERNS.consulNode.test(head)) return null;
        const version = PATTERNS.consulVersion.exec(head)?.[1];
        return {
          evidence: `${at(r)} answered 200 with the agent's configuration for datacenter "${dc[1]}"${version ? `, Consul ${version}` : ""}.`,
        };
      },
    },
    {
      id: "etcd-v2-keys-readable",
      title: "etcd key listing readable without credentials",
      category: "configuration",
      severity: "high",
      description:
        "The scanner requested /v2/keys/ and an etcd server returned the root of its key space.",
      riskImpact:
        "etcd holds configuration and coordination data for whatever runs on it, and in a Kubernetes or service-discovery setup that includes secrets, service addresses and leader locks. The v2 API that answered also accepts writes on the same URL, so an open listing usually means an attacker can change that data as well as read it.",
      explanation:
        "The scanner recognised etcd's v2 response envelope: an action of get and a node that is a directory. It requested only the root, did not recurse and did not send a write. The v2 API is off by default from etcd 3.4, so an answer also means an old or specially configured server.",
      fixSteps: [
        "Enable client certificate authentication on the client URLs (--client-cert-auth with --trusted-ca-file) and bind them to an internal address.",
        "Turn the v2 API off with --enable-v2=false unless something still depends on it.",
        "Rotate whatever the keys held, and check the etcd log for writes you do not recognise.",
      ],
      codeExamples: [
        {
          label: "etcd flags: authenticated, v3 only",
          language: "bash",
          code: `etcd --client-cert-auth --trusted-ca-file=/etc/etcd/ca.pem \\
     --cert-file=/etc/etcd/server.pem --key-file=/etc/etcd/server-key.pem \\
     --listen-client-urls=https://10.0.0.5:2379 --enable-v2=false`,
        },
      ],
      references: [
        "https://etcd.io/docs/latest/op-guide/security/",
        "https://etcd.io/docs/latest/op-guide/authentication/rbac/",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "An etcd server answered /v2/keys/ with its key space and no client certificate. How to confirm it and require authentication.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner requested the root of the key space and etcd returned a directory listing, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/v2/keys/"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r) || !PATTERNS.etcdHead.test(r.body.slice(0, 512)))
          return null;
        const keys = occurrences(r.body, '"key"');
        const index = r.headers.get("x-etcd-index");
        return {
          evidence: `${at(r)} answered 200 with the etcd root directory${keys ? `, ${plural(keys, "key", "keys")} listed` : ", empty"}${index && /^\d+$/.test(index) ? `; X-Etcd-Index ${index}` : ""}.`,
        };
      },
    },
    {
      id: "elasticsearch-cat-indices-open",
      title: "Elasticsearch index list readable without credentials",
      category: "configuration",
      severity: "high",
      description:
        "The scanner requested /_cat/indices on the site's own origin and an Elasticsearch or OpenSearch node listed its indices.",
      riskImpact:
        "Index names, document counts and sizes are listed, and a node that answers this without credentials also answers search and, unless it is read-only, bulk writes and index deletion. Open Elasticsearch nodes are routinely scraped for their data and have been wiped and ransomed.",
      explanation:
        "The scanner requested the JSON form of the cat API and recognised its first row: health, status and index in the order Elasticsearch writes them. It did not search, read a document or write. Because the cat API sits behind the same security as search, an answer means the data is reachable.",
      fixSteps: [
        "Turn on Elasticsearch security (xpack.security.enabled: true, or the OpenSearch security plugin) and set passwords for the built-in users.",
        "Bind http.host to an internal address and keep 9200 off the public internet, or proxy it with authentication.",
        "Check _cat/indices for indices you did not create, which is how a ransom note appears, and restore from a snapshot if data was taken.",
      ],
      codeExamples: [
        {
          label: "elasticsearch.yml",
          language: "yaml",
          code: `xpack.security.enabled: true
xpack.security.http.ssl.enabled: true
network.host: 10.0.0.5`,
        },
      ],
      references: [
        "https://www.elastic.co/guide/en/elasticsearch/reference/current/security-minimal-setup.html",
        "https://www.elastic.co/guide/en/elasticsearch/reference/current/cat-indices.html",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "An Elasticsearch or OpenSearch node answered /_cat/indices with no login, so its data is reachable. How to confirm it and turn security on.",
      evidenceClass: "proof",
      evidenceNote:
        "The scanner requested the index list and the node returned it, which is the exposure itself.",
      tier: "exploitable",
      paths: ["/_cat/indices?format=json"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r) || !PATTERNS.elasticHead.test(r.body.slice(0, 1024)))
          return null;
        const indices = occurrences(r.body, '"index"');
        return {
          evidence: `${at(r)} answered 200 with the index list, ${plural(indices, "index", "indices")} in the part read.`,
        };
      },
    },
    {
      id: "solr-admin-api-open",
      title: "Solr admin API answers without a login",
      category: "configuration",
      severity: "medium",
      description:
        "The scanner requested Solr's core admin status and the server listed its cores, with their directories.",
      riskImpact:
        "The core list names every collection, its instance and data directories on the server's disk, and the config and schema files in use. An admin API that is open to anonymous callers also accepts the config and replication calls that past Solr advisories turned into file reads and code execution.",
      explanation:
        "The scanner recognised the responseHeader and initFailures structure of Solr's CoreAdmin status answer and counted cores by their instanceDir entries. It sent only the read-only STATUS action, and no other admin call.",
      fixSteps: [
        "Enable Solr's authentication and authorization plugin (security.json with BasicAuth or a JWT or Kerberos plugin) and give anonymous users no role.",
        "Bind Solr to an internal address, and never publish port 8983.",
        "Upgrade to a release that has the fixes for the config and replication handler advisories.",
      ],
      codeExamples: [
        {
          label: "security.json: basic auth and rule-based authorization",
          language: "json",
          code: `{
  "authentication": { "class": "solr.BasicAuthPlugin", "blockUnknown": true },
  "authorization": { "class": "solr.RuleBasedAuthorizationPlugin", "permissions": [{ "name": "all", "role": "admin" }] }
}`,
        },
      ],
      references: [
        "https://solr.apache.org/guide/solr/latest/deployment-guide/securing-solr.html",
        "https://solr.apache.org/guide/solr/latest/deployment-guide/authentication-and-authorization-plugins.html",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "Solr's core admin API answered without a login and listed the cores and their directories. How to confirm it and turn on authentication.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested the core admin status and the answer had Solr's own response header and core list.",
      paths: ["/solr/admin/cores?action=STATUS&wt=json"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r) || !PATTERNS.solrHead.test(r.body.slice(0, 512)))
          return null;
        const cores = occurrences(r.body, '"instanceDir"');
        return {
          evidence: `${at(r)} answered 200 with Solr's core list, ${plural(cores, "core", "cores")} in the part read.`,
        };
      },
    },
    {
      id: "rabbitmq-management-api-open",
      title: "RabbitMQ management API answers without a login",
      category: "configuration",
      severity: "high",
      description:
        "The scanner requested /api/overview and the RabbitMQ management API returned its cluster overview with no credentials.",
      riskImpact:
        "The management API is the broker's control plane. When it answers anonymously the same API lists queues, connections and users with their password hashes, exports the full definitions, and can publish and consume messages, which means the application's queues can be read, drained and fed attacker data.",
      explanation:
        "The scanner recognised the overview by its management_version, rabbitmq_version and cluster_name fields, which the broker returns together. A correctly configured broker answers 401 here without credentials, and the default guest account is limited to localhost, so a 200 means a proxy, a plugin or a changed default let an anonymous caller through.",
      fixSteps: [
        "Delete the guest user, or leave its loopback-only restriction on, and create named users with the least tags they need.",
        "Do not publish the management port (15672) on a public address. Put it behind a VPN or an authenticating proxy.",
        "Review /api/users and /api/definitions access in the proxy logs, and rotate the broker credentials the applications use.",
      ],
      codeExamples: [
        {
          label: "rabbitmq.conf: guest stays on loopback",
          language: "ini",
          code: "loopback_users.guest = true\nmanagement.tcp.ip = 127.0.0.1",
        },
      ],
      references: [
        "https://www.rabbitmq.com/docs/management",
        "https://www.rabbitmq.com/docs/access-control",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "The RabbitMQ management API answered /api/overview without a login, so queues and users are reachable. How to confirm it and lock the broker.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /api/overview and the answer had the version and cluster fields only the RabbitMQ management API sends.",
      tier: "exploitable",
      paths: ["/api/overview"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        const o = parseObject(r);
        if (
          !o ||
          typeof o.management_version !== "string" ||
          typeof o.rabbitmq_version !== "string" ||
          typeof o.cluster_name !== "string"
        )
          return null;
        return {
          evidence: `${at(r)} answered 200 with the RabbitMQ overview for cluster "${o.cluster_name.slice(0, 80)}", RabbitMQ ${o.rabbitmq_version.slice(0, 20)}.`,
        };
      },
    },
    {
      id: "nginx-stub-status-exposed",
      title: "nginx stub_status page is public",
      category: "information-disclosure",
      severity: "low",
      description:
        "The scanner requested a stub_status path and nginx answered with its live connection and request counters.",
      riskImpact:
        "The counters show how busy the server is: active connections, requests handled, and how many connections are reading, writing or waiting. An attacker can use them to time a request flood against the server's own limits and to see whether an attack is having an effect.",
      explanation:
        "The scanner matched all four lines of the module's fixed text format, in order. It is rated low because the page holds numbers and no data, and it is worth removing because it is a free measuring tool for an attacker and is never needed from the internet.",
      fixSteps: [
        "Allow only your monitoring host or loopback in the stub_status location and deny everyone else.",
        "Or move the status location to a separate server block listening on an internal address.",
        "Point the exporter or agent at that internal address.",
      ],
      codeExamples: [
        { label: "nginx.conf", language: "nginx", code: NGINX_DENY },
      ],
      references: [
        "https://nginx.org/en/docs/http/ngx_http_stub_status_module.html",
        "https://cwe.mitre.org/data/definitions/200.html",
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "A public nginx stub_status page shows live connection and request counts. How to confirm it and limit the location to your monitoring host.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested the path and the answer was the four lines nginx's stub_status module writes.",
      tier: "informational",
      paths: ["/nginx_status", "/basic_status"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r)) return null;
        const lines = r.body.slice(0, 512).split(/\r?\n/);
        const active = PATTERNS.nginxActive.exec(lines[0] ?? "");
        const totals = PATTERNS.nginxTotals.exec(lines[2] ?? "");
        if (
          !active ||
          !PATTERNS.nginxHeader.test(lines[1] ?? "") ||
          !totals ||
          !PATTERNS.nginxLast.test(lines[3] ?? "")
        )
          return null;
        return {
          evidence: `${at(r)} answered 200 with nginx's counters: ${active[1]} active connections, ${totals[3]} requests handled.`,
        };
      },
    },
    {
      id: "haproxy-stats-page-exposed",
      title: "HAProxy statistics page is public",
      category: "configuration",
      severity: "medium",
      description:
        "The scanner requested a HAProxy statistics path and got the HTML report with every frontend, backend and server.",
      riskImpact:
        "The report names each backend server and its address or name, health state, session counts and error rates. That is a map of the infrastructure behind the proxy, and when the stats listener was configured with admin rights the same page can set servers into maintenance and drain them.",
      explanation:
        "The scanner matched HAProxy's report title together with the product name and its session-rate column. A stats listener that has a credential answers 401 first, so a 200 means none was set. It is rated medium because the report is information, and the admin option, which changes service state, is not something the scanner tested.",
      fixSteps: [
        "Add a stats auth line to the listener, and bind it to an internal address.",
        "Remove stats admin unless an operator needs it, and restrict it by source address.",
        "Do not serve the stats listener on the same public port as the site.",
      ],
      codeExamples: [
        {
          label: "haproxy.cfg: authenticated, internal listener",
          language: "text",
          code: `listen stats
  bind 127.0.0.1:8404
  stats enable
  stats uri /haproxy?stats
  stats auth ops:replace-with-a-long-secret`,
        },
      ],
      references: [
        "https://www.haproxy.org/download/2.8/doc/configuration.txt",
        "https://cwe.mitre.org/data/definitions/200.html",
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "A public HAProxy stats page lists every backend server and its health. How to confirm it and put the listener behind a password.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested the path and the answer was HAProxy's own report page, with its title and session columns.",
      paths: ["/haproxy?stats", "/haproxy_stats"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (r.status !== 200) return null;
        const body = r.body.slice(0, 32768);
        if (
          !PATTERNS.haproxyTitle.test(body) ||
          !/HAProxy/i.test(body) ||
          !body.includes("Session rate")
        )
          return null;
        return {
          evidence: `${at(r)} answered 200 with the HAProxy statistics report.`,
        };
      },
    },
    {
      id: "vite-dev-server-exposed",
      dedupeGroup: "vite-dev-server",
      title: "Vite dev server running on a live site",
      category: "configuration",
      severity: "medium",
      description:
        "The scanner requested /@vite/client and the site served Vite's hot-reload client script, which only the development server sends.",
      riskImpact:
        "The dev server serves each source module separately, unbundled and unminified, with source maps, so the application's source tree can be read by following its imports. Its file-serving routes have had path-restriction bypasses that exposed files outside the project, so a dev server on a public host is also a file-read risk.",
      explanation:
        "A production build has no /@vite/client: it is a development-only route. The scanner recognised the script by its createHotContext function and its [vite] log prefix, and requested nothing else. Pages that merely reference the script are covered by the page checks; this one proves the server answers.",
      fixSteps: [
        "Serve the output of vite build with a static server or your platform's static hosting, not vite or vite preview.",
        "If the dev server must be reachable for a demo, set server.allow and server.fs.strict and put it behind authentication.",
        "Keep the dev server bound to localhost (the default) and share it with a tunnel that has access control.",
      ],
      codeExamples: [
        {
          label: "Build, then serve static files",
          language: "bash",
          code: "npm run build\nnpx serve dist",
        },
      ],
      references: [
        "https://vite.dev/guide/build.html",
        "https://vite.dev/config/server-options.html#server-fs-strict",
        "https://cwe.mitre.org/data/definitions/489.html",
      ],
      cwe: "CWE-489",
      owasp: "A05:2021",
      seoDescription:
        "The Vite development server's /@vite/client answered, so the site serves unbundled source. How to confirm it and ship a production build.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /@vite/client and the answer was the script Vite's development server sends.",
      paths: ["/@vite/client"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (r.status !== 200 || !/javascript/i.test(mediaType(r))) return null;
        const body = r.body.slice(0, 32768);
        if (!PATTERNS.viteClient.test(body) || !PATTERNS.viteTag.test(body))
          return null;
        return {
          evidence: `${at(r)} answered 200 with Vite's hot-reload client script.`,
        };
      },
    },
    {
      id: "webpack-dev-server-sockjs-exposed",
      title: "webpack dev server socket endpoint on a live site",
      category: "configuration",
      severity: "low",
      description:
        "The scanner requested /sockjs-node/info and got the SockJS handshake document at the path webpack-dev-server uses by default.",
      riskImpact:
        "A webpack dev server answers here, and it serves the application's modules unbundled with source maps. Older versions also accepted socket connections from any origin, which let a web page on another site read the compiled source.",
      explanation:
        "The scanner matched the SockJS info document: websocket, origins, cookie_needed and entropy fields. Another SockJS server could use the same prefix, which is why this is classed as an inference and rated low. The fix is the same either way: a live site should not be running a dev server.",
      fixSteps: [
        "Serve the output of the production build, not webpack serve or the framework's start-dev script.",
        "If a dev server must be public for review, restrict it with allowedHosts and put it behind authentication.",
        "Upgrade webpack-dev-server to a current release, which no longer uses SockJS by default.",
      ],
      codeExamples: [
        {
          label: "webpack.config.js: restrict the dev server",
          language: "javascript",
          code: `devServer: {
  host: "127.0.0.1",
  allowedHosts: "auto",
}`,
        },
      ],
      references: [
        "https://webpack.js.org/configuration/dev-server/",
        "https://github.com/sockjs/sockjs-protocol",
        "https://cwe.mitre.org/data/definitions/489.html",
      ],
      cwe: "CWE-489",
      owasp: "A05:2021",
      seoDescription:
        "webpack-dev-server's SockJS endpoint answered at /sockjs-node/info, which means a dev server is running on a live site. How to fix it.",
      evidenceClass: "inferred",
      evidenceNote:
        "A SockJS handshake at webpack-dev-server's default prefix; another SockJS server can use the same path.",
      paths: ["/sockjs-node/info"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        const info = parseObject(r);
        if (
          !info ||
          typeof info.websocket !== "boolean" ||
          typeof info.cookie_needed !== "boolean" ||
          typeof info.entropy !== "number" ||
          !Array.isArray(info.origins)
        )
          return null;
        return {
          evidence: `${at(r)} answered 200 with a SockJS info document (websocket ${info.websocket}, origins ${JSON.stringify(info.origins).slice(0, 60)}).`,
        };
      },
    },
    {
      id: "storybook-index-public",
      title: "Storybook is published on this host",
      category: "information-disclosure",
      severity: "info",
      description:
        "The scanner requested /index.json and got a Storybook story index, so a component workshop is served from this site.",
      riskImpact:
        "Storybook lists every component and the file it lives in, with the props and mock data in each story. That is usually harmless for a public design system, but it also shows unreleased screens and internal component names, and some teams leave real API tokens in story mocks.",
      explanation:
        "The scanner matched Storybook's index format: a version number and an entries or stories map whose items name an importPath. Whether this is intended is a decision for the owner, which is why it is information and not a warning.",
      fixSteps: [
        "If the Storybook is meant to be public, search its stories for tokens, real emails and internal URLs.",
        "If it is not, publish it on an internal host or behind your SSO, not on the production domain.",
        "Keep unreleased features in a private build of Storybook.",
      ],
      codeExamples: [
        {
          label: "Build Storybook to a separate, protected host",
          language: "bash",
          code: "npx storybook build -o storybook-static\n# deploy storybook-static behind SSO, not to the app's domain",
        },
      ],
      references: [
        "https://storybook.js.org/docs/sharing/publish-storybook",
        "https://cwe.mitre.org/data/definitions/200.html",
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "A Storybook story index answered at /index.json, so your component workshop is public. When that is fine and how to keep it private if not.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /index.json and the answer was Storybook's own index of stories.",
      tier: "informational",
      paths: ["/index.json"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r)) return null;
        const head = r.body.slice(0, 256);
        if (!PATTERNS.storybookHead.test(head)) return null;
        const stories = occurrences(r.body, '"importPath"');
        if (stories === 0) return null;
        return {
          evidence: `${at(r)} answered 200 with a Storybook index, ${plural(stories, "entry", "entries")} in the part read.`,
        };
      },
    },
    {
      id: "docker-engine-api-exposed",
      title: "Docker Engine API reachable without authentication",
      category: "configuration",
      severity: "critical",
      description:
        "The scanner requested /version and got the Docker Engine's version document, so the daemon's HTTP API is reachable from the internet.",
      riskImpact:
        "The Engine API has no authentication of its own. Whoever can reach it can create a container that mounts the host's filesystem and runs as root, which is full control of the host and every container on it. Open Docker APIs are scanned for and used to install cryptominers within hours.",
      explanation:
        "The scanner matched the API's version document by its ApiVersion, GoVersion, Os and KernelVersion fields together. It read nothing else and created nothing. A read of /version is enough to show the daemon is listening on a plain HTTP socket, because only the API serves that document.",
      fixSteps: [
        "Stop publishing the Docker socket over TCP. Remove the -H tcp://0.0.0.0:2375 option from the daemon configuration.",
        "If remote access is needed, use TLS with client certificates (--tlsverify) or an SSH tunnel, and firewall port 2376.",
        "Assume the host is compromised if it was reachable: list containers and images you did not start, and rebuild the host.",
      ],
      codeExamples: [
        {
          label: "daemon.json: local socket only",
          language: "json",
          code: `{
  "hosts": ["unix:///var/run/docker.sock"]
}`,
        },
      ],
      references: [
        "https://docs.docker.com/engine/security/protect-access/",
        "https://docs.docker.com/reference/api/engine/",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "Docker's Engine API answered /version over HTTP, which is root on the host for anyone who can reach it. How to confirm and close it.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /version and the answer was the Docker Engine's own version document.",
      paths: ["/version"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        const v = parseObject(r);
        if (
          !v ||
          typeof v.ApiVersion !== "string" ||
          !PATTERNS.dockerApi.test(v.ApiVersion) ||
          typeof v.GoVersion !== "string" ||
          !PATTERNS.goVersion.test(v.GoVersion) ||
          typeof v.Os !== "string" ||
          typeof v.KernelVersion !== "string"
        )
          return null;
        const version =
          typeof v.Version === "string" ? v.Version.slice(0, 30) : "";
        return {
          evidence: `${at(r)} answered 200 with the Docker Engine version document, API ${v.ApiVersion}${version ? `, engine ${version}` : ""}, ${v.Os.slice(0, 20)}.`,
        };
      },
    },
    {
      id: "node-inspector-exposed",
      title: "Node.js or Chrome debugger endpoint reachable",
      category: "configuration",
      severity: "critical",
      description:
        "The scanner requested /json/version and got the DevTools protocol's version document, so a debugger is listening on this address.",
      riskImpact:
        "A V8 inspector or a Chrome remote-debugging port lets a client attach with no password and run JavaScript in the process: on a Node.js server that is code execution as the service user, and in a browser it is control of every page and its cookies.",
      explanation:
        "The scanner matched the document's Browser and Protocol-Version fields, which the inspector protocol sends together, and the Browser value says which kind it is. It did not open the websocket and did not attach. Anything that answers here is a debugger: a running site never needs this route.",
      fixSteps: [
        "Start Node.js without --inspect=0.0.0.0 on a public host. The default 127.0.0.1 binding is the safe one; reach it through an SSH tunnel.",
        "Run headless Chrome without --remote-debugging-address=0.0.0.0, and keep the port off the public network.",
        "Block the debug port in the firewall and any reverse-proxy rule that forwards /json/ to it, then restart the process.",
      ],
      codeExamples: [
        {
          label: "Bind the inspector to loopback",
          language: "bash",
          code: "node --inspect=127.0.0.1:9229 server.js",
        },
      ],
      references: [
        "https://nodejs.org/en/learn/getting-started/debugging",
        "https://chromedevtools.github.io/devtools-protocol/",
        "https://cwe.mitre.org/data/definitions/489.html",
      ],
      cwe: "CWE-489",
      owasp: "A05:2021",
      seoDescription:
        "A Node.js inspector or Chrome debugging port answered /json/version, which gives code execution to anyone who connects. How to close it.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /json/version and the answer was the DevTools protocol's own version document.",
      paths: ["/json/version"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        const v = parseObject(r);
        if (
          !v ||
          typeof v.Browser !== "string" ||
          typeof v["Protocol-Version"] !== "string" ||
          !/^\d+\.\d+$/.test(v["Protocol-Version"])
        )
          return null;
        const browser = v.Browser.slice(0, 60);
        if (
          !/^(?:node\.js|v8|(?:Headless)?Chrome|Chromium|Edg|Electron)/i.test(
            browser,
          )
        )
          return null;
        return {
          evidence: `${at(r)} answered 200 with the DevTools version document: ${browser}, protocol ${v["Protocol-Version"]}.`,
        };
      },
    },
    {
      id: "airflow-api-unauthenticated",
      title: "Airflow REST API answers without a login",
      category: "configuration",
      severity: "high",
      description:
        "The scanner requested /api/v1/dags and Apache Airflow returned its DAG list without a credential.",
      riskImpact:
        "With the REST API open, a caller can read DAG definitions and run history, and through the same API read connections and variables, where database and cloud credentials are stored, and trigger or modify DAG runs. A DAG runs code on the workers.",
      explanation:
        "Airflow 2 answers 401 here unless an auth backend lets the request through. The scanner recognised the response by its dags list and total_entries count, requested a single entry, and did not call any other endpoint.",
      fixSteps: [
        "Set auth_backends in the [api] section to a session or basic backend, and leave the deny-all default in place for anything else.",
        "Do not put the webserver on a public address without an authenticating proxy.",
        "Rotate every connection and variable the instance holds if it was reachable.",
      ],
      codeExamples: [
        {
          label: "airflow.cfg",
          language: "ini",
          code: "[api]\nauth_backends = airflow.api.auth.backend.session",
        },
      ],
      references: [
        "https://airflow.apache.org/docs/apache-airflow/stable/security/api.html",
        "https://airflow.apache.org/docs/apache-airflow/stable/security/index.html",
        "https://cwe.mitre.org/data/definitions/306.html",
      ],
      cwe: "CWE-306",
      owasp: "A07:2021",
      seoDescription:
        "Airflow's /api/v1/dags answered without a login, so DAGs, connections and runs may be open. How to confirm it and require authentication.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /api/v1/dags and the answer was Airflow's own DAG collection with its total count.",
      tier: "exploitable",
      paths: ["/api/v1/dags?limit=1"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (!isData(r) || !PATTERNS.airflowHead.test(r.body.slice(0, 64)))
          return null;
        const o = parseObject(r);
        if (!o || !Array.isArray(o.dags) || typeof o.total_entries !== "number")
          return null;
        const first = o.dags[0];
        if (
          o.dags.length > 0 &&
          !(isRecord(first) && typeof first.dag_id === "string")
        )
          return null;
        return {
          evidence: `${at(r)} answered 200 with Airflow's DAG list, ${plural(o.total_entries, "DAG", "DAGs")} in total.`,
        };
      },
    },
    {
      id: "apache-server-info-exposed",
      title: "Apache mod_info page is public",
      category: "information-disclosure",
      severity: "medium",
      description:
        "The scanner requested /server-info and Apache served its mod_info page, the full server configuration.",
      riskImpact:
        "The page lists the exact Apache version, every loaded module, and the active directives of each virtual host, including document roots, proxy targets, rewrite rules and access restrictions. It is a ready map of what is deployed and where its weak points are, from the proxy targets down to the paths the rules protect.",
      explanation:
        "The scanner matched the page's own heading together with its Server Version or Module Name rows. mod_info is meant for a trusted admin: it answers 403 unless a Location block allows the caller, so a 200 means the allow rule is open. /server-status is a different page and is covered by another check.",
      fixSteps: [
        "Remove the server-info handler, or restrict its Location to your own address with Require ip.",
        "Disable mod_info in production if you do not use it: a2dismod info.",
        "Reload Apache and confirm /server-info now answers 403 or 404.",
      ],
      codeExamples: [
        {
          label: "Apache 2.4: restrict the handler",
          language: "apache",
          code: `<Location "/server-info">
  SetHandler server-info
  Require ip 127.0.0.1
</Location>`,
        },
      ],
      references: [
        "https://httpd.apache.org/docs/2.4/mod/mod_info.html",
        "https://cwe.mitre.org/data/definitions/200.html",
      ],
      cwe: "CWE-200",
      owasp: "A05:2021",
      seoDescription:
        "Apache's mod_info page answered at /server-info and lists modules and every virtual host directive. How to confirm it and restrict the handler.",
      evidenceClass: "observed",
      evidenceNote:
        "The scanner requested /server-info and the page carried Apache's own heading and configuration rows.",
      paths: ["/server-info"],
      method: "GET",
      scanTier: "deep",
      verify(r) {
        if (r.status !== 200) return null;
        const body = r.body.slice(0, 32768);
        if (!PATTERNS.apacheInfoHeading.test(body)) return null;
        const version = PATTERNS.apacheInfoVersion.exec(body)?.[1];
        if (!version && !PATTERNS.apacheInfoModule.test(body)) return null;
        return {
          evidence: `${at(r)} answered 200 with Apache's mod_info page${version ? `: ${version.replace(/\s+/g, " ").trim()}` : ""}.`,
        };
      },
    },
  ],
  referenced: [],
};
