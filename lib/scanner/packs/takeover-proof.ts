import type { CheckHit } from "../check-types";
import type {
  DnsPackCheck,
  DnsPackContext,
  CheckPack,
  PackCheckMeta,
} from "./types";

/**
 * Check pack: proven subdomain takeover.
 *
 * A host whose CNAME points at a service that hands out names to whoever asks,
 * where the service itself says the name is unclaimed. Two signals are needed
 * and neither is enough alone:
 *
 *   1. a name in the host's CNAME chain sits on the service's own domain, and
 *   2. either the host's own response carries that service's unclaimed text
 *      (the service is answering for a name nobody owns), or the target does
 *      not exist at all on a service where any free name can be registered.
 *
 * Nothing is claimed or requested here: the response is the one the scan
 * already fetched and the lookups go through the pack's own budget. The
 * fingerprints are each service's own error text, written from what the
 * service serves, so a page that merely quotes the sentence (no CNAME) and a
 * live site on the same CNAME (no sentence) both stay quiet.
 *
 * The weaker signals stay where they are and share the dedupe group: the
 * "Dangling CNAME Record" async check (any target that does not resolve) and
 * subdomain-takeover-fingerprint (the text alone, no CNAME).
 */

/** A real unclaimed page is the service's whole answer, a few KB at most. */
const UNCLAIMED_BODY_MAX_CHARS = 30_000;

const GROUP = "subdomain-takeover";

const WSTG =
  "https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/02-Configuration_and_Deployment_Management_Testing/10-Test_for_Subdomain_Takeover";
const CAN_I_TAKE_OVER = "https://github.com/EdOverflow/can-i-take-over-xyz";

interface Service {
  name: string;
  /** A name in the CNAME chain on the service's own domain. */
  target: RegExp;
  /** The service's own text for a name nobody has claimed. */
  unclaimed?: RegExp;
  /** The target not existing is itself the proof: any free name can be registered. */
  nxdomain?: boolean;
  /** What claiming looks like, in one clause. */
  claim: string;
  /** What the owner does to be safe, in one clause. */
  keep: string;
  /** A CNAME target of the kind the service hands out. */
  exampleTarget: string;
  /** How this differs from the weaker checks already in the engine, when one overlaps. */
  differs?: string;
  references: string[];
}

