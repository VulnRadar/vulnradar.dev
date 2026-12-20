import { excerpt } from "../check-types";
import type { PageContext } from "../page-context";
import type { CheckPack, PackPageCheck } from "./types";

/**
 * Check pack: Content-Security-Policy depth.
 *
 * The CSP family already has 41 checks (checks-data/headers.json,
 * checks/page-checks/csp.ts). Those read ctx.csp, which is one policy, with
 * the header winning over the meta tag, and which keeps only the first of a
 * repeated directive. This pack reads what that view cannot show: every
 * policy the response carried (comma-joined header values, a header and a meta
 * tag together, a report-only policy beside an enforced one), the directives a
 * browser drops, and the page's own markup set against the policy.
 *
 * Nothing already covered is repeated. csp-missing, 'unsafe-inline' and
 * 'unsafe-eval', a bare scheme or * in script-src, data: in script-src,
 * 'unsafe-hashes', a short or placeholder nonce, frame-ancestors or sandbox in
 * a meta tag, report-uri without report-to, and a plain missing object-src,
 * form-action or base-uri are other checks' findings. The checks below that
 * sit beside one of those say in their explanation what they add to it.
 *
 * Every check fires on something present in what the scanner received, and
 * judges a script-src weakness only when every enforced policy that restricts
 * scripts has it, since a browser applies all of them and the strictest wins.
 */

type PolicySource = "header" | "meta" | "report-only";

interface Policy {
  raw: string;
  source: PolicySource;
  /** Every directive in order, repeats kept. */
  list: { name: string; values: string[] }[];
  /** The first of each name, which is the one a browser applies. */
  first: Map<string, string[]>;
}

function parsePolicy(raw: string, source: PolicySource): Policy {
  const list: Policy["list"] = [];
  const first = new Map<string, string[]>();
  for (const part of raw.split(";")) {
    const bits = part.trim().split(/\s+/);
    const name = (bits[0] ?? "").toLowerCase();
    if (!name) continue;
    const values = bits.slice(1);
    list.push({ name, values });
    if (!first.has(name)) first.set(name, values);
  }
  return { raw, source, list, first };
}

/**
 * Every policy the response carries. A header value with several policies is
 * joined with commas by Headers.get, and each one is enforced on its own.
 */
function policiesOf(ctx: PageContext): {
  enforced: Policy[];
  reportOnly: Policy[];
} {
  const enforced: Policy[] = [];
  const reportOnly: Policy[] = [];
  const add = (into: Policy[], value: string | null, source: PolicySource) => {
    for (const piece of (value ?? "").split(",")) {
      if (piece.trim()) into.push(parsePolicy(piece, source));
    }
  };
  add(enforced, ctx.headers.get("content-security-policy"), "header");
  for (const m of ctx.metas) {
    if (m.httpEquiv === "content-security-policy") {
      add(enforced, m.content, "meta");
    }
  }
  add(
    reportOnly,
    ctx.headers.get("content-security-policy-report-only"),
    "report-only",
  );
  return { enforced, reportOnly };
}

const lower = (list: readonly string[]) => list.map((s) => s.toLowerCase());
const has = (list: readonly string[], keyword: string) =>
  lower(list).includes(keyword);
