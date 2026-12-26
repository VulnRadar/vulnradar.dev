// What a scan does not test, and where tools that do are stronger. Shared by
// /docs/scanning and /alternatives so the two pages cannot disagree.
//
// Every item is stated from the code, not from ambition: the registry does
// carry an HTTP request smuggling indicator, deserialization patterns, SSRF
// and XXE indicators and a sequential-ID check, so those say "indicator" and
// not "nothing". The active probes' own limits are in
// lib/scanner/active-probe-catalog.ts (ACTIVE_PROBE_LIMITS_NOTE).

export interface NotTestedItem {
  name: string;
  fact: string;
}

export const NOT_TESTED: readonly NotTestedItem[] = [
  {
    name: "Business logic",
    fact: "Price tampering, coupon abuse, skipped workflow steps. A check needs a rule that holds for every site, and these depend on what your app is meant to do.",
  },
  {
    name: "Multi-step authenticated flows",
    fact: "A signed-in scan logs in once, by form, header or cookie, and checks what that one session can see. It does not walk a checkout, switch between two accounts, or test whether one user can read another's data. The sequential-ID check only flags an ID in a URL that looks guessable.",
  },
  {
    name: "Stored XSS",
    fact: "The XSS probe sends a canary and looks for it in the same response. A payload that is saved and shown later, on another page or to another user, is not found.",
  },
  {
    name: "Request smuggling",
    fact: "The check is an indicator: a response that carries both Transfer-Encoding and Content-Length. The scanner sends no desynchronising requests, so it cannot confirm that a proxy and its backend disagree.",
  },
  {
    name: "Deserialization, SSRF and XXE",
    fact: "Checks match code or markup that passes request data to unserialize, pickle, an XML parser or a URL fetcher. No serialized payload, entity or internal address is ever sent, so each finding is a pointer to read, not a confirmed exploit.",
  },
  {
    name: "Blind and out-of-band classes",
    fact: "Time-based SQL injection, blind SSRF and XXE, and injection that answers on another channel. The hosted service runs no out-of-band listener, and the active probes judge only the responses to their own requests.",
  },
  {
    name: "Deep manual testing",
    fact: "Chaining findings into an exploit, crafting payloads for one application, judging what a result means for your business. A person with a proxy does that, and a scan is a faster first pass before them.",
  },
];

export interface ToolStrength {
  tool: string;
  /** The /alternatives/<slug> page, when there is one. */
  slug?: string;
  stronger: string;
}

// Widely known facts about each tool, at the level of what it is built for.
// No numbers, no prices. A tool with a page of its own is read in more detail
// there (lib/seo/alternatives.ts).
export const TOOL_STRENGTHS: readonly ToolStrength[] = [
  {
    tool: "Burp Suite",
    stronger:
      "Manual testing depth: an intercepting proxy, request replay and editing, and a large extension ecosystem. The usual tool for a hands-on penetration test.",
  },
  {
    tool: "OWASP ZAP",
    slug: "owasp-zap",
    stronger:
      "The same proxy workflow for free, with scripting and active scan modes you control, and it runs in a pipeline from Docker.",
  },
  {
    tool: "Nuclei",
    stronger:
      "Template volume: a large community library of detection templates, and writing your own is quick.",
  },
  {
    tool: "Nessus",
    stronger:
      "Agent and infrastructure coverage: hosts, network services and credentialed patch audits, well past the web layer.",
  },
  {
    tool: "Qualys",
    slug: "qualys",
    stronger:
      "Enterprise scale: asset inventory, agents and policy compliance across a large estate.",
  },
  {
    tool: "Detectify",
    slug: "detectify",
    stronger:
      "Continuous, managed attack surface monitoring for an established security team.",
  },
  {
    tool: "Intruder",
    slug: "intruder",
    stronger:
      "Hands-off managed scanning of infrastructure and network exposure.",
  },
  {
    tool: "Probely",
    slug: "probely",
    stronger:
      "A vendor-run web and API scanner inside a larger platform, with its own support.",
  },
  {
    tool: "Nikto",
    slug: "nikto",
    stronger:
      "A command-line sweep of a web server you run, for default files and server configuration.",
  },
  {
    tool: "MDN HTTP Observatory",
    slug: "mdn-observatory",
    stronger:
      "One job, security headers, done well, free, with a grade that is easy to share.",
  },
];

/** Where VulnRadar is stronger, each a thing the product does today. */
export const VULNRADAR_STRENGTHS: readonly string[] = [
  "Evidence per finding: the response text, header or record the check read, and an evidence class and confidence that say how strong it is.",
  "Stable finding IDs, so a build can fail on one ID and Tuesday's scan diffs cleanly against Friday's.",
  "Every check on every plan: the free tier runs the same engine as a paid one.",
  "GPL-3.0 and self-hostable, with the whole detection engine readable in the repo.",
  "A CI loop out of the box: SARIF into GitHub code scanning, a REST API and webhooks.",
];
