import { excerpt } from "../check-types";
import type { CheckHit } from "../check-types";
import type { PageContext } from "../page-context";
import { classifySubresource, needsIntegrity } from "../checks/_subresource";
import type { CheckPack, PackPageCheck } from "./types";

/**
 * Check pack: third-party scripts and supply chain.
 *
 * Every check here fires on a URL or attribute that is in the page the scan
 * already fetched, never on the absence of one. The pack adds to the older
 * supply-chain checks and does not repeat them: unversioned jsDelivr and
 * unpkg scripts, jsDelivr /gh/ branches, scripts from raw.githubusercontent.com,
 * RawGit, unpinned or cleartext import maps and SRI hashes with an
 * unrecognised algorithm are all reported by
 * lib/scanner/checks/supply-chain.ts. What each list holds:
 * lib/scanner/packs/types.ts.
 */

/** Hosts the polyfill.io takeover served from (Sansec, June 2024). */
const POLYFILL_HOSTS = ["polyfill.io"] as const;

/**
 * Domains Sansec named as the campaign's own infrastructure: redirect targets
 * and loaders with no use apart from the attack.
 */
const CAMPAIGN_HOSTS = [
  "newcrbpc.com",
  "unionadjs.com",
  "xhsbpza.com",
  "union.macoms.la",
  "kuurza.com",
  "googie-anaiytics.com",
] as const;

/**
 * CDNs Sansec's follow-up flagged as run by the same operators. They are real
 * CDNs that many pages use, so a match is a reason to look, not proof.
 * staticfile.org, also named there, is left out on purpose: it is a large
 * general CDN and would flag far more honest pages than attacks.
 */
const FLAGGED_CDN_HOSTS = ["bootcdn.net", "bootcss.com", "staticfile.net"];

/** The patterns the checks read, exported so the test can hold each to linear time. */
export const SUPPLY_PATTERNS = {
  integrityToken:
    /^sha(?:256|384|512)-[A-Za-z0-9+/_-]+={0,2}(?:\?\S{0,200})?$/i,
  integrityAlgorithm: /^sha(?:256|384|512)-/i,
  exactVersion: /^v?\d{1,9}\.\d{1,9}\.\d{1,9}(?:[-+][\w.+-]{0,60})?$/,
  commitSha: /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i,
};

const SEE_ALSO_SANSEC =
  "https://sansec.io/research/polyfill-supply-chain-attack";
