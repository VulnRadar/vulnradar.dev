/**
 * Script and resource-loading checks built on the parsed script/link list.
 *
 * `ctx.scripts` and `ctx.stylesheets` come from the tokenizer (`page-context.ts`),
 * so a `src` attribute value cannot be confused with markup that merely
 * appears inside a JavaScript string, and the resolved origin comparison
 * catches third-party CDNs correctly even for protocol-relative URLs.
 */

import { pluralize } from "@/lib/ui/plural";
import type { PageCheck } from "../../check-types";
import { excerpt, lineAt } from "../../check-types";
import type { ParsedCsp, ScriptRef } from "../../page-context";
import {
  classifySubresource,
  integrityGapEvidence,
  needsIntegrity,
} from "../_subresource";

/** URL shorteners and paste sites are an unusual place to load a <script> from. */
const SUSPICIOUS_SCRIPT_HOSTS =
  /^(?:bit\.ly|tinyurl\.com|is\.gd|t\.co|goo\.gl|ow\.ly|pastebin\.com|paste\.ee|hastebin\.com|ngrok\.io|ngrok-free\.app|glitch\.me|repl\.co)$/i;

/**
 * Whether a CSP's script-src (or its default-src fallback) fails to
 * meaningfully restrict which origins may serve scripts: absent entirely,
 * report-only (so nothing is actually blocked), or a bare scheme/wildcard
 * source that admits any host.
 */
function scriptSrcIsUnconstrained(csp: ParsedCsp | null): boolean {
  if (!csp) return true;
  if (csp.reportOnly) return true;
  const list = csp.effective("script-src");
  if (!list || list.length === 0) return true;
  const lower = list.map((s) => s.toLowerCase());
  if (lower.includes("*")) return true;
  if (lower.includes("https:") || lower.includes("http:")) return true;
  return false;
}

/**
 * Whether a resource with this URL and integrity value is a gap worth
 * reporting: someone else's file, with no hash, that a hash could apply to.
 */
function lacksWarrantedIntegrity(
  url: string | null,
  integrity: string | null,
  pageUrl: string,
): boolean {
  return (
    !!url && !integrity && needsIntegrity(classifySubresource(url, pageUrl))
  );
}

function scriptsLackingIntegrity(
  scripts: ScriptRef[],
  pageUrl: string,
): ScriptRef[] {
  return scripts.filter((s) =>
    lacksWarrantedIntegrity(s.resolved ?? s.src, s.integrity, pageUrl),
  );
}

/**
 * The evidence for files with no hash. Library files at an exact version go
 * first: a hash costs nothing there, and the evidence names at most three URLs.
 * The grade by rules reads the sentence about them (lib/scanner/rule-grade.ts).
 */
function integrityGap(
  kind: "script" | "stylesheet",
  urls: string[],
  pageUrl: string,
): { pinned: number; evidence: string } {
  const isPinned = (url: string) =>
    classifySubresource(url, pageUrl) === "library-cdn-pinned";
  const pinned = distinct(urls.filter(isPinned));
  const rest = distinct(urls.filter((url) => !isPinned(url)));
  return {
    pinned: pinned.length,
    evidence: `${integrityGapEvidence(`third-party ${kind}`, [...pinned, ...rest])}${
      pinned.length > 0
        ? `. ${pluralize(pinned.length, `pinned library ${kind}`)} (listed first): a versioned file does not change, so a hash costs nothing.`
        : ""
    }`,
  };
}

/** Each URL once, so a tag repeated in the page does not pad the evidence. */
function distinct(urls: string[]): string[] {
  return [...new Set(urls)];
}

