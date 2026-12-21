import { APP_NAME } from "@/lib/config/constants";
import { getPaidPlans } from "@/lib/billing/catalog";

// Our own prices, from the catalog checkout charges against. They were typed in
// three times on these pages ("$5, $10, or $20 a month", "$5-20/mo paid tiers",
// "paid plans from $5 a month"), which is exactly the ground rule at the top of
// this file applied to everyone except us: a comparison page that gets its own
// price wrong is the one error a competitor will screenshot.
const PAID_PRICES = getPaidPlans().map((plan) => plan.priceInCents / 100);
export const CHEAPEST_PAID = Math.min(...PAID_PRICES);
const DEAREST_PAID = Math.max(...PAID_PRICES);
/** "$5, $10, or $20" for three tiers; degrades correctly for any other count. */
const PAID_PRICE_LIST =
  PAID_PRICES.length > 1
    ? `${PAID_PRICES.slice(0, -1)
        .map((price) => `$${price}`)
        .join(", ")}, or $${DEAREST_PAID}`
    : `$${CHEAPEST_PAID}`;

// Honest, factual comparison data for the /alternatives pages.
//
// Ground rules, because a comparison page that overreaches gets ignored (or
// worse, screenshotted):
//   - Only VulnRadar's own numbers are stated as fact (open-source GPL-3.0,
//     self-hostable, free tier, paid tiers derived from lib/billing/catalog).
//   - Competitor pricing is NEVER invented. Where a vendor publishes list
//     prices they change often and vary by region, so we describe the pricing
//     MODEL ("subscription, quote-based", "usage/asset-based") rather than a
//     dollar figure we would have to stand behind.
//   - Descriptions are neutral. We say what each tool is good at, then say
//     what VulnRadar does differently. No disparagement, no unverifiable
//     claims.
//   - An entry that cannot state real facts about the competitor does not
//     ship. The "intelliradar" entry was removed for exactly this: three of
//     its five rows read "Varies by product.", its summary described the
//     category rather than the product, and a page whose whole competitor
//     column is a shrug is a doorway page that drags down the four beside it
//     (AUDIT-014#seo-17). Deleting the entry also removes its sitemap entry,
//     its static param and its llms.txt line, since all three derive from
//     getAllAlternatives(). Still open: Nuclei, Security Headers and SSL Labs.
//   - The free tools (OWASP ZAP, Nikto, the MDN HTTP Observatory) are written
//     from their own documentation, each entry names the pages it was read
//     from in `docs`, and the copy says where the tool is the better pick.

export interface ComparisonRow {
  /** What is being compared, e.g. "Licensing". */
  feature: string;
  /** VulnRadar's answer. Factual, from our own product. */
  vulnradar: string;
  /** The competitor's answer. Neutral, model-level, never an invented price. */
  them: string;
}

export interface Alternative {
  /** URL slug: /alternatives/<slug>. */
  slug: string;
  /** Display name. */
  name: string;
  /** One-line category label. */
  category: string;
  /** Neutral one-paragraph description of the competitor. */
  summary: string;
  /** Where VulnRadar fits relative to them, honestly. */
  positioning: string;
  /** Side-by-side comparison rows. */
  rows: ComparisonRow[];
  /** Concrete things VulnRadar does differently. */
  differentiators: string[];
  /** FAQ, feeds FaqStructuredData. */
  faq: { question: string; answer: string }[];
  /** The tool's own documentation the facts above were read from. */
  docs?: { label: string; url: string }[];
}