export const SERVICES = {
  githubPages: {
    name: "GitHub Pages",
    target: /(?:^|\.)github\.io$/,
    unclaimed: /There isn['’]t a GitHub Pages site here\.?/i,
    claim:
      "creating a repository with a Pages site and adding the hostname as its custom domain",
    keep: "add the custom domain to the repository's Pages settings and verify it",
    exampleTarget: "yourorg.github.io",
    differs:
      "subdomain-takeover-fingerprint reads the same sentence on any page and cannot tell a takeover from an article quoting it; this check also needs the CNAME to point at github.io.",
    references: [
      "https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages",
      "https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site",
    ],
  },
  heroku: {
    name: "Heroku",
    target: /(?:^|\.)(?:herokuapp\.com|herokudns\.com|herokussl\.com)$/,
    unclaimed: /\bNo such app\b/i,
    claim: "creating an app and adding the hostname as one of its domains",
    keep: "add the domain to the app with heroku domains:add and point the CNAME at the DNS target it prints",
    exampleTarget: "yourapp-1234abcd.herokudns.com",
    differs:
      "subdomain-takeover-fingerprint reads the text alone; this check also needs the CNAME to point at a Heroku domain.",
    references: ["https://devcenter.heroku.com/articles/custom-domains"],
  },
  s3: {
    name: "Amazon S3",
    target: /\.s3[.-][a-z0-9.-]{0,60}amazonaws\.com$/,
    unclaimed: /\bNoSuchBucket\b/,
    claim:
      "creating a bucket named exactly like the hostname in any AWS account",
    keep: "keep the bucket in your account until the CNAME is gone",
    exampleTarget: "app.example.com.s3-website-us-east-1.amazonaws.com",
    references: [
      "https://docs.aws.amazon.com/AmazonS3/latest/userguide/WebsiteHosting.html",
      "https://docs.aws.amazon.com/AmazonS3/latest/API/ErrorResponses.html",
    ],
  },
  elasticBeanstalk: {
    name: "AWS Elastic Beanstalk",
    target: /(?:^|\.)elasticbeanstalk\.com$/,
    nxdomain: true,
    claim: "creating an environment in that region with the same CNAME prefix",
    keep: "keep the environment, or delete the CNAME before you terminate it",
    exampleTarget: "yourenv.eu-west-1.elasticbeanstalk.com",
    references: [
      "https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/customdomains.html",
      CAN_I_TAKE_OVER,
    ],
  },
  azureCloudApp: {
    name: "Azure cloudapp",
    target: /(?:^|\.)cloudapp\.(?:net|azure\.com)$/,
    nxdomain: true,
    claim:
      "creating a cloud service or a public IP with the same DNS name label",
    keep: "delete the CNAME before you delete the resource it points at",
    exampleTarget: "yourname.westeurope.cloudapp.azure.com",
    references: [
      "https://learn.microsoft.com/en-us/azure/security/fundamentals/subdomain-takeover",
      "https://learn.microsoft.com/en-us/azure/cloud-services/cloud-services-custom-domain-name-portal",
    ],
  },
  azureTrafficManager: {
    name: "Azure Traffic Manager",
    target: /(?:^|\.)trafficmanager\.net$/,
    nxdomain: true,
    claim: "creating a Traffic Manager profile with the same DNS name",
    keep: "delete the CNAME before you delete the profile it points at",
    exampleTarget: "yourprofile.trafficmanager.net",
    references: [
      "https://learn.microsoft.com/en-us/azure/security/fundamentals/subdomain-takeover",
      "https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-point-internet-domain",
    ],
  },
  shopify: {
    name: "Shopify",
    target: /(?:^|\.)(?:myshopify\.com|shopify\.com)$/,
    unclaimed: /Sorry, this shop is currently unavailable\.?/i,
    claim: "adding the hostname as a domain on a new store",
    keep: "connect the domain in the store's admin before you point DNS at Shopify",
    exampleTarget: "shops.myshopify.com",
    differs:
      "subdomain-takeover-fingerprint reads the text alone; this check also needs the CNAME to point at Shopify.",
    references: [
      "https://help.shopify.com/en/manual/domains/add-a-domain/connecting-domains/connect-domain-manual",
      CAN_I_TAKE_OVER,
    ],
  },
  fastly: {
    name: "Fastly",
    target: /(?:^|\.)fastly\.net$/,
    unclaimed: /Fastly error: unknown domain/i,
    claim: "adding the hostname as a domain on a new service",
    keep: "keep the domain on a Fastly service until the CNAME is gone",
    exampleTarget: "yourorg.map.fastly.net",
    differs:
      "subdomain-takeover-fingerprint reads the text alone; this check also needs the CNAME to point at Fastly.",
    references: ["https://docs.fastly.com/en/guides/working-with-domains"],
  },
  pantheon: {
    name: "Pantheon",
    target: /(?:^|\.)(?:pantheonsite\.io|gotpantheon\.com)$/,
    unclaimed: /The gods are wise, but do not know of the site which you seek/i,
    claim: "adding the hostname as a domain on a new site",
    keep: "keep the domain on a Pantheon site until the CNAME is gone",
    exampleTarget: "live-yoursite.pantheonsite.io",
    differs:
      "subdomain-takeover-fingerprint reads the text alone; this check also needs the CNAME to point at Pantheon.",
    references: ["https://docs.pantheon.io/guides/domains"],
  },
  surge: {
    name: "Surge",
    target: /(?:^|\.)surge\.sh$/,
    unclaimed: /\bproject not found\b/i,
    claim: "publishing a project to the hostname",
    keep: "keep a published project on the domain until the CNAME is gone",
    exampleTarget: "na-west1.surge.sh",
    references: [
      "https://surge.sh/help/adding-a-custom-domain",
      CAN_I_TAKE_OVER,
    ],
  },
  bitbucket: {
    name: "Bitbucket Cloud",
    target: /(?:^|\.)bitbucket\.io$/,
    unclaimed: /\bRepository not found\b/i,
    claim:
      "creating a repository with the matching name in a workspace of the same name",
    keep: "keep the repository and its workspace until the CNAME is gone",
    exampleTarget: "yourworkspace.bitbucket.io",
    references: [
      "https://support.atlassian.com/bitbucket-cloud/docs/publishing-a-website-on-bitbucket-cloud/",
      CAN_I_TAKE_OVER,
    ],
  },
  readTheDocs: {
    name: "Read the Docs",
    target: /(?:^|\.)readthedocs\.(?:io|org)$/,
    unclaimed:
      /The link you have followed or the URL that you entered does not exist/i,
    claim: "adding the hostname as a custom domain on a new project",
    keep: "keep the custom domain on a project until the CNAME is gone",
    exampleTarget: "yourproject.readthedocs.io",
    references: ["https://docs.readthedocs.io/en/stable/custom-domains.html"],
  },
  helpScout: {
    name: "Help Scout Docs",
    target: /(?:^|\.)helpscoutdocs\.com$/,
    unclaimed: /No settings were found for this company/i,
    claim: "creating a Docs site and adding the hostname as its custom domain",
    keep: "keep the custom domain on a Docs site until the CNAME is gone",
    exampleTarget: "yourcompany.helpscoutdocs.com",
    references: [CAN_I_TAKE_OVER],
  },
  zendesk: {
    name: "Zendesk",
    target: /(?:^|\.)zendesk\.com$/,
    unclaimed: /Help Center Closed|this help center no longer exists/i,
    claim:
      "creating an account with the same subdomain and mapping the hostname",
    keep: "keep the account, or delete the CNAME before you close it",
    exampleTarget: "yourcompany.zendesk.com",
    references: [CAN_I_TAKE_OVER],
  },
  tumblr: {
    name: "Tumblr",
    target: /(?:^|\.)tumblr\.com$/,
    unclaimed:
      /Whatever you were looking for doesn['’]t currently exist at this address/i,
    claim: "creating a blog and setting the hostname as its custom domain",
    keep: "keep the custom domain on a blog until the CNAME is gone",
    exampleTarget: "domains.tumblr.com",
    references: [CAN_I_TAKE_OVER],
  },
  wordpressCom: {
    name: "WordPress.com",
    target: /(?:^|\.)wordpress\.com$/,
    unclaimed: /Do you want to register [^<\s]{1,253}\.wordpress\.com\?/i,
    claim: "registering the hostname as a site address or mapped domain",
    keep: "keep the domain mapped to a site until the CNAME is gone",
    exampleTarget: "yourblog.wordpress.com",
    references: [
      "https://wordpress.com/support/domains/map-existing-domain/",
      CAN_I_TAKE_OVER,
    ],
  },
} satisfies Record<string, Service>;

type NamedService = Pick<Service, "name" | "target" | "unclaimed"> & {
  /** A page that is missing on a live site says the same: read only at "/". */
  atRoot?: boolean;
};

/** Smaller services, each with the text can-i-take-over-xyz lists for it. */
export const OTHER_SERVICES: readonly NamedService[] = [
  {
    name: "Ghost",
    target: /(?:^|\.)ghost\.io$/,
    unclaimed: /Failed to resolve DNS path for this host/i,
  },
  {
    name: "ReadMe",
    target: /(?:^|\.)readme(?:ssl\.com|\.io)$/,
    unclaimed:
      /The creators of this project are still working on making everything perfect/i,
  },
  {
    name: "YouTrack",
    target: /(?:^|\.)(?:youtrack\.cloud|myjetbrains\.com)$/,
    unclaimed: /is not a registered InCloud YouTrack/i,
  },
  {
    name: "Canny",
    target: /(?:^|\.)canny\.io$/,
    unclaimed: /There is no such company\. Did you enter the right URL/i,
  },
  {
    name: "Uberflip",
    target: /(?:^|\.)uberflip\.com$/,
    unclaimed: /The URL you['’]ve accessed does not provide a hub/i,
  },
  {
    name: "Pingdom",
    target: /(?:^|\.)pingdom\.com$/,
    unclaimed: /Sorry, couldn['’]t find the status page/i,
  },
  {
    name: "SurveySparrow",
    target: /(?:^|\.)surveysparrow\.com$/,
    unclaimed: /\bAccount not found\b/i,
  },
  {
    name: "Hatena Blog",
    target: /(?:^|\.)hatenablog\.com$/,
    unclaimed: /404 Blog is not found/i,
  },
  {
    name: "Worksites",
    target: /(?:^|\.)worksites\.net$/,
    unclaimed:
      /the website you(?:['’]|&rsquo;)re looking for doesn(?:['’]|&rsquo;)t exist/i,
  },
  {
    name: "UptimeRobot",
    target: /(?:^|\.)stats\.uptimerobot\.com$/,
    unclaimed: /\bpage not found\b/i,
    atRoot: true,
  },
  {
    name: "Strikingly",
    target: /(?:^|\.)strikinglydns\.com$/,
    unclaimed: /\bpage not found\b/i,
    atRoot: true,
  },
  {
    name: "Helpjuice",
    target: /(?:^|\.)helpjuice\.com$/,
    unclaimed: /We could not find what you['’]re looking for/i,
    atRoot: true,
  },
  {
    name: "Anima",
    target: /(?:^|\.)animaapp\.io$/,
    unclaimed: /The page you were looking for does not exist/i,
    atRoot: true,
  },
  {
    name: "Gemfury",
    target: /(?:^|\.)furyns\.com$/,
    unclaimed: /404: This page could not be found/i,
    atRoot: true,
  },
  {
    name: "Agile CRM",
    target: /(?:^|\.)agilecrm\.com$/,
    unclaimed: /Sorry, this page is no longer available/i,
    atRoot: true,
  },
];

const OTHER: Service = {
  name: "the service",
  target: /$^/,
  unclaimed: /$^/,
  claim: "opening an account there and adding the hostname to it",
  keep: "keep the hostname connected to your account there until the CNAME is gone",
  exampleTarget: "yourorg.ghost.io",
  references: [CAN_I_TAKE_OVER],
};

/** Shared by the checks and the test, so the test can walk every service. */
export const SERVICE_LIST: readonly Service[] = Object.values(SERVICES);

function metaFor(s: Service): Omit<PackCheckMeta, "id"> {
  const byMessage = s.unclaimed !== undefined;
  const seen = byMessage
    ? `${s.name} answered for the name with its own text for an unclaimed one`
    : `the ${s.name} name the CNAME points at does not exist`;
  return {
    title: `Subdomain Takeover: Unclaimed ${s.name} Name`,
    category: "dns",
    severity: "high",
    description: `The host's CNAME points at ${s.name}, and ${seen}. Whoever claims that name controls what this hostname serves.`,
    riskImpact: `Whoever takes the name over (${s.claim}) serves their own pages from your hostname: phishing on your domain, cookies set for the parent domain, and a trusted origin for your CSP and CORS allow lists.`,
    explanation: [
      `The hostname is a CNAME for a name on ${s.name}'s own domain, and ${seen}. The DNS record outlived whatever it pointed at, so the name is free for anyone to take (${s.claim}).`,
      byMessage
        ? `The class is observed: ${s.name} itself says nobody owns the name. Nothing was claimed to test it. The severity is high because the only step left is the one an attacker takes.`
        : `The class is inferred: the name not existing is read from DNS, and ${s.name} lets anyone register a free name, but nothing was claimed to test it. The severity is still high, because a claimed name is a full takeover, and the lower confidence is where that gap shows.`,
      s.differs ??
        (byMessage
          ? "The Dangling CNAME Record check only sees a target that does not resolve; this one reads the service's own answer for a target that does."
          : "The Dangling CNAME Record check reports any target that does not resolve, at medium; this one names a service whose free names anyone can register."),
    ].join(" "),
    fixSteps: [
      `Remove the CNAME record if nothing should be served from this hostname.`,
      `If the site is still wanted, ${s.keep}, then check that the hostname loads your content.`,
      "Delete the DNS record before you delete what it points at, never after.",
      "List every CNAME in your zones and compare each target with a resource you own, on a schedule.",
    ],
    codeExamples: [
      {
        label: "See where the hostname points",
        language: "bash",
        code: `dig +short CNAME app.example.com\n# ${s.exampleTarget}.   <- a name on ${s.name}\ncurl -sI https://app.example.com | head -1`,
      },
      {
        label: "Remove the record",
        language: "text",
        code: `; zone file for example.com\n; app  300  IN  CNAME  ${s.exampleTarget}.   <- delete this line`,
      },
    ],
    references: [...s.references, WSTG],
    cwe: "CWE-284",
    owasp: "A05:2021",
    seoDescription: `Finds a CNAME to ${s.name} where the name is unclaimed, so anyone can take over the subdomain. What it means and how to fix it.`,
    evidenceClass: byMessage ? "observed" : "inferred",
    evidenceNote: byMessage
      ? `The host's CNAME points at ${s.name} and ${s.name}'s own response says the name is unclaimed. Claiming it was not tried.`
      : `The host's CNAME points at ${s.name} and the target name does not exist in DNS. Claiming it was not tried.`,
    ...(byMessage
      ? { confidence: 90, tier: "exploitable" as const }
      : { confidence: 70, tier: "hardening" as const }),
    dedupeGroup: GROUP,
  };
}

/** The first name of the chain on the service's domain, and whether it ends the chain. */
function targetOf(
  ctx: DnsPackContext,
  s: Pick<Service, "target">,
): { name: string; last: boolean } | null {
  const at = ctx.cnameChain.findIndex((n) => s.target.test(n));
  return at === -1
    ? null
    : { name: ctx.cnameChain[at]!, last: at === ctx.cnameChain.length - 1 };
}

async function detect(
  ctx: DnsPackContext,
  s: NamedService & Pick<Service, "nxdomain">,
): Promise<CheckHit | null> {
  if (s.atRoot && ctx.path !== "/") return null;
  const target = targetOf(ctx, s);
  if (!target) return null;

  const main = ctx.mainResponse;
  if (
    s.unclaimed &&
    main &&
    main.status >= 400 &&
    main.body.length <= UNCLAIMED_BODY_MAX_CHARS
  ) {
    const text = s.unclaimed.exec(main.body)?.[0];
    if (text)
      return {
        evidence: `${ctx.hostname} is a CNAME for ${target.name} (${s.name}) and answered ${main.status} with "${text}", the text ${s.name} serves for a name nobody has claimed.`,
        excerpts: [{ label: `${s.name} response`, value: text }],
      };
  }

  if (s.nxdomain && target.last) {
    const answer = await ctx.resolve(target.name, "a");
    if ("error" in answer && answer.error === "ENOTFOUND")
      return {
        evidence: `${ctx.hostname} is a CNAME for ${target.name} (${s.name}), and that name does not exist in DNS (NXDOMAIN), so anyone can register it on ${s.name}.`,
        excerpts: [
          { label: "DNS answer", value: `${target.name} A: NXDOMAIN` },
        ],
      };
  }
  return null;
}

/** One check per service. Each writes its id as a literal: the check count reads it there. */
const check = (s: Service) => ({
  ...metaFor(s),
  run: (ctx: DnsPackContext) => detect(ctx, s),
});

export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [
    { ...check(SERVICES.githubPages), id: "takeover-github-pages" },
    { ...check(SERVICES.heroku), id: "takeover-heroku" },
    { ...check(SERVICES.s3), id: "takeover-s3-bucket" },
    { ...check(SERVICES.elasticBeanstalk), id: "takeover-elastic-beanstalk" },
    { ...check(SERVICES.azureCloudApp), id: "takeover-azure-cloudapp" },
    {
      ...check(SERVICES.azureTrafficManager),
      id: "takeover-azure-traffic-manager",
    },
    { ...check(SERVICES.shopify), id: "takeover-shopify" },
    { ...check(SERVICES.fastly), id: "takeover-fastly" },
    { ...check(SERVICES.pantheon), id: "takeover-pantheon" },
    { ...check(SERVICES.surge), id: "takeover-surge" },
    { ...check(SERVICES.bitbucket), id: "takeover-bitbucket" },
    { ...check(SERVICES.readTheDocs), id: "takeover-read-the-docs" },
    { ...check(SERVICES.helpScout), id: "takeover-help-scout" },
    { ...check(SERVICES.zendesk), id: "takeover-zendesk" },
    { ...check(SERVICES.tumblr), id: "takeover-tumblr" },
    { ...check(SERVICES.wordpressCom), id: "takeover-wordpress-com" },
    {
      ...metaFor(OTHER),
      id: "takeover-other-service",
      title: "Subdomain Takeover: Unclaimed Name at a Hosted Service",
      description:
        "The host's CNAME points at a service such as Ghost, ReadMe or Canny, which says nobody owns this name. Whoever claims it controls the hostname.",
      seoDescription:
        "Finds a CNAME to Ghost, ReadMe, Canny and other services where the name is unclaimed, so anyone can take over the subdomain.",
      async run(ctx) {
        for (const s of OTHER_SERVICES) {
          const hit = await detect(ctx, s);
          if (hit) return hit;
        }
        return null;
      },
    },
  ] satisfies readonly DnsPackCheck[],
  pathProbes: [],
  referenced: [],
};