const hasNonceOrHash = (list: readonly string[]) =>
  list.some((s) => /^'(?:nonce-|sha(?:256|384|512)-)/i.test(s));

/** What governs <script> elements: script-src-elem, then script-src, then default-src. */
function scriptElemList(p: Policy): string[] | null {
  return (
    p.first.get("script-src-elem") ??
    p.first.get("script-src") ??
    p.first.get("default-src") ??
    null
  );
}

/**
 * Runs `find` over the script source list of every enforced policy that
 * restricts scripts. The answer is the first policy's hits, and only when
 * every such policy has some: a browser applies them all, so a second policy
 * without the weakness closes it. A policy with 'strict-dynamic' ignores its
 * host sources, which ends the search the same way.
 */
function inEveryScriptPolicy<T>(
  ctx: PageContext,
  find: (list: string[], policy: Policy) => T[],
): { hits: T[]; list: string[]; policy: Policy } | null {
  let found: { hits: T[]; list: string[]; policy: Policy } | null = null;
  for (const policy of policiesOf(ctx).enforced) {
    const list = scriptElemList(policy);
    if (!list) continue;
    if (has(list, "'strict-dynamic'")) return null;
    const hits = find(list, policy);
    if (hits.length === 0) return null;
    found ??= { hits, list, policy };
  }
  return found;
}

interface HostSource {
  wildcard: boolean;
  host: string;
  /** Empty when the source names a whole host. */
  path: string;
}

/** The pattern each check reads, exported so the tests can hold every one to linear time. */
export const CSP_DEPTH_PATTERNS = {
  hostSource:
    /^(?:[a-z][a-z0-9+.-]{0,20}:\/\/)?(\*\.)?([a-z0-9][a-z0-9.-]{0,252}|\[[0-9a-f:.]{2,45}\])(?::(?:\d{1,5}|\*))?(\/\S{0,300})?$/i,
  s3Region: /^s3[.-][a-z0-9-]{1,30}\.amazonaws\.com$/,
  bareKeyword:
    /^(?:self|none|unsafe-inline|unsafe-eval|unsafe-hashes|strict-dynamic|wasm-unsafe-eval|report-sample|unsafe-allow-redirects|inline-speculation-rules)$/i,
  bareNonceHash:
    /^(?:nonce-[A-Za-z0-9+/_-]{8,200}={0,2}|sha(?:256|384|512)-[A-Za-z0-9+/_-]{20,200}={0,2})$/i,
  absoluteUrl: /^(?:[a-z][a-z0-9+.-]{0,20}:|\/\/)/i,
  jsonpParam: /^(?:callback|jsonp|jsoncallback|jsonpcallback|jsonp_callback)$/i,
  scriptType: /^(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/i,
  ipv4: /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/,
  internalName:
    /(?:^|\.)(?:localhost|local|internal|lan|intranet|corp|home\.arpa)$/,
} as const;

const P = CSP_DEPTH_PATTERNS;

function hostSource(token: string): HostSource | null {
  if (token.startsWith("'")) return null;
  const m = P.hostSource.exec(token);
  if (!m) return null;
  const path = m[3] ?? "";
  return {
    wildcard: m[1] !== undefined,
    host: m[2]!.toLowerCase(),
    path: path === "/" ? "" : path,
  };
}

const REF_CSP_SPEC = "https://www.w3.org/TR/CSP3/";
const REF_MDN_CSP = "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP";
const REF_STRICT_CSP = "https://csp.withgoogle.com/docs/strict-csp.html";
const REF_EVALUATOR = "https://github.com/google/csp-evaluator";
const REF_PSL = "https://publicsuffix.org/list/";
const REF_OWASP_CSP =
  "https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html";

/**
 * Domains where anyone can register a subdomain or a bucket and serve a file
 * from it. A script-src that allows every subdomain of one lets an attacker
 * publish the script on their own subdomain. Each is a private-section entry
 * of the Public Suffix List, which is the list's own definition of a domain
 * whose subdomains belong to different people.
 */
export const OPEN_REGISTRATION_DOMAINS: Readonly<
  Record<string, { name: string; ref: string }>
> = {
  "github.io": {
    name: "GitHub Pages",
    ref: "https://docs.github.com/en/pages",
  },
  "vercel.app": { name: "Vercel", ref: "https://vercel.com/docs" },
  "netlify.app": { name: "Netlify", ref: "https://docs.netlify.com/" },
  "herokuapp.com": {
    name: "Heroku",
    ref: "https://devcenter.heroku.com/",
  },
  "pages.dev": {
    name: "Cloudflare Pages",
    ref: "https://developers.cloudflare.com/pages/",
  },
  "workers.dev": {
    name: "Cloudflare Workers",
    ref: "https://developers.cloudflare.com/workers/",
  },
  "r2.dev": {
    name: "Cloudflare R2 public buckets",
    ref: "https://developers.cloudflare.com/r2/",
  },
  "web.app": {
    name: "Firebase Hosting",
    ref: "https://firebase.google.com/docs/hosting",
  },
  "firebaseapp.com": {
    name: "Firebase Hosting",
    ref: "https://firebase.google.com/docs/hosting",
  },
  "appspot.com": {
    name: "Google App Engine",
    ref: "https://cloud.google.com/appengine/docs",
  },
  "azurewebsites.net": {
    name: "Azure App Service",
    ref: "https://learn.microsoft.com/en-us/azure/app-service/",
  },
  "blob.core.windows.net": {
    name: "Azure Blob Storage",
    ref: "https://learn.microsoft.com/en-us/azure/storage/blobs/",
  },
  "cloudfront.net": {
    name: "Amazon CloudFront",
    ref: "https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/",
  },
  "amazonaws.com": {
    name: "Amazon S3 and other AWS endpoints",
    ref: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/",
  },
  "s3.amazonaws.com": {
    name: "Amazon S3",
    ref: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/",
  },
  "onrender.com": { name: "Render", ref: "https://render.com/docs" },
  "fly.dev": { name: "Fly.io", ref: "https://fly.io/docs/" },
};

const S3_REF = "https://docs.aws.amazon.com/AmazonS3/latest/userguide/";

/**
 * Hosts that serve attacker-steerable script, beyond the ones
 * page-csp-script-src-bypass-host already names: a JSONP endpoint that turns a
 * callback parameter into code, or an AngularJS build whose template syntax
 * runs expressions. `old` marks a host that check already reports when it is
 * written out in full: this pack reports it only through a wildcard that
 * covers it, which that check cannot see.
 */
export const BYPASS_HOSTS: Readonly<
  Record<
    string,
    { kind: "JSONP" | "AngularJS" | "arbitrary files"; ref: string; old?: true }
  >
> = {
  "accounts.google.com": { kind: "JSONP", ref: REF_EVALUATOR },
  "www.youtube.com": { kind: "JSONP", ref: REF_EVALUATOR },
  "code.angularjs.org": {
    kind: "AngularJS",
    ref: "https://code.angularjs.org/",
  },
  "www.gstatic.com": { kind: "AngularJS", ref: REF_EVALUATOR },
  "yastatic.net": { kind: "AngularJS", ref: REF_EVALUATOR },
  "ajax.googleapis.com": {
    kind: "AngularJS",
    ref: "https://developers.google.com/speed/libraries",
    old: true,
  },
  "cdnjs.cloudflare.com": {
    kind: "AngularJS",
    ref: "https://cdnjs.com/",
    old: true,
  },
  "www.google.com": { kind: "JSONP", ref: REF_EVALUATOR, old: true },
  "translate.google.com": { kind: "JSONP", ref: REF_EVALUATOR, old: true },
  "www.googletagmanager.com": {
    kind: "arbitrary files",
    ref: "https://developers.google.com/tag-platform/tag-manager",
    old: true,
  },
  "storage.googleapis.com": {
    kind: "arbitrary files",
    ref: "https://cloud.google.com/storage/docs",
    old: true,
  },
  "cdn.jsdelivr.net": {
    kind: "arbitrary files",
    ref: "https://www.jsdelivr.com/",
    old: true,
  },
  "unpkg.com": {
    kind: "arbitrary files",
    ref: "https://unpkg.com/",
    old: true,
  },
  "esm.sh": { kind: "arbitrary files", ref: "https://esm.sh/", old: true },
  "s3.amazonaws.com": { kind: "arbitrary files", ref: S3_REF, old: true },
  "vercel.live": {
    kind: "arbitrary files",
    ref: "https://vercel.com/docs",
    old: true,
  },
};

/** Where a directive's wildcard source reaches into a known bypass host. */
function coveredBypassHosts(source: HostSource): string[] {
  if (!source.wildcard) return [];
  return Object.keys(BYPASS_HOSTS).filter((h) => h.endsWith(`.${source.host}`));
}

const DIRECTIVES_WITH_SOURCE_LIST = new Set([
  "default-src",
  "script-src",
  "script-src-elem",
  "script-src-attr",
  "style-src",
  "style-src-elem",
  "style-src-attr",
  "img-src",
  "connect-src",
  "font-src",
  "object-src",
  "media-src",
  "frame-src",
  "child-src",
  "worker-src",
  "manifest-src",
  "prefetch-src",
  "fenced-frame-src",
  "base-uri",
  "form-action",
  "frame-ancestors",
  "navigate-to",
]);

/** Every directive a current or past browser reads, so a real one is never called a typo. */
const KNOWN_DIRECTIVES: readonly string[] = [
  ...DIRECTIVES_WITH_SOURCE_LIST,
  "sandbox",
  "report-to",
  "report-uri",
  "require-trusted-types-for",
  "trusted-types",
  "upgrade-insecure-requests",
  "block-all-mixed-content",
  "plugin-types",
  "referrer",
  "reflected-xss",
  "require-sri-for",
  "allow-http",
  "webrtc",
  "treat-as-public-address",
  "disown-opener",
];

function oneEditAway(a: string, b: string): boolean {
  if (a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const diff: number[] = [];
    for (let i = 0; i < a.length && diff.length < 3; i++) {
      if (a[i] !== b[i]) diff.push(i);
    }
    if (diff.length === 1) return true;
    return (
      diff.length === 2 &&
      diff[1] === diff[0]! + 1 &&
      a[diff[0]!] === b[diff[1]!] &&
      a[diff[1]!] === b[diff[0]!]
    );
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  return short.slice(i) === long.slice(i + 1);
}

const lettersOnly = (s: string) => s.replace(/[^a-z]/g, "");
const KNOWN_BY_LETTERS = new Map(
  KNOWN_DIRECTIVES.map((d) => [lettersOnly(d), d] as const),
);

/** What a directive name was most likely meant to be, or null when it is not a near miss. */
function intendedDirective(name: string): string | null {
  if (KNOWN_DIRECTIVES.includes(name)) return null;
  const sameLetters = KNOWN_BY_LETTERS.get(lettersOnly(name));
  if (sameLetters) return sameLetters;
  if (name.length < 5) return null;
  return KNOWN_DIRECTIVES.find((d) => oneEditAway(name, d)) ?? null;
}

const normalizedValues = (values: readonly string[]) =>
  lower(values).sort().join(" ");

const example = (label: string, language: string, code: string) => ({
  label,
  language,
  code,
});

const BASE: Pick<
  PackPageCheck,
  "category" | "method" | "owasp" | "cwe" | "evidenceClass"
> = {
  category: "headers",
  method: "csp-analysis",
  owasp: "A05:2021",
  cwe: "CWE-693",
  evidenceClass: "observed",
};

const openRegistrationHost: PackPageCheck = {
  ...BASE,
  id: "csp-script-src-open-registration-host",
  shortTitle: "CSP script-src allows a whole hosting platform",
  title: "CSP script-src allows every subdomain of a hosting platform",
  severity: "medium",
  confidence: 96,
  dedupeGroup: "csp-wildcard-host",
  evidenceNote:
    "The wildcard in script-src is on a domain where any customer of the platform gets a subdomain.",
  seoDescription:
    "script-src allows every subdomain of a platform like github.io or vercel.app, so anyone with an account there can serve a script the page trusts.",
  description:
    "A script source in the policy is a wildcard over a domain that a hosting platform hands out to its customers, such as *.github.io, *.vercel.app or *.s3.amazonaws.com.",
  riskImpact:
    "Anyone can create an account on the platform, publish a script on a subdomain and have the policy accept it. A script injection on this page then loads the attacker's file from a host the policy trusts, which is the case the policy exists to stop. The attacker needs no foothold in the site's own infrastructure.",
  explanation:
    "page-csp-wildcard-host-source reports any wildcard host in script-src. This check reports the narrower and worse case it cannot tell apart: the wildcard sits on a domain listed in the Public Suffix List's private section, where each subdomain belongs to a different customer. A wildcard on your own domain is a decision about your own subdomains; a wildcard on github.io is a decision to trust every GitHub user. Both checks share a dedupe group, so one wildcard is shown once, under this check when the domain is open to registration. A source that names one subdomain, such as https://acme.github.io, is not reported, and neither is a policy with 'strict-dynamic', which makes browsers ignore host sources.",
  fixSteps: [
    "Replace the wildcard with the exact hosts the page loads scripts from, or self-host those scripts.",
    "Prefer a nonce or hash with 'strict-dynamic', which makes the host list irrelevant.",
    "If a platform host must stay, name your own subdomain and, where the platform allows it, a path under it.",
  ],
  codeExamples: [
    example(
      "Name the subdomain, not the platform",
      "http",
      "Content-Security-Policy: script-src 'self' https://acme.github.io",
    ),
  ],
  references: [
    REF_PSL,
    REF_STRICT_CSP,
    ...new Set(Object.values(OPEN_REGISTRATION_DOMAINS).map((d) => d.ref)),
  ],
  run(ctx) {
    const found = inEveryScriptPolicy(ctx, (list) => {
      const out: string[] = [];
      for (const token of list) {
        const src = hostSource(token);
        if (!src) continue;
        const open = OPEN_REGISTRATION_DOMAINS[src.host];
        if (src.wildcard && (open || P.s3Region.test(src.host))) {
          out.push(`${token} (${open?.name ?? "Amazon S3"})`);
        } else if (
          !src.wildcard &&
          src.path === "" &&
          P.s3Region.test(src.host)
        ) {
          // The regional path-style endpoint serves any bucket by its name in the path.
          out.push(`${token} (Amazon S3, any bucket)`);
        }
      }
      return out;
    });
    if (!found) return null;
    return {
      evidence: `script-src allows ${found.hits.join(", ")}, where anyone can publish a file of their own.`,
      excerpts: [excerpt("CSP script-src", found.list.join(" "))],
    };
  },
};

const jsonpOrAngularHost: PackPageCheck = {
  ...BASE,
  id: "csp-script-src-jsonp-or-angularjs-host",
  shortTitle: "CSP script-src allows a JSONP or AngularJS host",
  title: "CSP script-src allows a host known to serve JSONP or AngularJS",
  severity: "medium",
  evidenceClass: "inferred",
  confidence: 68,
  dedupeGroup: "csp-script-src-bypass-host",
  evidenceNote:
    "The policy names a host whose behaviour is documented by public research; the scan did not request that host.",
  seoDescription:
    "script-src allows a host with a JSONP endpoint or an AngularJS build, so an injected script tag can run attacker code from a host the policy trusts.",
  description:
    "script-src allows a host that serves a JSONP endpoint or a hosted AngularJS build, either directly or through a wildcard that covers it.",
  riskImpact:
    "A JSONP endpoint echoes a caller-chosen callback as code, and an AngularJS build evaluates expressions in markup the attacker controls. With either on the allowlist, an attacker who can inject a script tag or a template expression runs code from a URL the policy accepts, so the policy no longer stops the injection it was written for.",
  explanation:
    "page-csp-script-src-bypass-host reports a short list of hosts when they are written out in full. This check reports the hosts beyond that list (accounts.google.com, www.youtube.com, code.angularjs.org, www.gstatic.com, yastatic.net) and the case that check cannot see: a wildcard such as *.googleapis.com, which contains ajax.googleapis.com and storage.googleapis.com without naming either. The findings of both checks share a dedupe group. What is known about each host comes from public research on CSP allowlists, not from a request the scan made, so the evidence class is inferred. A policy with 'strict-dynamic' is skipped, because browsers then ignore its host sources.",
  fixSteps: [
    "Adopt a nonce or hash with 'strict-dynamic', which makes the host allowlist inert.",
    "If the allowlist has to stay, drop the wildcard and name the exact host and the path of the file the page needs.",
    "Self-host the library instead of allowing the host that serves it.",
  ],
  codeExamples: [
    example(
      "A policy the host list cannot weaken",
      "http",
      "Content-Security-Policy: script-src 'nonce-r4nd0m' 'strict-dynamic' https: 'unsafe-inline'; object-src 'none'; base-uri 'none'",
    ),
  ],
  references: [
    ...new Set([
      REF_EVALUATOR,
      REF_STRICT_CSP,
      REF_OWASP_CSP,
      ...Object.values(BYPASS_HOSTS).map((h) => h.ref),
    ]),
  ],
  run(ctx) {
    const found = inEveryScriptPolicy(ctx, (list) => {
      const out: string[] = [];
      for (const token of list) {
        const src = hostSource(token);
        if (!src) continue;
        if (src.wildcard) {
          const covered = coveredBypassHosts(src);
          if (covered.length > 0) {
            out.push(
              `${token} (covers ${covered
                .slice(0, 3)
                .map((h) => `${h}, ${BYPASS_HOSTS[h]!.kind}`)
                .join("; ")})`,
            );
          }
          continue;
        }
        const known = BYPASS_HOSTS[src.host];
        // A path pins the source to one directory, which is the advice.
        if (known && !known.old && src.path === "") {
          out.push(`${token} (${known.kind})`);
        }
      }
      return out;
    });
    if (!found) return null;
    return {
      evidence: `script-src allows ${found.hits.join(", ")}.`,
      excerpts: [excerpt("CSP script-src", found.list.join(" "))],
    };
  },
};

const selfWithSameOriginJsonp: PackPageCheck = {
  ...BASE,
  id: "csp-self-script-src-with-same-origin-jsonp",
  shortTitle: "CSP 'self' with a same-origin JSONP script",
  title: "CSP trusts 'self' and the page loads a same-origin JSONP script",
  severity: "medium",
  evidenceClass: "inferred",
  confidence: 62,
  evidenceNote:
    "The page itself loads a script from its own origin with a callback parameter; whether the endpoint reflects any callback was not tested.",
  seoDescription:
    "script-src trusts the site's own origin and the page loads a script from it with a callback parameter, which is the shape of a JSONP endpoint.",
  description:
    "script-src allows the page's own origin, and a script the page loads from that origin carries a callback or jsonp query parameter.",
  riskImpact:
    "A same-origin JSONP endpoint writes the caller's callback name into its answer. With 'self' allowed, an injected script tag pointing at that endpoint with a callback of the attacker's choosing is code the policy accepts, so the policy is bypassed from inside the site's own origin.",
  explanation:
    "The check needs two things in the response: a script-src that trusts the origin ('self', or the origin written out), and a script element on the page whose address is on that origin and has a callback, jsonp, jsoncallback or jsonpcallback parameter. It does not call the endpoint, so it cannot tell a callback that is restricted to a fixed name from one that is reflected whole; that is why it is rated inferred. Third-party scripts with a callback parameter, the Google Maps loader for one, are not reported, and neither is a policy with 'strict-dynamic' and a nonce or hash.",
  fixSteps: [
    "Stop serving JSONP from the site's origin: use fetch with CORS, or move the endpoint to a separate origin that is not allowed in script-src.",
    "If it has to stay, accept only a fixed callback name or a strict identifier pattern, and answer with a nosniff content type.",
    "Move to a nonce with 'strict-dynamic' so 'self' stops being a trust root.",
  ],
  codeExamples: [
    example(
      "Constrain a callback to one fixed name",
      "javascript",
      "if (req.query.callback !== 'renderWidgets') return res.status(400).end();",
    ),
  ],
  references: [
    REF_EVALUATOR,
    REF_STRICT_CSP,
    "https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html",
  ],
  run(ctx) {
    const trustsOrigin = (list: string[]) => {
      const trusts = list.some((token) => {
        if (token.toLowerCase() === "'self'") return true;
        const src = hostSource(token);
        return (
          src !== null &&
          !src.wildcard &&
          src.path === "" &&
          token.toLowerCase().replace(/\/$/, "") === ctx.origin.toLowerCase()
        );
      });
      return trusts && !(has(list, "'strict-dynamic'") && hasNonceOrHash(list))
        ? [true]
        : [];
    };
    const found = inEveryScriptPolicy(ctx, trustsOrigin);
    if (!found) return null;
    for (const script of ctx.scripts) {
      if (!script.resolved || script.origin !== ctx.origin) continue;
      let url: URL;
      try {
        url = new URL(script.resolved);
      } catch {
        continue;
      }
      for (const [key, value] of url.searchParams) {
        if (P.jsonpParam.test(key) && /^[\w$.]{0,80}$/.test(value)) {
          return {
            evidence: `script-src trusts the page's own origin and the page loads ${url.pathname}${url.search.slice(0, 80)}, which passes ${key} to the server.`,
            excerpts: [
              excerpt("CSP script-src", found.list.join(" ")),
              excerpt("script src", script.src ?? script.resolved),
            ],
          };
        }
      }
    }
    return null;
  },
};

const nonceWithoutBaseUri: PackPageCheck = {
  ...BASE,
  id: "csp-nonce-policy-without-base-uri",
  shortTitle: "Nonce CSP with no base-uri and a relative nonced script",
  title:
    "Nonce-based CSP has no base-uri and a nonced script loads by relative address",
  severity: "medium",
  confidence: 90,
  dedupeGroup: "csp-base-uri",
  evidenceNote:
    "The policy, the nonce attribute and the relative script address are all in the page the scanner received.",
  seoDescription:
    "A nonce-based CSP without base-uri lets an injected base tag redirect a nonced script with a relative address to the attacker's host.",
  description:
    "script-src relies on a nonce, no enforced policy sets base-uri, and a script element with that nonce is loaded from a relative address.",
  riskImpact:
    "An attacker who can inject markup but not script injects <base href='https://attacker.example/'>. The browser then resolves the relative src of the nonced script against the attacker's host and runs the attacker's file with a valid nonce. The nonce policy, which was meant to make markup injection harmless, is turned into script execution.",
  explanation:
    "csp-base-uri-missing reports a missing base-uri on any policy and is rated low, because without a nonce the missing directive changes little. This check reports the case where it changes everything: the response shows a script with a nonce attribute and a relative src, so the page contains the exact thing a <base> tag hijacks. It is not reported when base-uri is set, when the page has its own <base href> (the first base element wins), or when the script has an integrity attribute, because the attacker's file would then have to match the hash. The two checks share a dedupe group.",
  fixSteps: [
    "Add base-uri 'none' to the policy, or base-uri 'self' if the page uses a <base> tag of its own.",
    "Load nonced scripts by absolute URL where a base-uri cannot be set.",
    "Add an integrity attribute to the scripts that load by address.",
  ],
  codeExamples: [
    example(
      "Close the base tag",
      "http",
      "Content-Security-Policy: script-src 'nonce-r4nd0m' 'strict-dynamic'; object-src 'none'; base-uri 'none'",
    ),
  ],
  references: [
    REF_STRICT_CSP,
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/base-uri",
    REF_OWASP_CSP,
  ],
  run(ctx) {
    const { enforced } = policiesOf(ctx);
    const nonced = enforced.find((p) => {
      const list = scriptElemList(p);
      return list !== null && list.some((s) => /^'nonce-/i.test(s));
    });
    if (!nonced) return null;
    if (enforced.some((p) => p.first.has("base-uri"))) return null;
    if (ctx.elements.some((e) => e.tag === "base" && "href" in e.attrs)) {
      return null;
    }
    const script = ctx.scripts.find(
      (s) =>
        s.src !== null &&
        s.nonce !== null &&
        s.nonce !== "" &&
        s.integrity === null &&
        !P.absoluteUrl.test(s.src.trim()),
    );
    if (!script) return null;
    return {
      evidence: `The policy relies on a nonce and has no base-uri, and the script ${script.src} carries a nonce but loads by a relative address.`,
      excerpts: [excerpt("CSP", nonced.raw), excerpt("script tag", script.raw)],
    };
  },
};

const formActionOnPasswordForm: PackPageCheck = {
  ...BASE,
  id: "csp-form-action-missing-on-password-form",
  title: "CSP has no form-action and the page has a password form",
  severity: "medium",
  confidence: 90,
  dedupeGroup: "csp-form-action",
  evidenceNote:
    "A password field inside a form and a policy with no form-action are both in the response.",
  seoDescription:
    "The page has a form with a password field and its CSP sets no form-action, so injected markup can send the typed password to another site.",
  description:
    "The page contains a form with a password field, the response carries a policy that restricts content, and no enforced policy has a form-action directive.",
  riskImpact:
    "form-action does not fall back to default-src, so the policy says nothing about where a form may submit. An attacker who can inject markup adds a button with a formaction attribute, or a form that wraps the login fields, and the password the visitor types is sent to the attacker's server.",
  explanation:
    "csp-form-action-missing reports the missing directive on every policy and is rated low. This check reports it where the response shows what is at stake: a form with a password field, which is the form worth hijacking. A policy with no content-restricting directive at all, for example one that only sets frame-ancestors, is not reported, because it was not written to contain injected markup. The two checks share a dedupe group.",
  fixSteps: [
    "Add form-action 'self' to the policy, or list the exact origins the page's forms post to.",
    "Check the sign-in flow after the change: a login that redirects through another origin has to be allowed there.",
    "Keep an HTML-injection fix on the list as well, because form-action limits what injected markup can do.",
  ],
  codeExamples: [
    example(
      "Constrain where forms submit",
      "http",
      "Content-Security-Policy: default-src 'self'; form-action 'self'",
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/form-action",
    REF_OWASP_CSP,
  ],
  run(ctx) {
    const { enforced } = policiesOf(ctx);
    if (enforced.length === 0) return null;
    if (enforced.some((p) => p.first.has("form-action"))) return null;
    if (
      !enforced.some((p) =>
        p.list.some(({ name }) => /-src(?:-elem|-attr)?$/.test(name)),
      )
    ) {
      return null;
    }
    const form = ctx.forms.find((f) => f.passwordFields.length > 0);
    if (!form) return null;
    return {
      evidence: `The page has a form with a password field (action ${form.action || "the same page"}) and the policy sets no form-action, so injected markup can send it elsewhere.`,
      excerpts: [excerpt("CSP", enforced[0]!.raw), excerpt("form", form.raw)],
    };
  },
};

const strictDynamicWithoutNonce: PackPageCheck = {
  ...BASE,
  id: "csp-strict-dynamic-without-nonce-or-hash",
  title: "CSP uses 'strict-dynamic' with no nonce or hash",
  severity: "low",
  confidence: 92,
  evidenceNote:
    "'strict-dynamic' is in a script source list that has no nonce or hash source.",
  seoDescription:
    "'strict-dynamic' only works with a nonce or hash. Without one, host sources are ignored and 'unsafe-inline' is left holding all the trust.",
  description:
    "A script source list has 'strict-dynamic' and neither a nonce source nor a hash source.",
  riskImpact:
    "'strict-dynamic' passes trust from a script that has a nonce or hash to the scripts it loads, and tells the browser to ignore host and 'self' sources. With nothing to pass trust from, either every external script is blocked and the page is broken, or 'unsafe-inline' is present and every inline script runs, which is no script protection at all while the policy reads as a strict one.",
  explanation:
    "page-csp-unsafe-inline-effective skips any policy that contains 'strict-dynamic', on the assumption that a nonce or hash comes with it. This check covers the policies where that assumption is false. It is rated medium when the same list has 'unsafe-inline', because that is a policy that allows injected inline script, and low otherwise, because a list that blocks everything fails loudly. A report-only policy is not read.",
  fixSteps: [
    "Add a per-response nonce to the script source list and to every script tag the page owns.",
    "Or remove 'strict-dynamic' and list the exact hosts, if a nonce is not possible.",
    "Remove 'unsafe-inline' once the nonce is in place, or keep it only as the documented fallback for old browsers.",
  ],
  codeExamples: [
    example(
      "strict-dynamic with its nonce",
      "http",
      "Content-Security-Policy: script-src 'nonce-r4nd0m' 'strict-dynamic'; object-src 'none'; base-uri 'none'",
    ),
  ],
  references: [
    REF_STRICT_CSP,
    "https://www.w3.org/TR/CSP3/#strict-dynamic-usage",
    REF_MDN_CSP,
  ],
  run(ctx) {
    for (const policy of policiesOf(ctx).enforced) {
      // default-src only governs scripts when no script directive overrides it.
      const names = ["script-src", "script-src-elem"];
      if (!names.some((n) => policy.first.has(n))) names.push("default-src");
      for (const name of names) {
        const list = policy.first.get(name);
        if (!list || !has(list, "'strict-dynamic'") || hasNonceOrHash(list)) {
          continue;
        }
        const inline = has(list, "'unsafe-inline'");
        return {
          severity: inline ? "medium" : "low",
          evidence: inline
            ? `${name} has 'strict-dynamic' and 'unsafe-inline' with no nonce or hash, so every inline script is allowed.`
            : `${name} has 'strict-dynamic' with no nonce or hash, so its host sources are ignored and nothing can pass trust on.`,
          excerpts: [excerpt(`CSP ${name}`, list.join(" "))],
        };
      }
    }
    return null;
  },
};

const repeatedDirective: PackPageCheck = {
  ...BASE,
  id: "csp-directive-repeated-second-ignored",
  shortTitle: "CSP repeats a directive and the second is ignored",
  title:
    "CSP repeats a directive with a different value and the second is ignored",
  severity: "low",
  confidence: 95,
  evidenceNote:
    "The same directive name appears twice in one policy with different source lists.",
  seoDescription:
    "A policy that names one directive twice is read by its first value only, so the stricter or the newer rule can be the one that does nothing.",
  description:
    "One policy names the same directive twice and the two source lists differ.",
  riskImpact:
    "A browser applies the first occurrence and drops the rest. When a proxy, a framework and a hand-written header each add their own rule, the one that was meant to tighten or to allow something new can be the one that does nothing: a hardening step is lost, or a script that should load stays blocked.",
  explanation:
    "The CSP specification says a repeated directive in a policy is ignored after the first. The check compares the lists, so a harmless exact repeat is not reported. Two policies in one header, written as a comma-joined list, and a header with a meta tag are separate policies that are enforced together, and are not read as repeats. This is a finding about the policy as written, not about the page's behaviour: the check does not know which of the two lists was meant.",
  fixSteps: [
    "Merge the two lists into one directive, with every source the page needs.",
    "Find which layer adds the second directive (the app, a proxy, a CDN rule) and make one layer own the header.",
    "Check the browser console: an ignored directive is reported there on load.",
  ],
  codeExamples: [
    example(
      "One script-src",
      "http",
      "Content-Security-Policy: script-src 'self' https://cdn.example.com; img-src 'self'",
    ),
  ],
  references: [REF_CSP_SPEC, REF_MDN_CSP],
  run(ctx) {
    for (const policy of policiesOf(ctx).enforced) {
      const seen = new Map<string, string[]>();
      const dropped: string[] = [];
      for (const { name, values } of policy.list) {
        const kept = seen.get(name);
        if (!kept) {
          seen.set(name, values);
        } else if (normalizedValues(kept) !== normalizedValues(values)) {
          dropped.push(
            `${name} (applies: ${kept.join(" ") || "no sources"}; ignored: ${values.join(" ") || "no sources"})`,
          );
        }
      }
      if (dropped.length > 0) {
        return {
          evidence: `One policy names ${dropped.length === 1 ? "a directive" : "directives"} twice and only the first counts: ${dropped.slice(0, 3).join("; ")}.`,
          excerpts: [excerpt("CSP", policy.raw)],
        };
      }
    }
    return null;
  },
};

const keywordWithoutQuotes: PackPageCheck = {
  ...BASE,
  id: "csp-keyword-written-without-quotes",
  shortTitle: "CSP keyword written without quotes",
  title: "CSP keyword is written without quotes and read as a host name",
  severity: "low",
  confidence: 95,
  evidenceNote:
    "A source list holds self, none or another keyword with no single quotes around it.",
  seoDescription:
    "In a CSP, self and none need single quotes. Without them a browser reads a host name, and the policy does not say what its author meant.",
  description:
    "A source list contains self, none, unsafe-inline, strict-dynamic or a nonce or hash source without its single quotes.",
  riskImpact:
    "Keywords are only keywords inside single quotes. Bare, they are host names: script-src self allows a host called self, and blocks the site's own scripts, while a nonce written without quotes allows nothing at all. The policy does not enforce what its author wrote, and the mistake tends to be fixed by loosening the policy until the page works.",
  explanation:
    "The check reads source-list directives only (default-src, script-src, img-src, frame-ancestors and the rest), so a policy name in trusted-types or a group in report-to is never mistaken for one. It also reports require-trusted-types-for with script unquoted. Browsers print a console warning for these, which is easy to miss in a header nobody opens.",
  fixSteps: [
    "Put single quotes around every keyword: 'self', 'none', 'unsafe-inline', 'strict-dynamic'.",
    "Quote nonce and hash sources too: 'nonce-r4nd0m', 'sha256-...'.",
    "Load the page with the console open and clear every CSP warning.",
  ],
  codeExamples: [
    example(
      "Quoted keywords",
      "http",
      "Content-Security-Policy: default-src 'self'; frame-ancestors 'none'",
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy#fetch_directive_syntax",
    REF_CSP_SPEC,
  ],
  run(ctx) {
    for (const policy of policiesOf(ctx).enforced) {
      const bad: string[] = [];
      for (const { name, values } of policy.list) {
        if (name === "require-trusted-types-for") {
          if (values.some((v) => v.toLowerCase() === "script")) {
            bad.push(`${name} script`);
          }
          continue;
        }
        if (!DIRECTIVES_WITH_SOURCE_LIST.has(name)) continue;
        for (const v of values) {
          if (P.bareKeyword.test(v) || P.bareNonceHash.test(v)) {
            bad.push(`${name} ${v.length > 24 ? `${v.slice(0, 24)}...` : v}`);
          }
        }
      }
      if (bad.length > 0) {
        return {
          evidence: `Unquoted, so read as a host name: ${bad.slice(0, 4).join(", ")}.`,
          excerpts: [excerpt("CSP", policy.raw)],
        };
      }
    }
    return null;
  },
};

const unrecognizedDirective: PackPageCheck = {
  ...BASE,
  id: "csp-unrecognized-directive-name",
  shortTitle: "CSP has a misspelled directive name",
  title: "CSP contains a directive name that is a misspelling of a real one",
  severity: "low",
  confidence: 95,
  evidenceNote:
    "A directive name in the policy is not one a browser reads and is one edit away from one it does.",
  seoDescription:
    "A directive like script-scr or default-src: with a colon is not read by any browser, so the rule its author meant is not enforced.",
  description:
    "The policy has a directive whose name no browser recognises and that differs from a real directive by one character, a missing hyphen, a colon or a swapped pair.",
  riskImpact:
    "An unrecognised directive is dropped, so the restriction its author meant is absent: a misspelt script-src leaves scripts governed by default-src or by nothing, a misspelt frame-ancestors leaves the page framable. A header value that starts with its own name turns its first directive into part of that name.",
  explanation:
    "The check only reports names that are close to a known directive. A name with no near match, such as a vendor experiment, is not reported, so a new directive is not called a typo. It covers every directive a current or past browser reads, so a deprecated one (block-all-mixed-content, plugin-types, referrer) is not reported here.",
  fixSteps: [
    "Correct the name and reload with the console open: browsers print each unrecognised directive.",
    "Do not repeat the header name inside the value.",
    "Add a test that asserts the header's directive names against the specification's list.",
  ],
  codeExamples: [
    example(
      "A value without its own name",
      "http",
      "Content-Security-Policy: default-src 'self'; script-src 'self'",
    ),
  ],
  references: [REF_CSP_SPEC, REF_MDN_CSP],
  run(ctx) {
    for (const policy of policiesOf(ctx).enforced) {
      for (const { name } of policy.list) {
        if (lettersOnly(name) === "contentsecuritypolicy") {
          return {
            evidence: `The policy begins with its own header name (${name}), so its first directive is read as part of that name and dropped.`,
            excerpts: [excerpt("CSP", policy.raw)],
          };
        }
        const intended = intendedDirective(name);
        if (intended) {
          return {
            evidence: `${name} is not a CSP directive and is ignored; it is one edit away from ${intended}.`,
            excerpts: [excerpt("CSP", policy.raw)],
          };
        }
      }
    }
    return null;
  },
};

const IGNORED_IN_REPORT_ONLY = ["upgrade-insecure-requests", "sandbox"];

const reportOnlyDirectiveIgnored: PackPageCheck = {
  ...BASE,
  id: "csp-report-only-directive-ignored",
  shortTitle: "Report-only CSP carries a directive it ignores",
  title:
    "Report-only CSP carries a directive browsers ignore in report-only mode",
  severity: "low",
  confidence: 92,
  evidenceNote:
    "upgrade-insecure-requests or sandbox is in a report-only policy and in no enforced one.",
  seoDescription:
    "upgrade-insecure-requests and sandbox do nothing in a Content-Security-Policy-Report-Only header, so the trial run tests nothing for them.",
  description:
    "A Content-Security-Policy-Report-Only header contains upgrade-insecure-requests or sandbox, and no enforced policy has the same directive.",
  riskImpact:
    "Report-only mode is how a policy is tried before it is enforced. These two directives have no reporting form: they are skipped, so the trial shows nothing about them and the plaintext sub-resources or unsandboxed content they were meant to deal with are untouched. The team may think the rollout is under way when these two have not started.",
  explanation:
    "csp-report-only reports a report-only policy with no enforced one. This check reports a directive that is dead inside a report-only policy whatever else is enforced, and is quiet when an enforced policy carries the same directive, which is the correct way to roll them out. Browsers log a console message for each.",
  fixSteps: [
    "Put upgrade-insecure-requests in the enforced Content-Security-Policy header: it is safe to enforce first.",
    "Test sandbox on a staging page, then enforce it, since it has no report-only form.",
    "Keep the report-only header for the directives that can report.",
  ],
  codeExamples: [
    example(
      "Enforce the directive that cannot report",
      "http",
      "Content-Security-Policy: upgrade-insecure-requests\nContent-Security-Policy-Report-Only: default-src 'self'; report-to csp",
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/upgrade-insecure-requests",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy-Report-Only",
    REF_CSP_SPEC,
  ],
  run(ctx) {
    const { enforced, reportOnly } = policiesOf(ctx);
    for (const policy of reportOnly) {
      const dead = IGNORED_IN_REPORT_ONLY.filter(
        (d) => policy.first.has(d) && !enforced.some((p) => p.first.has(d)),
      );
      if (dead.length > 0) {
        return {
          evidence: `The report-only policy contains ${dead.join(" and ")}, which browsers ignore in report-only mode, and no enforced policy has ${dead.length === 1 ? "it" : "them"}.`,
          excerpts: [
            excerpt("Content-Security-Policy-Report-Only", policy.raw),
          ],
        };
      }
    }
    return null;
  },
};

const reportOnlyInMeta: PackPageCheck = {
  ...BASE,
  id: "csp-report-only-in-meta-tag",
  shortTitle: "Report-only CSP declared in a meta tag",
  title:
    "Report-only CSP is declared in a meta tag, which browsers do not read",
  severity: "low",
  method: "dom-structure",
  confidence: 92,
  evidenceNote:
    'The page has a <meta http-equiv="Content-Security-Policy-Report-Only"> element.',
  seoDescription:
    "A Content-Security-Policy-Report-Only meta tag is ignored by browsers, so the trial policy collects no reports and blocks nothing.",
  description:
    'The page has <meta http-equiv="Content-Security-Policy-Report-Only">, a form the HTML and CSP specifications do not define.',
  riskImpact:
    "The tag does nothing: no violation is reported and nothing is blocked, so the policy that was meant to be tried out is not being tried. The page has no CSP from it, and whoever reads the source sees a policy and assumes one is in place.",
  explanation:
    "A meta element supports only the enforced Content-Security-Policy; report-only mode exists as a response header alone. The check reports the tag itself, so it applies even when the response also carries a real policy, since the dead tag is still a misleading one.",
  fixSteps: [
    "Send the policy as a Content-Security-Policy-Report-Only response header, with a report-to or report-uri endpoint.",
    "Remove the meta tag.",
    "Confirm reports arrive at the endpoint before moving the policy to enforcement.",
  ],
  codeExamples: [
    example(
      "A report-only header",
      "nginx",
      "add_header Content-Security-Policy-Report-Only \"default-src 'self'; report-uri /csp-reports\" always;",
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy-Report-Only",
    "https://www.w3.org/TR/CSP3/#meta-element",
  ],
  run(ctx) {
    const meta = ctx.metas.find(
      (m) => m.httpEquiv === "content-security-policy-report-only",
    );
    if (!meta) return null;
    return {
      evidence:
        "The page declares its report-only policy in a meta tag, which browsers ignore, so it reports and enforces nothing.",
      excerpts: [excerpt("meta tag", meta.raw)],
    };
  },
};

const trustedTypesAllowDuplicates: PackPageCheck = {
  ...BASE,
  id: "csp-trusted-types-allow-duplicates",
  title: "CSP trusted-types allows duplicate policy names",
  severity: "info",
  confidence: 92,
  evidenceNote: "The trusted-types directive lists 'allow-duplicates'.",
  seoDescription:
    "'allow-duplicates' in trusted-types lets code create a second Trusted Types policy with a name that already exists, which removes a guard.",
  description:
    "The trusted-types directive includes the 'allow-duplicates' keyword.",
  riskImpact:
    "Without the keyword, a policy name can be created once, so code that runs after the application's own policies cannot register a second, permissive one under the same name. With it, any script that can run can. It does not open a hole by itself, but it removes the check that makes a Trusted Types allowlist hold against code that gets in later.",
  explanation:
    "This is a hardening note, so it is rated info. It is reported only on the keyword being present: the policies of the page were not run. Teams often add it so a library loaded twice does not throw, and the fix is to load it once.",
  fixSteps: [
    "Remove 'allow-duplicates' and load each library once.",
    "List the policy names the application creates and no others.",
    "Test in report-only mode first: a duplicate creation is reported there.",
  ],
  codeExamples: [
    example(
      "Named policies, no duplicates",
      "http",
      "Content-Security-Policy: require-trusted-types-for 'script'; trusted-types app-html default",
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/trusted-types",
    "https://web.dev/articles/trusted-types",
  ],
  run(ctx) {
    for (const policy of policiesOf(ctx).enforced) {
      const list = policy.first.get("trusted-types");
      if (list && has(list, "'allow-duplicates'")) {
        return {
          evidence: `trusted-types lists 'allow-duplicates': ${list.join(" ")}.`,
          excerpts: [excerpt("CSP trusted-types", list.join(" "))],
        };
      }
    }
    return null;
  },
};

/** A list a browser would treat as allowing inline or any-origin script. */
function weakScriptList(list: string[]): string | null {
  if (has(list, "'strict-dynamic'") && hasNonceOrHash(list)) return null;
  if (has(list, "'unsafe-inline'") && !hasNonceOrHash(list)) {
    return "'unsafe-inline'";
  }
  const scheme = lower(list).find((s) =>
    ["*", "https:", "http:", "data:"].includes(s),
  );
  return scheme ?? null;
}

const scriptSrcElemWeaker: PackPageCheck = {
  ...BASE,
  id: "csp-script-src-elem-weaker-than-script-src",
  shortTitle: "CSP script-src-elem looser than script-src",
  title:
    "CSP script-src-elem allows more than the stricter script-src beside it",
  severity: "medium",
  confidence: 92,
  evidenceNote:
    "script-src-elem has an unsafe source and script-src does not, and the browser reads script-src-elem for script elements.",
  seoDescription:
    "script-src-elem overrides script-src for script tags, so a strict script-src beside a loose script-src-elem protects no script element.",
  description:
    "The policy has a strict script-src and a script-src-elem that allows 'unsafe-inline', a bare scheme or a wildcard.",
  riskImpact:
    "For <script> elements a browser reads script-src-elem and ignores script-src. A policy that looks strict in script-src, which is where every tool and every reviewer looks, then lets an injected script tag run through the looser list.",
  explanation:
    "The other script checks read script-src, with default-src as the fallback, so a weak script-src-elem is invisible to them. The check reports when script-src-elem, in a list not made safe by 'strict-dynamic' with a nonce or hash, allows 'unsafe-inline' without a nonce or hash, a wildcard, https:, http: or data:, and the script-src that would otherwise apply is not weak itself, so a policy already reported as weak is not reported twice.",
  fixSteps: [
    "Give script-src-elem the same nonce or hash and 'strict-dynamic' as script-src, or remove it so script-src applies.",
    "Use script-src-elem only to tighten what script-src allows.",
    "Check the policy in a CSP evaluator that understands the -elem and -attr directives.",
  ],
  codeExamples: [
    example(
      "One strict list",
      "http",
      "Content-Security-Policy: script-src 'nonce-r4nd0m' 'strict-dynamic'; object-src 'none'; base-uri 'none'",
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/script-src-elem",
    REF_CSP_SPEC,
  ],
  run(ctx) {
    for (const policy of policiesOf(ctx).enforced) {
      const elem = policy.first.get("script-src-elem");
      if (!elem) continue;
      const weak = weakScriptList(elem);
      if (!weak) continue;
      const fallback =
        policy.first.get("script-src") ?? policy.first.get("default-src");
      if (fallback && weakScriptList(fallback)) continue;
      return {
        evidence: `script-src-elem allows ${weak} and governs <script> elements${fallback ? `, so the stricter script-src (${fallback.join(" ")}) does not apply to them` : ""}.`,
        excerpts: [excerpt("CSP script-src-elem", elem.join(" "))],
      };
    }
    return null;
  },
};

const scriptSrcAttrUnsafeInline: PackPageCheck = {
  ...BASE,
  id: "csp-script-src-attr-unsafe-inline",
  title: "CSP script-src-attr allows inline event handlers",
  severity: "medium",
  confidence: 92,
  evidenceNote:
    "script-src-attr has 'unsafe-inline' and no nonce or hash source.",
  seoDescription:
    "script-src-attr 'unsafe-inline' lets any injected onerror or onclick attribute run, which is the most common way a script gets in.",
  description:
    "script-src-attr contains 'unsafe-inline' with no hash, so inline event handler attributes run.",
  riskImpact:
    "A tag like <img src=x onerror=...> is the usual form of a stored or reflected injection, and an inline handler is exactly what script-src-attr governs. With 'unsafe-inline' there, the strict script-src beside it still stops <script> elements, and the handler attribute runs anyway.",
  explanation:
    "A nonce cannot allow an attribute, so a policy that keeps old inline handlers working relies on this directive. That is a documented migration step, and the check says so rather than calling it a misconfiguration: it is the place where the policy is open. It is not reported when the script-src that applies has 'unsafe-inline' without a nonce or hash, which csp-unsafe-inline-script and page-csp-unsafe-inline-effective already report, and not when a hash and 'unsafe-hashes' make a browser ignore 'unsafe-inline' in the list.",
  fixSteps: [
    "Replace inline handlers with addEventListener calls in a script that has the nonce.",
    "While they remain, allow only the known handlers by hash with 'unsafe-hashes' instead of 'unsafe-inline'.",
    "Set script-src-attr 'none' once the handlers are gone.",
  ],
  codeExamples: [
    example(
      "No inline handlers",
      "http",
      "Content-Security-Policy: script-src 'nonce-r4nd0m' 'strict-dynamic'; script-src-attr 'none'",
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/script-src-attr",
    REF_STRICT_CSP,
  ],
  run(ctx) {
    for (const policy of policiesOf(ctx).enforced) {
      const attr = policy.first.get("script-src-attr");
      if (!attr || !has(attr, "'unsafe-inline'") || hasNonceOrHash(attr)) {
        continue;
      }
      const script =
        policy.first.get("script-src") ?? policy.first.get("default-src");
      if (script && has(script, "'unsafe-inline'") && !hasNonceOrHash(script)) {
        continue;
      }
      return {
        evidence:
          "script-src-attr allows 'unsafe-inline', so inline event handler attributes such as onerror and onclick run.",
        excerpts: [excerpt("CSP script-src-attr", attr.join(" "))],
      };
    }
    return null;
  },
};

function isInternalHost(host: string): boolean {
  const ip = P.ipv4.exec(host);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (host === "[::1]") return true;
  return P.internalName.test(host);
}

const internalHostInSources: PackPageCheck = {
  ...BASE,
  id: "csp-internal-host-in-sources",
  title: "CSP names a localhost, private-network or internal host",
  category: "information-disclosure",
  severity: "info",
  confidence: 95,
  cwe: "CWE-200",
  evidenceNote:
    "A source in the policy is a loopback, private-range or internal-suffix host.",
  seoDescription:
    "The CSP lists localhost, a private IP or an internal host name, which shows internal infrastructure and usually a development leftover.",
  description:
    "A source expression in the policy is localhost, a loopback, private or link-local address, or a name ending in .local, .internal, .lan, .corp or .intranet.",
  riskImpact:
    "The policy is public, so the name is too: it tells anyone which internal hosts and ports the application talks to or did during development. A localhost entry also lets whatever listens on that port on a visitor's own machine serve content to the page.",
  explanation:
    "It is a disclosure and a hygiene finding, rated info. It reads every directive's sources, and names the first few. A development server left in connect-src is the usual cause. It is separate from csp-allows-http-sources, which is about plaintext script sources.",
  fixSteps: [
    "Remove the development and internal hosts from the production policy.",
    "Build the policy per environment, so staging hosts never reach the production header.",
    "If a service has to be named, use its public hostname.",
  ],
  codeExamples: [
    example(
      "Per-environment policy",
      "javascript",
      "const connect = isProd ? \"'self' https://api.example.com\" : \"'self' http://localhost:3000\";",
    ),
  ],
  references: [
    "https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html",
    "https://cwe.mitre.org/data/definitions/200.html",
  ],
  run(ctx) {
    for (const policy of policiesOf(ctx).enforced) {
      const named: string[] = [];
      for (const { name, values } of policy.list) {
        if (!DIRECTIVES_WITH_SOURCE_LIST.has(name)) continue;
        for (const v of values) {
          const src = hostSource(v);
          if (src && isInternalHost(src.host) && !named.includes(src.host)) {
            named.push(src.host);
          }
        }
      }
      if (named.length > 0) {
        return {
          evidence: `The policy names ${named.slice(0, 4).join(", ")}, which ${named.length === 1 ? "is" : "are"} not ${named.length === 1 ? "a public host" : "public hosts"}.`,
          excerpts: [excerpt("CSP", policy.raw)],
        };
      }
    }
    return null;
  },
};

const reportUriOverHttp: PackPageCheck = {
  ...BASE,
  id: "csp-report-uri-over-http",
  title: "CSP sends violation reports to a plain http:// address",
  severity: "low",
  confidence: 95,
  cwe: "CWE-319",
  owasp: "A02:2021",
  evidenceNote: "report-uri names an address that starts with http://.",
  seoDescription:
    "A report-uri over http:// either sends violation reports, with page URLs and script samples, in plaintext or has them blocked from an https page.",
  description:
    "The policy's report-uri is an absolute http:// address and the page is served over HTTPS.",
  riskImpact:
    "A violation report carries the page's address, the blocked resource, the referrer and, with report-sample, the start of the offending script. Sent over http it can be read or changed on the way. A browser may also refuse the request from an https page, in which case the reports are silently lost and the team believes nothing is being violated.",
  explanation:
    "Either result is a fault in the monitoring the policy was set up to give, which is why the check does not depend on which one a given browser does. It reads report-uri in enforced and report-only policies, and only absolute http:// values; a relative path resolves to the page's own scheme and is not reported. report-to names a group whose endpoint is in a separate header, so it is not read here.",
  fixSteps: [
    "Use an https:// address for report-uri, or a relative path on the site.",
    "Prefer report-to with a Reporting-Endpoints header, and keep report-uri as the fallback.",
    "Check the collector's certificate, so the report is not sent to an address that fails TLS.",
  ],
  codeExamples: [
    example(
      "An https endpoint",
      "http",
      "Content-Security-Policy: default-src 'self'; report-uri https://reports.example.com/csp",
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/report-uri",
    REF_CSP_SPEC,
  ],
  run(ctx) {
    if (!ctx.isHttps) return null;
    const { enforced, reportOnly } = policiesOf(ctx);
    for (const policy of [...enforced, ...reportOnly]) {
      const target = policy.first
        .get("report-uri")
        ?.find((v) => /^http:\/\//i.test(v));
      // Browsers treat loopback as a secure context, so that request is not blocked or exposed.
      const host = target ? hostSource(target)?.host : undefined;
      if (
        target &&
        !(host === "localhost" || host === "[::1]" || host?.startsWith("127."))
      ) {
        return {
          evidence: `report-uri sends violation reports to ${target.slice(0, 120)} over plain HTTP from an HTTPS page.`,
          excerpts: [excerpt("CSP report-uri", target)],
        };
      }
    }
    return null;
  },
};

const metaPolicyAfterScript: PackPageCheck = {
  ...BASE,
  id: "csp-meta-policy-after-script",
  title: "Meta-tag CSP comes after a script it cannot cover",
  severity: "low",
  method: "dom-structure",
  confidence: 90,
  evidenceNote:
    "A script element sits earlier in the document than the meta tag that carries the policy.",
  seoDescription:
    "A CSP in a meta tag only applies to what follows it, so a script placed before the tag, or injected there, runs with no policy.",
  description:
    "The page declares its Content-Security-Policy in a meta tag, and an executable script element comes before that tag in the document.",
  riskImpact:
    "A policy delivered by a meta tag applies to the content after it. The earlier script runs with no policy, and so does anything an attacker injects at that point: a reflected value in the title or in a tag before the meta is placed ahead of the policy it was meant to be stopped by.",
  explanation:
    "The CSP specification tells authors to put the meta element first for this reason. The check reports it when the response shows a script (inline or external, of a type that runs) at an earlier position than the meta tag, which is a fact of the document order. Scripts that do not run, such as JSON-LD, an import map or speculation rules, are not counted. A policy sent as a response header has no such gap.",
  fixSteps: [
    "Send the policy as a Content-Security-Policy response header, which covers the whole document.",
    "If a meta tag is the only option, make it the first element in <head>, before any script, link or style.",
    "Never put reflected or user-controlled text before the meta tag.",
  ],
  codeExamples: [
    example(
      "Meta first",
      "html",
      '<head>\n  <meta http-equiv="Content-Security-Policy" content="script-src \'self\'">\n  <script src="/app.js"></script>\n</head>',
    ),
  ],
  references: [
    "https://www.w3.org/TR/CSP3/#meta-element",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP#using_the_html_meta_element",
  ],
  run(ctx) {
    const meta = ctx.elements.find(
      (e) =>
        e.tag === "meta" &&
        e.attrs["http-equiv"]?.toLowerCase() === "content-security-policy" &&
        (e.attrs.content ?? "").trim() !== "",
    );
    if (!meta) return null;
    const early = ctx.scripts.find(
      (s) =>
        s.offset < meta.start &&
        (s.type === null || s.type === "" || P.scriptType.test(s.type)) &&
        (s.src !== null || s.code.trim() !== ""),
    );
    if (!early) return null;
    return {
      evidence: `The script ${early.src ?? "(inline)"} comes before the meta tag that sets the policy, so the policy does not apply to it.`,
      excerpts: [
        excerpt("script tag", early.raw),
        excerpt("meta tag", meta.raw),
      ],
    };
  },
};

export const pack: CheckPack = {
  pageChecks: [
    openRegistrationHost,
    jsonpOrAngularHost,
    selfWithSameOriginJsonp,
    nonceWithoutBaseUri,
    formActionOnPasswordForm,
    strictDynamicWithoutNonce,
    repeatedDirective,
    keywordWithoutQuotes,
    unrecognizedDirective,
    reportOnlyDirectiveIgnored,
    reportOnlyInMeta,
    trustedTypesAllowDuplicates,
    scriptSrcElemWeaker,
    scriptSrcAttrUnsafeInline,
    internalHostInSources,
    reportUriOverHttp,
    metaPolicyAfterScript,
  ],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