// Shared VulnRadar-side answers so every table states the same facts.
const VR = {
  licensing: "Open source, GPL-3.0. Read the detection engine in the repo.",
  hosting: "Hosted SaaS or self-host it yourself with no plan limits.",
  pricing: `Free tier, then ${PAID_PRICE_LIST} a month. Same engine on every tier.`,
  onboarding: "Paste a URL. No agent, no appliance, no sales call.",
  engine: "One detection engine, identical on free and paid down to check IDs.",
  // Both of these ship today and neither was stated anywhere on the site:
  // lib/reports/sarif-report.ts emits SARIF 2.1.0 and
  // lib/reports/compliance-mappings.ts maps findings to six frameworks, and
  // GET /api/v3/history/[id]/report gates neither behind a plan.
  reports:
    "SARIF 2.1.0, PDF, Markdown, and a PCI DSS, SOC 2, ISO 27001, ASVS, HIPAA and GDPR crosswalk. Included on the free tier.",
  ci: "SARIF straight into GitHub code scanning, plus webhooks and a REST API on every tier.",
  // Stated exactly as the code works, no further. lib/scanner/auth/types.ts is
  // the design note; app/api/v3/scan/authenticated/route.ts and
  // app/api/v3/scan/crawl/route.ts are the enforcement (login material is a
  // local in the handler, and the audit record they write names the origin,
  // the method and the outcome, never the material). There is no credential
  // table and no vault: an authenticated scan is re-supplied every time.
  credentials:
    "No credential store. A login is supplied with the scan request, held in memory for that one scan, and never written to a database, a log, or the saved result. The trade-off is real: with nothing saved, an authenticated scan is run on demand rather than on a schedule.",
};

/**
 * Reports row, added to every table. `them` stays model-level per the ground
 * rules at the top of this file: export formats and compliance views change
 * often enough that naming a competitor's current set would go stale.
 */
function reportsRow(them: string): ComparisonRow {
  return { feature: "Reports & compliance", vulnradar: VR.reports, them };
}

/**
 * Credential handling, added to every table. This is the row a prospect
 * evaluating authenticated scanning actually cares about ("do I have to give a
 * third party a working login to my staging environment"), and until now the
 * answer lived only in a source-file comment (AUDIT-014#comp-10).
 *
 * `them` stays model-level per the ground rules at the top of this file: every
 * one of these vendors configures authenticated scanning inside the product, so
 * a login of some form is held in the vendor's platform, but the specifics of
 * how each stores and protects it are theirs to state, not ours to characterize.
 */
function credentialsRow(them: string): ComparisonRow {
  return { feature: "Login credentials", vulnradar: VR.credentials, them };
}

