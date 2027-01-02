/**
 * What a Content-Security-Policy value is made of, read by directive name.
 *
 * Shared by the legacy header detectors and the PageCheck half of the CSP
 * family, so the two cannot disagree about whether a policy has a directive.
 * The value may be several policies: `Headers.get` joins repeated headers with
 * ", ", and every policy in the list is enforced, so a directive in any of
 * them counts. A source expression cannot hold a literal comma, so splitting
 * on one is safe.
 */

function directiveNames(csp: string): string[] {
  return csp
    .split(/[;,]/)
    .map((part) => part.trim().split(/\s+/)[0]?.toLowerCase() ?? "")
    .filter(Boolean);
}

/**
 * True when one of `names` is a directive of the policy. A search of the raw
 * text also matches the name inside another directive's value, so
 * `report-uri /x/frame-ancestors-report` read as a framing policy.
 */
export function cspHasDirective(csp: string, ...names: string[]): boolean {
  return directiveNames(csp).some((name) => names.includes(name));
}

/**
 * True when the policy restricts what the page may load at all. A policy of
 * only `frame-ancestors 'none'` is the modern X-Frame-Options and says nothing
 * about content, so telling its author that frame-src and object-src are
 * missing grades it against a job it never took on. csp-no-default-src already
 * gives such a policy the one honest finding.
 */
export function cspRestrictsContent(csp: string): boolean {
  // Every fetch directive is named *-src, or *-src-elem / *-src-attr.
  return directiveNames(csp).some((name) => /-src(?:-elem|-attr)?$/.test(name));
}

/**
 * The directives that decide one kind of source, one policy at a time: those
 * named, or default-src where the policy has none of them.
 */
export function directivesFor(csp: string, ...names: string[]): string[] {
  return csp.split(",").flatMap((policy) => {
    const parts = policy.split(";").map((part) => part.trim());
    const named = (wanted: string[]) =>
      parts.filter((p) => wanted.includes(p.split(/\s+/)[0].toLowerCase()));
    const own = named(names);
    return own.length > 0 ? own : named(["default-src"]);
  });
}

/** The first script directive that lists a source, unless a nonce replaces it. */
export function scriptDirectiveWith(csp: string, source: RegExp): string {
  const listed = directivesFor(csp, "script-src", "script-src-elem").find(
    (directive) => source.test(directive) && !ignoredByStrictDynamic(directive),
  );
  return listed?.split(/\s+/)[0].toLowerCase() ?? "";
}

/**
 * Whether a script source list carries a nonce or a hash. A browser that
 * understands either ignores 'unsafe-inline' in that list; the keyword is the
 * documented fallback for browsers that do not.
 */
export function hasNonceOrHash(directive: string): boolean {
  return (
    directive.includes("'nonce-") || /'sha(?:256|384|512)-/.test(directive)
  );
}

/**
 * Whether a script source list pairs 'strict-dynamic' with a nonce or hash.
 * A CSP3 browser then ignores its host and scheme sources too (https:, *.cdn),
 * which stay only for browsers without 'strict-dynamic'.
 */
export function ignoredByStrictDynamic(directive: string): boolean {
  return directive.includes("'strict-dynamic'") && hasNonceOrHash(directive);
}

/** How much a source list lets through, higher is more. Only ever compared. */
function looseness(directive: string): number {
  const list = directive.toLowerCase();
  if (/\s'none'$/.test(list)) return -1;
  const openSource = /\s(?:\*|https?:|data:|blob:)(?=\s|$)/.test(list);
  return (
    (list.includes("'unsafe-inline'") && !hasNonceOrHash(list) ? 4 : 0) +
    (openSource && !ignoredByStrictDynamic(list) ? 2 : 0) +
    (list.includes("'unsafe-eval'") ? 1 : 0)
  );
}

/**
 * Several policies written as the one they add up to. A browser enforces every
 * policy it gets, so what one allows and another forbids is forbidden: each
 * directive is taken from the policy that allows the least.
 */
export function combinedPolicy(policies: readonly string[]): string {
  const given = policies.map((policy) => policy.trim()).filter(Boolean);
  if (given.length < 2) return given[0] ?? "";
  const names = [...new Set(given.flatMap(directiveNames))];
  return names
    .map((name) => {
      const fallsBack = /-src(?:-elem|-attr)?$/.test(name);
      return given
        .flatMap((policy) => {
          if (!fallsBack)
            return directivesFor(policy, name).filter((d) =>
              cspHasDirective(d, name),
            );
          const base = name.replace(/-(?:elem|attr)$/, "");
          const own = cspHasDirective(policy, name) ? name : base;
          return directivesFor(policy, own).map((d) => d.replace(/^\S+/, name));
        })
        .reduce((a, b) => (looseness(b) < looseness(a) ? b : a));
    })
    .join("; ");
}