const MDN_SRI =
  "https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity";

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** The host itself or any subdomain of it, never a look-alike that only ends the same way. */
function inDomains(host: string, domains: readonly string[]): boolean {
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

const names = (urls: string[]) =>
  [...new Set(urls)]
    .slice(0, 3)
    .map((u) => (u.length > 200 ? `${u.slice(0, 200)}...` : u))
    .join(", ");

/** Every external script whose host is in `domains`. */
function scriptsFrom(ctx: PageContext, domains: readonly string[]) {
  return ctx.scripts.filter((s) => {
    const host = hostOf(s.resolved);
    return host !== null && inDomains(host, domains);
  });
}

function hostHit(
  noun: string,
  ctx: PageContext,
  domains: readonly string[],
): CheckHit | null {
  const found = scriptsFrom(ctx, domains);
  if (found.length === 0) return null;
  const urls = found.map((s) => s.resolved ?? s.src ?? "");
  return {
    evidence: `${found.length === 1 ? "A script is" : `${found.length} scripts are`} loaded from ${noun}: ${names(urls)}`,
    excerpts: found
      .slice(0, 5)
      .map((s) => excerpt("script src", s.resolved ?? "")),
  };
}

/** The version an npm-style CDN path asks for: `pkg@3/x.js` gives "3", no `@` gives null. */
function requestedVersion(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  let path = url.pathname;
  if (host === "cdn.jsdelivr.net") {
    if (!path.startsWith("/npm/")) return null;
    path = path.slice("/npm".length);
  } else if (host !== "unpkg.com") {
    return null;
  }
  const segments = path.split("/").filter(Boolean);
  const first = segments[0] ?? "";
  const spec = first.startsWith("@") ? (segments[1] ?? "") : first;
  const at = spec.lastIndexOf("@");
  return at > 0 ? spec.slice(at + 1) : null;
}

/** The strings an import map maps to, and the URLs it pins with an integrity entry. */
function importMapTargets(
  code: string,
  pageUrl: string,
): { target: string; resolved: URL }[] {
  if (code.length > 200_000) return [];
  let map: unknown;
  try {
    map = JSON.parse(code);
  } catch {
    return [];
  }
  if (typeof map !== "object" || map === null) return [];
  const m = map as Record<string, unknown>;
  const pinned = new Set(
    typeof m.integrity === "object" && m.integrity !== null
      ? Object.keys(m.integrity)
      : [],
  );
  const values: string[] = [];
  const take = (table: unknown) => {
    if (typeof table !== "object" || table === null) return;
    for (const v of Object.values(table)) {
      if (typeof v === "string") values.push(v);
    }
  };
  take(m.imports);
  if (typeof m.scopes === "object" && m.scopes !== null) {
    for (const scope of Object.values(m.scopes)) take(scope);
  }
  const out: { target: string; resolved: URL }[] = [];
  for (const target of values) {
    try {
      const resolved = new URL(target, pageUrl);
      if (!pinned.has(resolved.href) && !pinned.has(target))
        out.push({ target, resolved });
    } catch {
      // A value that is not a URL maps nothing to fetch.
    }
  }
  return out;
}

/** True when a raw.githubusercontent.com or gist URL names a commit, which never changes. */
function githubRawIsMutable(url: URL): boolean {
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.hostname === "raw.githubusercontent.com")
    return !SUPPLY_PATTERNS.commitSha.test(parts[2] ?? "");
  // gist: /user/id/raw/<commit>/file is a revision, /user/id/raw/file is the latest.
  return !(
    parts[2] === "raw" && SUPPLY_PATTERNS.commitSha.test(parts[3] ?? "")
  );
}