const COMPETITORS: Alternative[] = [
  {
    slug: "detectify",
    name: "Detectify",
    category: "External attack surface management",
    summary:
      "Detectify is a commercial external attack surface management and web application scanning platform, known for crowdsourced vulnerability research feeding its detection and for continuous monitoring of large, changing asset inventories. It is aimed primarily at security teams managing many domains.",
    positioning: `Detectify is a strong fit for an established security team that wants continuous, managed EASM across a large estate. ${APP_NAME} is lighter and more developer-first: a fast single-URL or bulk scan you can run yourself, read the source of, and self-host, without an enterprise commitment.`,
    rows: [
      {
        feature: "Licensing",
        vulnradar: VR.licensing,
        them: "Commercial, closed source.",
      },
      {
        feature: "Hosting",
        vulnradar: VR.hosting,
        them: "Vendor-hosted SaaS.",
      },
      {
        feature: "Pricing model",
        vulnradar: VR.pricing,
        them: "Subscription, quote-based; see their site.",
      },
      {
        feature: "Best for",
        vulnradar: "Developers and small teams who want to scan and self-host.",
        them: "Teams managing large external attack surfaces.",
      },
      {
        feature: "Getting started",
        vulnradar: VR.onboarding,
        them: "Account setup and domain verification.",
      },
      credentialsRow(
        "Authenticated scanning is configured inside the product, so a login for your target is held vendor-side. See their documentation for how it is stored and protected.",
      ),
      reportsRow(
        "See the vendor for current export formats and compliance views.",
      ),
    ],
    differentiators: [
      "Open source and self-hostable, not a closed SaaS.",
      "Starts a scan from a pasted URL with no asset onboarding first; a quick scan of one page typically finishes in seconds.",
      "Transparent, browsable check catalog with per-check fix guidance.",
      "Priced for individuals and small teams, not enterprise procurement.",
    ],
    faq: [
      {
        question: `Is ${APP_NAME} a cheaper Detectify alternative?`,
        answer: `${APP_NAME} is open source with a free tier and paid plans from $${CHEAPEST_PAID} a month, so for an individual or small team it is dramatically cheaper than an enterprise EASM subscription. It targets a different job: fast, transparent scanning you can self-host, rather than managed attack-surface monitoring at scale.`,
      },
      {
        question: `Does ${APP_NAME} do continuous monitoring?`,
        answer:
          "It supports scheduled and bulk scans and webhook alerts, which covers recurring checks on the sites you care about. It is not a full EASM asset-discovery platform.",
      },
    ],
  },
  {
    slug: "intruder",
    name: "Intruder",
    category: "Continuous vulnerability scanner",
    summary:
      "Intruder (intruder.io) is a commercial continuous vulnerability management service that scans external and internal infrastructure and web apps, prioritises issues, and alerts on new exposures. It packages well-known scanning engines with a clean workflow aimed at teams without a dedicated security function.",
    positioning: `Intruder is a good hands-off managed scanner for infrastructure and network exposure. ${APP_NAME} focuses on the web and application layer of a target, is open source and self-hostable, and shows you exactly which checks run and how to fix each finding.`,
    rows: [
      {
        feature: "Licensing",
        vulnradar: VR.licensing,
        them: "Commercial, closed source.",
      },
      {
        feature: "Hosting",
        vulnradar: VR.hosting,
        them: "Vendor-hosted SaaS.",
      },
      {
        feature: "Pricing model",
        vulnradar: VR.pricing,
        them: "Subscription, per-target/asset tiers; see their site.",
      },
      {
        feature: "Focus",
        vulnradar: "Web and application-layer checks on a URL.",
        them: "Infrastructure, network, and web app scanning.",
      },
      {
        feature: "Getting started",
        vulnradar: VR.onboarding,
        them: "Account setup and target configuration.",
      },
      credentialsRow(
        "Authenticated scanning is configured inside the product, so a login for your target is held vendor-side. See their documentation for how it is stored and protected.",
      ),
      reportsRow(
        "See the vendor for current export formats and compliance views.",
      ),
    ],
    differentiators: [
      "Open source engine you can audit and self-host, not a managed black box.",
      "No per-target pricing: a plan meters scans per day, plus caps on schedules and bulk size, not assets under license.",
      "Most findings link to a public page with the risk, fix steps, and a copyable snippet in the language the fix needs.",
    ],
    faq: [
      {
        question: `Is ${APP_NAME} an open-source Intruder alternative?`,
        answer: `Yes. ${APP_NAME} is GPL-3.0, self-hostable, and free to start. It concentrates on web and application-layer checks rather than broad infrastructure scanning, and it does not charge per target.`,
      },
      {
        question: `Does ${APP_NAME} price per asset like Intruder?`,
        answer:
          "No. Plans meter scans per day, plus caps on schedules and bulk size, not how many targets you have under license, and a self-hosted instance has no plan limits.",
      },
    ],
  },
  {
    // Kept on the /alternatives/probely slug so the URL, the sitemap entry
    // and the search term people actually type all still work, but the copy
    // no longer describes Probely in the present tense as an independent
    // vendor: it was acquired by Snyk in November 2024 and now sells as Snyk
    // API and Web. Saying otherwise is exactly the kind of staleness the
    // ground rules at the top of this file exist to prevent.
    slug: "probely",
    // `name` stays short: it is the H1, the comparison table's column header,
    // the breadcrumb and the keyword set. The acquisition goes in `category`,
    // the pill above the H1, and in the summary and FAQ below.
    name: "Probely",
    category: "Web & API scanner, now Snyk API and Web",
    summary:
      "Probely was a commercial web application and API vulnerability scanner built for developers and security teams, with a strong API, CI/CD integrations, and DAST coverage that maps findings to standards like OWASP. Snyk acquired it in November 2024 and it now sells as Snyk API and Web, so a search for Probely lands on Snyk's product line rather than a standalone one.",
    positioning: `Probely and ${APP_NAME} overlap on developer-first web and API scanning. Two differences matter now. Openness and cost: ${APP_NAME} is GPL-3.0 and self-hostable with a free tier, and publishes its full check catalog, while keeping a REST API and webhooks for the same CI use case. And continuity: the product you would be comparing against is inside a larger platform with its own tiering, whereas ${APP_NAME}'s engine is identical on every tier and readable in the repo.`,
    rows: [
      {
        feature: "Licensing",
        vulnradar: VR.licensing,
        them: "Commercial, closed source.",
      },
      {
        feature: "Hosting",
        vulnradar: VR.hosting,
        them: "Vendor-hosted SaaS.",
      },
      {
        feature: "Pricing model",
        vulnradar: VR.pricing,
        them: "Subscription, per-target tiers; see their site.",
      },
      {
        feature: "API & CI",
        vulnradar: VR.ci,
        them: "REST API and CI/CD integrations.",
      },
      {
        feature: "Getting started",
        vulnradar: VR.onboarding,
        them: "Account setup and target verification.",
      },
      credentialsRow(
        "Authenticated scanning is configured inside the product, so a login for your target is held vendor-side. See their documentation for how it is stored and protected.",
      ),
      reportsRow(
        "See the vendor for current export formats and compliance views.",
      ),
    ],
    differentiators: [
      "Open source and self-hostable, so scanning can stay entirely inside your own infrastructure.",
      `Free tier and $${CHEAPEST_PAID}-${DEAREST_PAID}/mo paid tiers instead of per-target enterprise pricing.`,
      "The full check set is public in the repo, and most checks have their own page with fix steps and copyable code.",
    ],
    faq: [
      {
        question: "Is Probely still available?",
        answer:
          "Not under that name as a standalone product. Snyk acquired Probely in November 2024 and it is now sold as Snyk API and Web, inside Snyk's platform and tiering. If you were comparing against Probely specifically, that is the product you are now comparing against.",
      },
      {
        question: `Is ${APP_NAME} a good Probely alternative for CI?`,
        answer: `Yes. ${APP_NAME} ships a REST API and webhooks on every tier, so you can trigger a scan and read findings from a pipeline the same way, and it exports SARIF straight into GitHub code scanning. It is also open source and self-hostable if you need scanning to run inside your own network.`,
      },
      {
        question: `Does ${APP_NAME} scan APIs?`,
        answer:
          "Yes. It has a dedicated API category covering CORS policy, rate-limit headers, GraphQL introspection, and exposed OpenAPI documents, and you can scan an API URL directly online.",
      },
    ],
  },
  {
    slug: "qualys",
    name: "Qualys",
    category: "Enterprise vulnerability management",
    summary:
      "Qualys is a long-established enterprise vulnerability management and compliance platform covering network, host, cloud, and web application scanning at very large scale, with agents, appliances, and deep compliance reporting. It is built for large organisations with dedicated security operations.",
    positioning: `Qualys is enterprise infrastructure: broad, deep, and heavy to operate. ${APP_NAME} is the opposite end of the spectrum on purpose: a fast, open-source, self-hostable web scanner you can run from a pasted URL, priced for individuals and small teams rather than enterprise contracts.`,
    rows: [
      {
        feature: "Licensing",
        vulnradar: VR.licensing,
        them: "Commercial, closed source.",
      },
      {
        feature: "Deployment",
        vulnradar: VR.onboarding,
        them: "Agents, appliances, and cloud connectors.",
      },
      {
        feature: "Pricing model",
        vulnradar: VR.pricing,
        them: "Enterprise subscription, quote-based; see their site.",
      },
      {
        feature: "Scope",
        vulnradar: "Web and application-layer checks on a URL.",
        them: "Network, host, cloud, and compliance at enterprise scale.",
      },
      {
        feature: "Best for",
        vulnradar: "Developers and small teams.",
        them: "Large enterprise security operations.",
      },
      credentialsRow(
        "Authenticated scanning is configured inside the platform, so a login for your target is held vendor-side. See their documentation for how it is stored and protected.",
      ),
      reportsRow(
        "Compliance reporting is a core product area at enterprise scale.",
      ),
    ],
    differentiators: [
      "No agents or appliances: a scan starts from a URL in the browser.",
      "Open source and self-hostable, with the engine readable in the repo.",
      "Small-team pricing instead of an enterprise contract.",
      "Most checks are documented as a public page with a concrete fix.",
    ],
    faq: [
      {
        question: `Is ${APP_NAME} a lightweight Qualys alternative?`,
        answer: `For web and application-layer scanning, yes. ${APP_NAME} needs no agents or appliances, runs from a pasted URL, and is open source with a free tier. It does not try to replace Qualys for enterprise-wide network, host, and compliance management.`,
      },
      {
        question: `Can ${APP_NAME} run inside my own environment?`,
        answer:
          "Yes. It is GPL-3.0 and self-hostable, so you can run the scanner entirely on your own infrastructure with no plan limits.",
      },
    ],
  },
  {
    slug: "owasp-zap",
    name: "OWASP ZAP",
    category: "Open-source proxy and DAST scanner",
    summary:
      "ZAP (Zed Attack Proxy, long known as OWASP ZAP and now published by Checkmarx) is a free, open-source web application scanner and intercepting proxy under the Apache-2.0 license. It runs as a desktop app, as a daemon, or from Docker, and it can crawl a site, scan it passively, and run active attacks against it.",
    positioning: `ZAP is the better tool when you are doing hands-on testing: it sits between your browser and the app, lets you replay and edit requests, and runs active attacks you control. ${APP_NAME} is the quicker answer to "what is wrong with this URL right now": paste it, read the findings with fix steps, and skip installing and tuning anything. Plenty of teams reasonably use both.`,
    rows: [
      {
        feature: "Licensing",
        vulnradar: VR.licensing,
        them: "Open source, Apache-2.0.",
      },
      {
        feature: "Hosting",
        vulnradar: VR.hosting,
        them: "You run it: desktop app, daemon, or Docker image.",
      },
      {
        feature: "Pricing model",
        vulnradar: VR.pricing,
        them: "Free.",
      },
      {
        feature: "Best for",
        vulnradar: "A fast first pass on a URL, with fixes written out.",
        them: "Manual testing through a proxy, and scripted DAST in a pipeline.",
      },
      {
        feature: "Getting started",
        vulnradar: VR.onboarding,
        them: "Install it or pull the Docker image, then configure the scan you want.",
      },
      {
        feature: "Attacking the target",
        vulnradar:
          "A scan reads the page and its responses and sends no attack payloads. Active probes are opt-in and need a verified domain.",
        them: "The baseline script crawls for one minute by default, then reports what passive rules found, with no attacks. Its full scan does attack.",
      },
      credentialsRow(
        "Authenticated scanning is set up in your own ZAP install, so the login stays on your machine. ZAP documents its authentication methods, and it can drive more kinds of login flow than a hosted scan can.",
      ),
      reportsRow(
        "The baseline script writes HTML, Markdown, XML and JSON reports.",
      ),
    ],
    differentiators: [
      "No install, no proxy to configure, no scan policy to tune: a URL goes in and findings come out.",
      "Findings name the fix, and most checks have a public page with a copyable snippet.",
      "The same check IDs on every run, so a CI gate can fail on one specific ID and two scans diff cleanly.",
      "Hosted history, scheduled scans and webhooks without running a server yourself.",
    ],
    faq: [
      {
        question: `Should I use ${APP_NAME} or ZAP?`,
        answer: `If you need to intercept and edit traffic, script an attack, or test a logged-in flow step by step, use ZAP: that is what it is built for and ${APP_NAME} does not replace it. If you want a quick read on a site, a fix list, and scans that repeat the same way each time, ${APP_NAME} is less work to set up. They answer different questions, and running ZAP's baseline scan next to a ${APP_NAME} scan is a sensible setup.`,
      },
      {
        question: `Is ${APP_NAME} a ZAP alternative for CI?`,
        answer: `For a baseline-style check, yes: ${APP_NAME} has a REST API and webhooks on every tier and exports SARIF into GitHub code scanning. ZAP also runs in a pipeline from its Docker image and has more scan modes than ${APP_NAME} does, so if you already run it and it works, there is no reason to switch.`,
      },
      {
        question: `Are both free?`,
        answer: `ZAP is free. ${APP_NAME} is open source with a free tier, and you can self-host it with no plan limits. The difference is who runs it: ZAP you always run yourself, while ${APP_NAME} is also available hosted.`,
      },
    ],
    docs: [
      { label: "ZAP documentation", url: "https://www.zaproxy.org/docs/" },
      {
        label: "ZAP baseline scan",
        url: "https://www.zaproxy.org/docs/docker/baseline-scan/",
      },
      { label: "ZAP on GitHub", url: "https://github.com/zaproxy/zaproxy" },
    ],
  },
  {
    slug: "nikto",
    name: "Nikto",
    category: "Open-source web server scanner",
    summary:
      "Nikto is a free, open-source web server scanner: a Perl script you run from the command line against a host. It looks for dangerous or default files, outdated server software and server misconfiguration, and its options group tests into categories such as information disclosure, injection and administrative consoles. It writes CSV, JSON, HTML, SQL, text and XML output.",
    positioning: `Nikto is the better pick when you want a command-line sweep of a web server you run, for default files and server configuration, and you are happy to read the output yourself. ${APP_NAME} looks at the site a visitor sees (headers, cookies, TLS, exposed files, client-side code) and explains each finding with a fix. If your worry is the server, use Nikto; if it is the site on top of it, start with ${APP_NAME}.`,
    rows: [
      {
        feature: "Licensing",
        vulnradar: VR.licensing,
        them: "Open source under the GPL v3. Its test database files are not GPL and ship only inside the official package.",
      },
      {
        feature: "Hosting",
        vulnradar: VR.hosting,
        them: "You run it: a Perl script on your own machine.",
      },
      {
        feature: "Pricing model",
        vulnradar: VR.pricing,
        them: "Free to download and run. Its licensing page sets the terms for commercial use.",
      },
      {
        feature: "Focus",
        vulnradar: "Web and application-layer checks on a URL.",
        them: "The web server: dangerous and default files, outdated software, misconfiguration.",
      },
      {
        feature: "Getting started",
        vulnradar: VR.onboarding,
        them: "Install Perl and Nikto, then run it against a host from the command line.",
      },
      credentialsRow(
        "It runs on your own machine, so anything you pass it stays there. See its wiki for which authentication options it offers.",
      ),
      reportsRow(
        "CSV, JSON, HTML, SQL, text and XML output. No compliance mapping is described in its documentation.",
      ),
    ],
    differentiators: [
      "Findings come with the risk and fix steps, not just the line that matched.",
      "Covers cookies, security headers, TLS and client-side code in the same scan, not only the server.",
      "A hosted dashboard with history and scan-to-scan diffs, so a fix is visible as a fix.",
      "SARIF output for GitHub code scanning, on the free tier.",
    ],
    faq: [
      {
        question: `Is ${APP_NAME} a Nikto alternative?`,
        answer: `For checking a website, largely yes: it covers server exposure like leftover files and version disclosure, and it also covers headers, cookies, TLS and the page itself, with a fix for each finding. Nikto stays useful when you want a plain command-line scan of a server you control, with no account and no hosted service involved.`,
      },
      {
        question: `Can ${APP_NAME} run inside my own network like Nikto?`,
        answer: `Yes. It is self-hostable and has a REST API, so a scan can run entirely on your infrastructure. It is a heavier thing to stand up than a single Perl script, which is a fair reason to pick Nikto for a one-off.`,
      },
    ],
    docs: [
      { label: "Nikto wiki", url: "https://github.com/sullo/nikto/wiki" },
      { label: "Nikto on GitHub", url: "https://github.com/sullo/nikto" },
      { label: "Nikto licensing", url: "https://cirt.net/Nikto-Licensing" },
    ],
  },
  {
    slug: "mdn-observatory",
    name: "MDN HTTP Observatory",
    category: "Free security header grader",
    summary:
      "The HTTP Observatory, run by Mozilla and hosted on MDN, is a free service that checks one host's security-relevant HTTP headers and returns a letter grade, a numeric score and the counts of tests passed and failed. Its backend is open source under MPL-2.0, and it can be used from the web page, from a command line, or through its API.",
    positioning: `The Observatory is the right tool when the only question is whether your security headers are set properly: it does that one job well, it is free, and the grade is easy to share. ${APP_NAME} checks the same header family as one part of a larger scan, then goes on to cookies, TLS, exposed files, DNS and email records, and client-side code, with a fix for each finding. Use the Observatory for a quick header grade and ${APP_NAME} when you want the rest.`,
    rows: [
      {
        feature: "Licensing",
        vulnradar: VR.licensing,
        them: "Backend open source under MPL-2.0.",
      },
      {
        feature: "Hosting",
        vulnradar: VR.hosting,
        them: "Hosted by MDN. The backend can also be run on your own infrastructure.",
      },
      {
        feature: "Pricing model",
        vulnradar: VR.pricing,
        them: "Free.",
      },
      {
        feature: "Scope",
        vulnradar: "The whole page and its responses, not only headers.",
        them: "Security headers and related behavior such as the HTTP to HTTPS redirect. Its FAQ says it does not test for outdated software or SQL injection.",
      },
      {
        feature: "Getting started",
        vulnradar: VR.onboarding,
        them: "Enter a host name. A command-line client and an API are also available.",
      },
      credentialsRow(
        "It checks a public host's response headers, so there is no login to hand over.",
      ),
      reportsRow(
        "A grade, a score and per-test results, available as JSON from its API.",
      ),
    ],
    differentiators: [
      "Header checks are one category of many, so a clean header grade is not mistaken for a clean site.",
      "Cookies, TLS, DNS, email and exposed-file checks run in the same scan.",
      "Most failed checks link to a page with the fix and a copyable snippet.",
      "Scheduled rescans, webhooks and history, so a header that regresses gets noticed.",
    ],
    faq: [
      {
        question: `Is ${APP_NAME} a replacement for the HTTP Observatory?`,
        answer: `For header checking, ${APP_NAME} covers the same ground and then keeps going. The Observatory is still the simplest option if all you want is its grade for one host, and its own FAQ is clear that a top grade does not mean a site is secure, because many issues are outside what it tests.`,
      },
      {
        question: `Does ${APP_NAME} give a full TLS report?`,
        answer: `It checks the certificate and TLS setup as part of a scan and reports what it finds. If you need a protocol-by-protocol TLS report, use a tester built for that alongside it.`,
      },
    ],
    docs: [
      {
        label: "HTTP Observatory FAQ",
        url: "https://developer.mozilla.org/en-US/observatory/docs/faq",
      },
      {
        label: "HTTP Observatory backend on GitHub",
        url: "https://github.com/mdn/mdn-http-observatory",
      },
    ],
  },
];