export const scriptChecks: PageCheck[] = [
  {
    id: "page-script-missing-sri",
    title: "Third-party script loaded without Subresource Integrity",
    category: "supply-chain",
    severity: "low",
    method: "dom-structure",
    description:
      "One or more <script> tags load JavaScript from a third-party origin without an integrity attribute. A script at an exact version on a public library CDN is reported at medium, because a hash would hold. Any other third-party script is reported at low.",
    riskImpact:
      "If the third-party host is compromised, or the request is intercepted and modified, the browser executes whatever script is returned with no verification. SRI turns that into a blocked request instead. A library pinned at an exact version is supposed never to change, so the hash costs nothing and the finding is medium. For a vendor script that changes on purpose (analytics, ads, payment SDKs) a hash would break the integration, so the finding is low and is not itself a sign of poor practice.",
    explanation:
      "The integrity attribute contains a cryptographic hash of the expected script content. The browser refuses to execute the script if the hash does not match, so a supply-chain compromise or MITM tampering does not silently execute.",
    fixSteps: [
      "Generate an SRI hash for each third-party script (most CDNs publish one alongside the script tag).",
      'Add integrity="sha384-..." and crossorigin="anonymous" to the tag.',
    ],
    codeExamples: [
      {
        label: "Script tag with SRI",
        language: "html",
        code: '<script src="https://cdn.example.com/lib.js" integrity="sha384-oqVuAf..." crossorigin="anonymous"></script>',
      },
    ],
    references: [
      "https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity",
    ],
    needs: ["scripts"],
    run(ctx) {
      const offending = scriptsLackingIntegrity(ctx.scripts, ctx.url);
      if (offending.length === 0) return null;
      const urlOf = (s: ScriptRef) => s.resolved ?? s.src ?? "";
      const gap = integrityGap("script", offending.map(urlOf), ctx.url);
      return {
        severity: gap.pinned > 0 ? "medium" : "low",
        evidence: gap.evidence,
        excerpts: offending.map((s) => excerpt("script src", urlOf(s))),
      };
    },
  },

  {
    id: "page-stylesheet-missing-sri",
    title: "Third-party stylesheet without Subresource Integrity",
    category: "supply-chain",
    severity: "low",
    method: "dom-structure",
    description:
      'One or more <link rel="stylesheet"> tags load CSS from a third-party origin without an integrity attribute.',
    riskImpact:
      "CSS can exfiltrate data via attribute selectors and background-image requests, and a compromised stylesheet host can serve altered CSS with no verification.",
    explanation:
      "The integrity attribute lets the browser verify the fetched stylesheet against an expected hash before applying it, the same mechanism used for scripts.",
    fixSteps: [
      "Add an integrity attribute with the stylesheet's SRI hash.",
      'Add crossorigin="anonymous" alongside it.',
    ],
    codeExamples: [],
    run(ctx) {
      const offending = ctx.stylesheets.filter((s) =>
        lacksWarrantedIntegrity(s.resolved ?? s.href, s.integrity, ctx.url),
      );
      if (offending.length === 0) return null;
      return {
        evidence: integrityGap(
          "stylesheet",
          offending.map((s) => s.resolved ?? s.href),
          ctx.url,
        ).evidence,
        excerpts: offending.map((s) =>
          excerpt("link href", s.resolved ?? s.href),
        ),
      };
    },
  },

  {
    id: "page-source-map-reference",
    title: "Source map reference in shipped JavaScript",
    category: "information-disclosure",
    severity: "low",
    method: "script-analysis",
    confidence: 80,
    description:
      "An inline script contains a sourceMappingURL comment pointing at a .map file.",
    riskImpact:
      "If the referenced .map file is deployed and publicly reachable, it reconstructs original, unminified source including comments and variable names, which meaningfully speeds up an attacker mapping the application's logic.",
    explanation:
      'This check only sees the reference in the script text; it does not fetch the .map file to confirm it exists (that would require the network layer this check does not own). Treat this as "verify whether the referenced map is publicly reachable," not as confirmation that it is.',
    fixSteps: [
      "Exclude .map files from the production deployment, or restrict access to authenticated internal users.",
      "Configure the build to omit sourceMappingURL comments from production bundles if maps are not needed publicly.",
    ],
    codeExamples: [],
    needs: ["scripts"],
    run(ctx) {
      const re = /sourceMappingURL\s*=\s*(\S+\.map)/i;
      const hits: { code: string; map: string }[] = [];
      for (const s of ctx.scripts) {
        if (s.src) continue;
        const m = s.code.match(re);
        if (m) hits.push({ code: s.code, map: m[1] });
      }
      if (hits.length === 0) return null;
      return {
        evidence: `${hits.length} inline script(s) reference a source map: ${hits.map((h) => h.map).join(", ")}.`,
        excerpts: hits.map((h) => excerpt("sourceMappingURL", h.map)),
      };
    },
  },

  {
    id: "page-script-from-suspicious-host",
    title: "Script loaded from a URL shortener or ephemeral hosting domain",
    category: "supply-chain",
    severity: "high",
    method: "url-pattern",
    confidence: 80,
    description:
      "A <script> tag loads JavaScript from a URL shortener, paste site, or ephemeral hosting domain rather than a conventional CDN or first-party path.",
    riskImpact:
      "These hosts are a common vector for injected or malicious script inclusion: the destination behind a shortened link can change after the page is reviewed, and paste/ephemeral hosts have no operational accountability.",
    explanation:
      "The script's resolved host matches a known URL-shortener, pastebin, or free ephemeral-hosting domain rather than an established CDN or the site's own origin.",
    fixSteps: [
      "Confirm this script inclusion is intentional.",
      "Host the script on a stable, first-party or well-known CDN origin instead.",
    ],
    codeExamples: [],
    needs: ["scripts"],
    run(ctx) {
      const offending = ctx.scripts.filter((s) => {
        if (!s.origin) return false;
        try {
          const host = new URL(s.origin).hostname;
          return SUSPICIOUS_SCRIPT_HOSTS.test(host);
        } catch {
          return false;
        }
      });
      if (offending.length === 0) return null;
      return {
        evidence: `${offending.length} script(s) loaded from an unusual host: ${offending.map((s) => s.origin).join(", ")}.`,
        excerpts: offending.map((s) =>
          excerpt("script src", s.resolved ?? s.src ?? ""),
        ),
      };
    },
  },

  {
    id: "page-third-party-script-unconstrained-by-csp",
    title:
      "Third-party script has neither Subresource Integrity nor a restrictive CSP",
    category: "supply-chain",
    severity: "medium",
    method: "dom-structure",
    confidence: 75,
    description:
      "A third-party <script> tag has no integrity attribute, and the page's Content-Security-Policy does not meaningfully restrict which script origins are allowed, so neither of the two independent defenses against a compromised or substituted script is in place.",
    riskImpact:
      "SRI and a tight script-src allowlist are independent controls; either one alone would stop a compromised CDN or an in-transit modification from silently executing altered code. With neither present, a supply-chain compromise of the third-party host runs with the full trust of the page. This combination is nonetheless the default state for most production sites that load any analytics, ads, or marketing tag (SRI is impractical for those, and few sites lock down script-src that tightly), so treat this as worth tightening rather than as a confirmed defect.",
    explanation:
      "This is a combined-risk check: it only fires when both conditions hold at once. A page missing SRI but with a strict script-src allowlist is already reported, at lower severity, by the SRI-only check (page-script-missing-sri); this one is reserved for scripts with no defense at either layer, which is worse than either gap alone.",
    fixSteps: [
      "Add an integrity attribute to the script tag (the quickest fix).",
      "Or add/tighten script-src to name only the specific third-party origins the page actually loads from, removing any bare https: scheme source or wildcard.",
    ],
    codeExamples: [],
    needs: ["scripts"],
    run(ctx) {
      if (!scriptSrcIsUnconstrained(ctx.csp)) return null;
      const offending = scriptsLackingIntegrity(ctx.scripts, ctx.url);
      if (offending.length === 0) return null;
      return {
        evidence: `${integrityGapEvidence(
          "third-party script",
          distinct(offending.map((s) => s.resolved ?? s.src ?? "")),
        )}, and no restrictive CSP script-src to fall back on.`,
        excerpts: offending.map((s) =>
          excerpt("script src", s.resolved ?? s.src ?? ""),
        ),
      };
    },
  },
  {
    id: "page-inline-source-map-data-uri",
    title: "Complete original source embedded as an inline source map",
    category: "information-disclosure",
    severity: "high",
    method: "script-analysis",
    description:
      "A script carries its source map inline as a data: URI, which embeds the full original source, comments included, in bytes the page already serves.",
    riskImpact:
      "This is strictly worse than a linked .map file, which at least has to be requested and can be blocked at the edge. Here the original TypeScript or JSX is already in the response: internal API paths, feature flags, commented-out endpoints, the names of every internal module, and anything a developer wrote in a comment because it was never going to be shipped.",
    explanation:
      "A bundler with inline source maps enabled base64s the whole map, including sourcesContent, into the emitted file. It is the default in several dev configurations and survives into production whenever the production build inherits the wrong devtool setting. Nothing has to be fetched: the source is in the page.",
    fixSteps: [
      "Set the bundler's production source map mode to external, or to none.",
      "If maps are wanted for error reporting, generate them separately and upload them to the error tracker rather than serving them.",
      "Confirm on the built output, not in the config: grep the deployed bundle for sourceMappingURL=data:.",
    ],
    codeExamples: [
      {
        label: "webpack: never inline in production",
        language: "javascript",
        code: "module.exports = {\n  mode: 'production',\n  // Not 'inline-source-map' or 'eval-source-map'.\n  devtool: 'hidden-source-map',\n};",
      },
    ],
    references: [
      "https://developer.mozilla.org/en-US/docs/Tools/Debugger/How_to/Use_a_source_map",
    ],
    run(ctx) {
      const re =
        /\/\/[#@]\s*sourceMappingURL\s*=\s*data:application\/json[;,]/i;
      // Parsed inline script bodies, never raw HTML: a blog post that shows
      // the directive in a <pre> block is not shipping its own source.
      const inInline = re.exec(ctx.inlineScript);
      const isScriptResponse = /javascript|ecmascript/.test(ctx.contentType);
      const hit = inInline ?? (isScriptResponse ? re.exec(ctx.body) : null);
      if (!hit) return null;
      return {
        evidence:
          "A source map is embedded as a data: URI, so the original pre-compilation source is being served with the page.",
        excerpts: [excerpt("Directive", hit[0])],
      };
    },
  },

  {
    id: "page-dev-build-bundle-in-production",
    title: "Development build of a framework loaded in production",
    category: "configuration",
    severity: "low",
    method: "script-analysis",
    description:
      "The page loads a framework's development build, which ships warnings, invariant messages and the DevTools hook that the production build strips.",
    riskImpact:
      "Development builds emit error messages that name internal component paths and prop shapes, keep the DevTools bridge wired so page state is inspectable, and skip the optimisations that make the production build several times smaller and faster. None of it is exploitable on its own; all of it is information about the application's internals that the production build deliberately removes.",
    explanation:
      "Every major framework publishes two builds and expects the development one to be replaced at build time. Loading it from a CDN with the filename hardcoded is what defeats that, because there is no build step to make the substitution. The filename says which build it is.",
    fixSteps: [
      "Swap the CDN URL for the .production.min.js build of the same version.",
      "If the bundle is built locally, set NODE_ENV=production so the bundler substitutes it.",
      "Check the deployed page rather than the config: this is a mistake that only shows up in the shipped HTML.",
    ],
    codeExamples: [
      {
        label: "The production build",
        language: "html",
        code: '<script src="https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js"></script>',
      },
    ],
    references: ["https://react.dev/learn/build-a-react-app-from-scratch"],
    run(ctx) {
      const DEV =
        /\/(?:react|react-dom|react-dom-server|scheduler|vue|vuex|redux|mobx|preact)(?:[.@-][^/]*)?\.development(?:\.min)?\.js(?:$|[?#])/i;
      const hits = ctx.scripts.filter((s) => s.src && DEV.test(s.src));
      if (hits.length === 0) return null;
      return {
        evidence: `The page loads ${hits.length === 1 ? "a development build" : `${hits.length} development builds`}: ${hits.map((h) => h.src).join(", ")}.`,
        excerpts: hits
          .slice(0, 3)
          .map((h) =>
            excerpt("Script", h.src ?? "", lineAt(ctx.body, h.offset)),
          ),
      };
    },
  },
];