const pageChecks: PackPageCheck[] = [
  {
    id: "supply-chain-polyfill-io-script",
    shortTitle: "Script loaded from polyfill.io",
    title: "Script loaded from polyfill.io, a domain taken over in 2024",
    category: "supply-chain",
    severity: "high",
    method: "dom-structure",
    evidenceClass: "observed",
    evidenceNote:
      "The page's script tag names a polyfill.io host, read from the markup.",
    description:
      "A script tag loads JavaScript from polyfill.io or one of its subdomains. In 2024 the domain changed hands and its scripts began redirecting visitors to malicious sites.",
    riskImpact:
      "The script runs with the full trust of the page, so whoever answers for polyfill.io can read what visitors type, steal session data that script can reach, or send visitors elsewhere. Sansec found it redirecting mobile visitors to a betting site, and the code was written not to run for admin users.",
    explanation:
      "The scanner read the script tag's host and it is polyfill.io. The finding rests on that host alone: it does not fetch the script, because the service answers differently by browser and by visitor, and a clean answer to a scanner proves nothing. The domain is publicly documented as taken over, so the severity is high wherever it appears. The bundle's replacement, served by Cloudflare and Fastly under their own names, is a different host and does not fire this check.",
    fixSteps: [
      "Remove the polyfill.io script tag. Current browsers need almost none of what it served.",
      "If a polyfill is still needed, load Cloudflare's mirror from cdnjs, or build the few polyfills you use into your own bundle with core-js.",
      "Clear any cached copy of the page and check that no other template, widget or tag manager still includes the old URL.",
    ],
    codeExamples: [
      {
        label: "Before",
        language: "html",
        code: '<script src="https://cdn.polyfill.io/v3/polyfill.min.js"></script>',
      },
      {
        label: "After: Cloudflare's mirror",
        language: "html",
        code: '<script src="https://cdnjs.cloudflare.com/polyfill/v3/polyfill.min.js"></script>',
      },
    ],
    references: [
      SEE_ALSO_SANSEC,
      "https://blog.cloudflare.com/polyfill-io-now-available-on-cdnjs-reduce-your-supply-chain-risk/",
      "https://cwe.mitre.org/data/definitions/829.html",
    ],
    cwe: "CWE-829",
    owasp: "A08:2021",
    seoDescription:
      "A script tag loads from polyfill.io, a domain that was taken over in 2024 and used to redirect visitors. Remove it or switch to a safe mirror.",
    needs: ["scripts"],
    run: (ctx) => hostHit("polyfill.io", ctx, POLYFILL_HOSTS),
  },

  {
    id: "supply-chain-script-from-polyfill-campaign-host",
    shortTitle: "Script from a polyfill.io attacker domain",
    title: "Script loaded from a domain run by the polyfill.io attackers",
    category: "supply-chain",
    severity: "high",
    method: "dom-structure",
    evidenceClass: "observed",
    evidenceNote:
      "The page's script tag names a domain from the polyfill.io attack, read from the markup.",
    description:
      "A script tag loads JavaScript from a domain that Sansec named as infrastructure of the 2024 polyfill.io supply chain attack. None of them is a service a site would include on purpose.",
    riskImpact:
      "These domains served the malicious loader or received the redirects it caused. A page that includes a script from one of them is either already running attacker code or was edited by someone who put it there.",
    explanation:
      "The host in the script tag is on the list of domains Sansec published as belonging to the campaign. Unlike the polyfill.io check, these are not services a site would include by mistake, so a match usually means the page or one of its includes was altered. Treat it as a possible compromise of the site, not only a bad dependency.",
    fixSteps: [
      "Remove the script tag, then find where it came from: the template, a tag manager container, a plugin, a database field or a compromised build.",
      "Check the site's files and admin accounts for other changes, and rotate the credentials of anyone who could edit the page.",
      "Ask your host or a security responder to review the server if you cannot explain how the tag got there.",
    ],
    codeExamples: [
      {
        label: "Find the include in a checkout",
        language: "bash",
        code: "grep -rIn --exclude-dir=node_modules -e 'newcrbpc.com' -e 'unionadjs.com' -e 'xhsbpza.com' -e 'macoms.la' .",
      },
    ],
    references: [
      SEE_ALSO_SANSEC,
      "https://cwe.mitre.org/data/definitions/829.html",
    ],
    cwe: "CWE-829",
    owasp: "A08:2021",
    needs: ["scripts"],
    run: (ctx) =>
      hostHit("a domain from the polyfill.io attack", ctx, CAMPAIGN_HOSTS),
  },

  {
    id: "supply-chain-script-from-cdn-flagged-in-polyfill-campaign",
    shortTitle: "Script from a CDN named in the polyfill.io report",
    seoDescription:
      "A script loads from bootcdn.net, bootcss.com or staticfile.net, CDNs a 2024 report tied to the people behind the polyfill.io attack.",
    title: "Script loaded from a CDN named in the polyfill.io attack report",
    category: "supply-chain",
    severity: "medium",
    method: "dom-structure",
    evidenceClass: "inferred",
    evidenceNote:
      "The host was named in a 2024 attack report; the scanner did not see the script misbehave.",
    description:
      "A script tag loads JavaScript from bootcdn.net, bootcss.com or staticfile.net, three public CDNs Sansec reported as run by the people behind the polyfill.io takeover.",
    riskImpact:
      "If those hosts still serve what Sansec found, the page runs attacker-controlled code. Many sites use them for ordinary libraries such as jQuery, so a match does not mean the page is compromised today.",
    explanation:
      "The scanner matched the script's host against the CDNs named in Sansec's June 2024 follow-up. It did not fetch the script, and the operators' later behaviour is not something a single scan can show, so this is a pattern that usually calls for a change of CDN rather than proof of harm. The severity is medium for that reason.",
    fixSteps: [
      "Switch to a CDN with a public owner and a track record: jsDelivr, cdnjs or unpkg all carry the common libraries.",
      "Pin an exact version and add an integrity attribute so a changed file is refused.",
    ],
    codeExamples: [
      {
        label: "A pinned file with a hash",
        language: "html",
        code: '<script src="https://cdn.jsdelivr.net/npm/jquery@3.7.1/dist/jquery.min.js"\n        integrity="sha384-..." crossorigin="anonymous"></script>',
      },
    ],
    references: [SEE_ALSO_SANSEC, MDN_SRI],
    cwe: "CWE-829",
    owasp: "A08:2021",
    needs: ["scripts"],
    run: (ctx) =>
      hostHit("a CDN named in the attack report", ctx, FLAGGED_CDN_HOSTS),
  },

  {
    id: "supply-chain-sri-integrity-unparseable",
    seoDescription:
      "A script or stylesheet has an integrity attribute that names a hash algorithm but carries no digest a browser can read.",
    title: "Integrity attribute holds no hash the browser can read",
    category: "supply-chain",
    severity: "low",
    method: "dom-structure",
    evidenceClass: "proof",
    evidenceNote:
      "The integrity value names a hash algorithm but no token has a readable digest.",
    description:
      "A third-party script or stylesheet carries an integrity attribute whose tokens name sha256, sha384 or sha512 but whose digest is empty or not base64, such as an unfilled template placeholder.",
    riskImpact:
      "A browser skips a token it cannot parse, and with none left it loads the file without any check. The author believes the file is pinned, so nobody looks for the gap, and a changed file runs exactly as if the attribute were missing.",
    explanation:
      "The scanner split the attribute on whitespace and read each token the way the Subresource Integrity specification does: an algorithm, a hyphen and a base64 digest. No token on the element has a valid digest, which is why the browser ignores them all. The missing-integrity check does not report this element because the attribute is there, and the weak-algorithm check only reports unrecognised algorithms. It is low for an ordinary third-party file and medium when the file is a version-pinned library, where a correct hash would never have needed changing.",
    fixSteps: [
      "Generate the hash from the exact file you load: openssl dgst -sha384 -binary file.js | openssl base64 -A.",
      'Write it as integrity="sha384-<digest>" and keep crossorigin="anonymous" on the tag.',
      "If a build step fills the value in, make the build fail when the placeholder is still there.",
    ],
    codeExamples: [
      {
        label: "Before: placeholder left in",
        language: "html",
        code: '<script src="https://cdn.example.com/lib.js" integrity="sha384-{{hash}}" crossorigin="anonymous"></script>',
      },
      {
        label: "After",
        language: "html",
        code: '<script src="https://cdn.example.com/lib.js" integrity="sha384-oqVuAfXRKap7fdgcCY5uykM6+R9GqQ8K/uxy9rx7HNQlGYl1kPzQho1wx4JwY8wC" crossorigin="anonymous"></script>',
      },
    ],
    references: [
      MDN_SRI,
      "https://www.w3.org/TR/SRI/#parse-metadata",
      "https://cwe.mitre.org/data/definitions/353.html",
    ],
    cwe: "CWE-353",
    owasp: "A08:2021",
    run(ctx) {
      const tags = [
        ...ctx.scripts.map((s) => ({
          url: s.resolved,
          integrity: s.integrity,
          label: "script src",
        })),
        ...ctx.stylesheets.map((s) => ({
          url: s.resolved,
          integrity: s.integrity,
          label: "link href",
        })),
      ];
      const bad: { url: string; value: string; label: string }[] = [];
      let pinned = false;
      for (const t of tags) {
        if (!t.url || t.integrity === null) continue;
        const cls = classifySubresource(t.url, ctx.url);
        if (!needsIntegrity(cls)) continue;
        const tokens = t.integrity.trim().split(/\s+/).filter(Boolean);
        if (
          !tokens.some((x) => SUPPLY_PATTERNS.integrityAlgorithm.test(x)) ||
          tokens.some((x) => SUPPLY_PATTERNS.integrityToken.test(x))
        )
          continue;
        bad.push({ url: t.url, value: t.integrity, label: t.label });
        if (cls === "library-cdn-pinned") pinned = true;
      }
      if (bad.length === 0) return null;
      const first = bad[0]!;
      return {
        severity: pinned ? "medium" : "low",
        evidence: `${bad.length === 1 ? "An integrity attribute holds" : `${bad.length} integrity attributes hold`} no readable hash, so the browser skips the check: ${first.url} has integrity="${first.value.slice(0, 80)}"`,
        excerpts: bad
          .slice(0, 5)
          .map((b) => excerpt(b.label, `${b.url} integrity="${b.value}"`)),
      };
    },
  },

  {
    id: "supply-chain-modulepreload-third-party-no-integrity",
    title: "Third-party module preloaded without Subresource Integrity",
    category: "supply-chain",
    severity: "low",
    method: "dom-structure",
    evidenceClass: "observed",
    evidenceNote:
      "A modulepreload link to another site has no integrity attribute, read from the markup.",
    description:
      'A link rel="modulepreload" fetches a JavaScript module from another site without an integrity attribute, and no script tag on the page references that URL.',
    riskImpact:
      "The page fetches and caches the module, which a later import then runs. If the host is compromised or the file is changed, the browser has nothing to compare it with, and the module runs with the full trust of the page.",
    explanation:
      "The missing-integrity check reads script tags, so a module that enters the page through a modulepreload link and a later import is not covered by it. The scanner reports this only when no script tag names the same URL, which avoids repeating a finding that check already makes. Hosts that change files on purpose, such as analytics and payment providers, are left out for the same reason they are left out there.",
    fixSteps: [
      'Add an integrity attribute with the module\'s hash and crossorigin="anonymous" to the link.',
      "Or serve the module from your own origin, where a build step controls what it contains.",
    ],
    codeExamples: [
      {
        label: "Preload with a hash",
        language: "html",
        code: '<link rel="modulepreload" href="https://cdn.example.com/app.mjs"\n      integrity="sha384-..." crossorigin="anonymous">',
      },
    ],
    references: [
      "https://developer.mozilla.org/en-US/docs/Web/HTML/Attributes/rel/modulepreload",
      MDN_SRI,
      "https://cwe.mitre.org/data/definitions/494.html",
    ],
    cwe: "CWE-494",
    owasp: "A08:2021",
    run(ctx) {
      const scriptUrls = new Set(ctx.scripts.map((s) => s.resolved));
      const found = ctx.links.filter(
        (l) =>
          l.rel.split(/\s+/).includes("modulepreload") &&
          l.resolved !== null &&
          l.integrity === null &&
          !scriptUrls.has(l.resolved) &&
          needsIntegrity(classifySubresource(l.resolved, ctx.url)),
      );
      if (found.length === 0) return null;
      const urls = found.map((l) => l.resolved ?? "");
      return {
        evidence: `${found.length === 1 ? "A module is" : `${found.length} modules are`} preloaded from another site without integrity: ${names(urls)}`,
        excerpts: found
          .slice(0, 5)
          .map((l) => excerpt("link href", l.resolved ?? "")),
      };
    },
  },

  {
    id: "supply-chain-importmap-github-raw-source",
    seoDescription:
      "An import map points a module at a raw GitHub or gist file on a branch, tag or latest revision, so the code can change under the page.",
    title: "Import map resolves a module to a moving GitHub file",
    category: "supply-chain",
    severity: "medium",
    method: "dom-structure",
    evidenceClass: "observed",
    evidenceNote:
      "The import map maps a module to raw GitHub content that is not pinned to a commit.",
    description:
      "An import map sends a module specifier to raw.githubusercontent.com or gist.githubusercontent.com at a branch, tag or the latest revision instead of a commit.",
    riskImpact:
      "Whatever the branch points at when the visitor loads the page is what runs. Anyone who can push to that repository, or who takes over the account after a rename, changes the code of every page that maps to it, and GitHub makes no promise that a branch keeps its contents.",
    explanation:
      "The older GitHub raw check reads script tags only. A module named in an import map is fetched without any script tag, so it was never covered. The scanner parses the map as JSON and reads its mapped values, so a string that only mentions the URL in a comment or in a key does not match. A URL with a 40 or 64 character commit id in the right place, or one listed in the map's integrity table, is pinned and ignored.",
    fixSteps: [
      "Point the map at a commit: raw.githubusercontent.com/owner/repo/<40 character commit id>/file.js.",
      "Better, publish the module to npm and map to an exact version on a CDN, with an entry in the map's integrity table.",
      "Or copy the file into your own repository and map to your own origin.",
    ],
    codeExamples: [
      {
        label: "Import map with a pinned URL and a hash",
        language: "html",
        code: '<script type="importmap">\n{\n  "imports": { "lib": "https://cdn.jsdelivr.net/npm/lib@1.4.2/index.mjs" },\n  "integrity": { "https://cdn.jsdelivr.net/npm/lib@1.4.2/index.mjs": "sha384-..." }\n}\n</script>',
      },
    ],
    references: [
      "https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script/type/importmap",
      "https://docs.github.com/en/repositories/working-with-files/using-files/viewing-and-understanding-files#viewing-or-copying-the-raw-file-content",
      "https://cwe.mitre.org/data/definitions/829.html",
    ],
    cwe: "CWE-829",
    owasp: "A08:2021",
    needs: ["scripts"],
    run(ctx) {
      const found: string[] = [];
      for (const s of ctx.scripts) {
        if (s.src !== null || s.type?.trim().toLowerCase() !== "importmap")
          continue;
        for (const { resolved } of importMapTargets(s.code, ctx.url)) {
          if (
            (resolved.hostname === "raw.githubusercontent.com" ||
              resolved.hostname === "gist.githubusercontent.com") &&
            githubRawIsMutable(resolved)
          )
            found.push(resolved.href);
        }
      }
      if (found.length === 0) return null;
      return {
        evidence: `The import map resolves ${found.length === 1 ? "a module" : `${found.length} modules`} to GitHub raw content that is not pinned to a commit: ${names(found)}`,
        excerpts: [...new Set(found)]
          .slice(0, 5)
          .map((u) => excerpt("import map target", u)),
      };
    },
  },

  {
    id: "supply-chain-cdn-script-floating-version-range",
    title: "CDN script asks for a version range, not an exact version",
    category: "supply-chain",
    severity: "low",
    method: "dom-structure",
    evidenceClass: "observed",
    evidenceNote:
      "The script URL names a major version, range or dist-tag, read from the URL.",
    description:
      "A script on jsDelivr's npm path or on unpkg names a major version, a range or a dist-tag such as @3, @^3.2 or @next, and has no integrity attribute.",
    riskImpact:
      "The CDN resolves the range to the newest matching release every time, so the file changes when the maintainer publishes, or when someone who gains publish rights does. With no hash the page runs the new code at once, and a bad release reaches every visitor within the CDN's cache lifetime.",
    explanation:
      "The older unpinned-version check reports URLs with no version or @latest. This one reports the case it passes over: a version is written, so the URL looks pinned, but it is not an exact x.y.z. The two never fire on the same URL. A URL that has an integrity attribute is not reported, because a changed file would then fail to load rather than run.",
    fixSteps: [
      "Write the exact version, for example jquery@3.7.1, and update it on purpose.",
      'Add an integrity attribute and crossorigin="anonymous", which jsDelivr shows for every file on its page.',
    ],
    codeExamples: [
      {
        label: "Before",
        language: "html",
        code: '<script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>',
      },
      {
        label: "After",
        language: "html",
        code: '<script src="https://unpkg.com/react@18.3.1/umd/react.production.min.js"\n        integrity="sha384-..." crossorigin="anonymous"></script>',
      },
    ],
    references: [
      "https://www.jsdelivr.com/documentation#id-npm",
      "https://docs.npmjs.com/about-semantic-versioning",
      MDN_SRI,
    ],
    cwe: "CWE-829",
    owasp: "A08:2021",
    needs: ["scripts"],
    run(ctx) {
      const found: string[] = [];
      for (const s of ctx.scripts) {
        if (!s.resolved || s.integrity) continue;
        let url: URL;
        try {
          url = new URL(s.resolved);
        } catch {
          continue;
        }
        const version = requestedVersion(url);
        if (
          version === null ||
          version === "" ||
          /^latest$/i.test(version) ||
          SUPPLY_PATTERNS.exactVersion.test(version)
        )
          continue;
        found.push(s.resolved);
      }
      if (found.length === 0) return null;
      return {
        evidence: `${found.length === 1 ? "A script asks" : `${found.length} scripts ask`} a CDN for a version range, so the file changes with each release: ${names(found)}`,
        excerpts: [...new Set(found)]
          .slice(0, 5)
          .map((u) => excerpt("script src", u)),
      };
    },
  },
];

export const pack: CheckPack = {
  pageChecks,
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