/**
 * Every vendor on these pages shipped an agentic AI pentest product in 2026,
 * priced far under a human engagement, so "why not just buy one of those" is
 * now a live objection on each of these comparisons and the site answered it
 * nowhere (AUDIT-014#comp-17). The position is deliberate rather than a gap:
 * an agentic pentest needs unattended exploitation of a live target, which
 * this product structurally refuses (active probes are opt-in and gated on
 * verified domain ownership), and a model in the detection path would cost
 * the reproducibility that makes the CI gate and the scan-to-scan diff mean
 * anything. Determinism only differentiates if you say what it is against,
 * so this is stated once and appended to every comparison page.
 *
 * Exported because the landing FAQ needs the same answer. It was only on
 * the comparison pages, which are the pages a reader reaches after they
 * have already named a competitor - the objection arrives earlier than
 * that. Exported rather than retyped: a second copy of a positioning
 * statement drifts the same way a second copy of a constant does, and this
 * one makes a claim about what the product structurally will not do.
 */
export const AGENTIC_PENTEST_FAQ = {
  question: `Does ${APP_NAME} do AI pentesting?`,
  answer: `No, on purpose. URL scans are deterministic: the same URL produces the same finding IDs every run, which is what lets you fail a build on a specific ID and diff Tuesday's scan against Friday's. On URL scans a model is used to triage and explain findings, never to decide whether one exists. The one place a model does decide is the optional AI code review on GitHub repo scans, and those findings are labelled "AI code review" with a confidence score. Active probing, where ${APP_NAME} does send real payloads, is opt-in and only runs against domains you have proven you own. If you want an agent that autonomously exploits a live target and writes the report, that is a different product and this is not trying to be it.`,
};

const ALTERNATIVES: Alternative[] = COMPETITORS.map((alt) => ({
  ...alt,
  faq: [...alt.faq, AGENTIC_PENTEST_FAQ],
}));

const BY_SLUG = new Map(ALTERNATIVES.map((a) => [a.slug, a]));

export function getAlternative(slug: string): Alternative | undefined {
  return BY_SLUG.get(slug);
}

export function getAllAlternatives(): Alternative[] {
  return ALTERNATIVES;
}
