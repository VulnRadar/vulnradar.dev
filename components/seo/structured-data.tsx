import { EXACT_CHECK_CATEGORY_COUNT } from "@/lib/config/check-stats.generated";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { DOCS_LAST_MODIFIED } from "@/lib/docs/last-modified.generated";
import {
  APP_NAME,
  APP_REPO,
  APP_URL,
  APP_DESCRIPTION,
  APP_VERSION,
  SEO_TAGLINE,
  SEO_GITHUB_URL,
  SEO_LANGUAGE,
  SEO_ORG_FOUNDING_YEAR,
  SEO_LICENSE,
  SOCIAL_PROFILE_URLS,
  TOTAL_CHECKS_LABEL,
  CHROME_WEB_STORE_URL,
  LEGAL_ENTITY,
} from "@/lib/config/constants";
import { supportEmail } from "@/lib/config/support-email";

/**
 * JSON-LD structured data.
 *
 * Only types that still do something. Google retired FAQ rich results for
 * every site on 2026-05-07 and HowTo in 2023, and the sitelinks search box in
 * 2024, so FAQPage and HowTo blocks were six extra scripts on every check page
 * that earned nothing; the FAQs themselves are still on the page as text. What
 * is left: Organization (who publishes the site), WebSite (the site name, on
 * the home page only, where Google reads it), SoftwareApplication (the
 * product, and the browser extension as an app of its own), breadcrumb trails
 * (desktop results), TechArticle for reference pages, and a plain page node for
 * pages that have no other markup naming them.
 *
 * Everything is derived from lib/config so a self-hosted deployment does not
 * publish our name, repo, or contact details.
 */

/**
 * Escapes the characters that let a JSON string terminate the surrounding
 * <script> block. `JSON.stringify` leaves `<` intact, so a value containing
 * `</script>` would close the tag early and inject markup into the page.
 *
 * Today every value here comes from lib/config rather than user input, so
 * this is defence in depth. It stays because the cost is one replace and the
 * failure mode if a future caller passes through user data is stored XSS.
 */
function safeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

function JsonLd({
  data,
  nonce,
}: {
  data: Record<string, unknown>;
  nonce?: string;
}) {
  return (
    <script
      type="application/ld+json"
      nonce={nonce}
      dangerouslySetInnerHTML={{ __html: safeJsonLd(data) }}
    />
  );
}

const ORGANIZATION_ID = `${APP_URL}/#organization`;
const WEBSITE_ID = `${APP_URL}/#website`;
const SOFTWARE_ID = `${APP_URL}/#software`;
const SOURCE_ID = `${APP_URL}/#source`;
const EXTENSION_ID = `${APP_URL}/#extension`;
const HOME_URL = `${APP_URL}/`;
const ORGANIZATION_REF = {
  "@type": "Organization",
  "@id": ORGANIZATION_ID,
  name: APP_NAME,
  url: HOME_URL,
};
/** Drawn by scripts/assets/build-brand-kit.mjs from public/favicon.svg. */
const ORGANIZATION_LOGO = { url: `${APP_URL}/icon-512.png`, size: 512 };

/**
 * Organization, on every page, so the @id that TechArticle and
 * SoftwareApplication point at as their publisher always resolves on the page
 * that references it.
 */
export function OrganizationStructuredData({ nonce }: { nonce?: string }) {
  // sameAs asserts that each profile IS this organisation, so only accounts
  // confirmed to be VulnRadar's are listed: the GitHub organisation, the
  // repository, and the social profiles the config marks as identity (not the
  // RSS feed, and not a platform whose account nobody has confirmed). A store
  // listing describes a product rather than the organisation, so the browser
  // extension's lives on its own node (ExtensionStructuredData). The Set guards
  // against a deployment pointing two of these at the same URL.
  const sameAs = [
    ...new Set(
      [
        // Another project on GitHub is also called VulnRadar, and search
        // engines picked it as ours. Both URLs here, plus
        // SourceCodeStructuredData on the home page, state which one is.
        `https://github.com/${APP_REPO.split("/")[0]}`,
        SEO_GITHUB_URL,
        ...SOCIAL_PROFILE_URLS,
      ].filter(Boolean),
    ),
  ];

  return (
    <JsonLd
      nonce={nonce}
      data={{
        "@context": "https://schema.org",
        "@type": "Organization",
        "@id": ORGANIZATION_ID,
        name: APP_NAME,
        // Who operates this deployment, once its owner has said so.
        ...(LEGAL_ENTITY.name ? { legalName: LEGAL_ENTITY.name } : {}),
        // The bare domain, the same alternate name WebSite carries, which is
        // what Google's Organization guidance asks for.
        alternateName: [new URL(APP_URL).host],
        url: HOME_URL,
        // A raster logo at least 112px square is what Google accepts here,
        // so not /favicon.svg. The PNG is the same round mark on the same
        // transparent square, drawn at 512px.
        logo: {
          "@type": "ImageObject",
          url: ORGANIZATION_LOGO.url,
          width: ORGANIZATION_LOGO.size,
          height: ORGANIZATION_LOGO.size,
        },
        description: APP_DESCRIPTION,
        ...(SEO_ORG_FOUNDING_YEAR
          ? { foundingDate: SEO_ORG_FOUNDING_YEAR }
          : {}),
        ...(sameAs.length ? { sameAs } : {}),
        contactPoint: {
          "@type": "ContactPoint",
          email: supportEmail(),
          contactType: "customer support",
          availableLanguage: SEO_LANGUAGE,
        },
      }}
    />
  );
}

/**
 * WebSite, on the home page only. This is where Google takes the site name
 * shown above a result, and its documentation is explicit that it reads the
 * markup from the home page and nowhere else. The alternate name is the bare
 * domain, which is the fallback Google itself suggests when it does not pick
 * the preferred name.
 */
export function WebSiteStructuredData({ nonce }: { nonce?: string }) {
  return (
    <JsonLd
      nonce={nonce}
      data={{
        "@context": "https://schema.org",
        "@type": "WebSite",
        "@id": WEBSITE_ID,
        name: APP_NAME,
        alternateName: [new URL(APP_URL).host],
        url: HOME_URL,
        description: APP_DESCRIPTION,
        publisher: { "@id": ORGANIZATION_ID },
        inLanguage: SEO_LANGUAGE,
      }}
    />
  );
}

interface SoftwareOffer {
  name: string;
  priceInCents: number;
}

/**
 * SoftwareApplication. Google's software rich result also needs a rating or a
 * review, and this site has neither and will not invent one, so this does not
 * earn the rich result on its own. It still states what the product is, that
 * it is free to use, and what each paid plan costs, which is what answer
 * engines read it for.
 */
export function SoftwareStructuredData({
  offers = [],
  nonce,
}: {
  offers?: SoftwareOffer[];
  nonce?: string;
}) {
  return (
    <JsonLd
      nonce={nonce}
      data={{
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "@id": SOFTWARE_ID,
        name: APP_NAME,
        applicationCategory: "SecurityApplication",
        applicationSubCategory: SEO_TAGLINE,
        operatingSystem: "Any",
        url: HOME_URL,
        description: APP_DESCRIPTION,
        softwareVersion: APP_VERSION,
        license: SEO_LICENSE,
        isAccessibleForFree: true,
        publisher: { "@id": ORGANIZATION_ID },
        featureList: [
          `${TOTAL_CHECKS_LABEL} security checks across ${EXACT_CHECK_CATEGORY_COUNT} categories`,
          "Active injection testing: SQL injection, reflected XSS, SSTI, OS command injection, open redirect",
          "Security header, CSP and cookie analysis",
          "TLS and certificate inspection",
          "DNS and email record validation (SPF, DMARC, DKIM, DNSSEC)",
          "Exposed secret detection (AWS, Stripe, GitHub, OpenAI keys)",
          "Supply-chain and client-side risk detection",
          "AI-generated code vulnerability checks",
          "Scheduled and bulk scanning",
          "REST API and webhooks",
        ],
        // The free tier first: true on every deployment, billing or not
        // (with billing off, every account gets everything for nothing).
        offers: [{ name: "Free", priceInCents: 0 }, ...offers].map((o) => {
          const price = (o.priceInCents / 100).toFixed(2);
          return {
            "@type": "Offer",
            name: o.name,
            price,
            priceCurrency: "USD",
            availability: "https://schema.org/InStock",
            // Plan.priceInCents is the monthly price, and a bare price reads
            // as a one-off, so a paid offer says per month. Free is free.
            ...(o.priceInCents > 0
              ? {
                  priceSpecification: {
                    "@type": "UnitPriceSpecification",
                    price,
                    priceCurrency: "USD",
                    referenceQuantity: {
                      "@type": "QuantitativeValue",
                      value: 1,
                      unitCode: "MON",
                    },
                  },
                }
              : {}),
          };
        }),
      }}
    />
  );
}

/**
 * The browser extension, as an app of its own on /docs/extension. Its store
 * listing is the product page that sameAs would otherwise have taken from the
 * Organization, and "Website Scanner" is the name both stores carry. Nothing
 * is rendered where no Chrome listing is configured. The Firefox listing stays
 * an install link on the page until it is confirmed to be this project's. No
 * rating or review: there is none.
 */
export function ExtensionStructuredData({ nonce }: { nonce?: string }) {
  if (!CHROME_WEB_STORE_URL) return null;
  return (
    <JsonLd
      nonce={nonce}
      data={{
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "@id": EXTENSION_ID,
        name: `${APP_NAME} Website Scanner`,
        applicationCategory: "BrowserApplication",
        operatingSystem: "Chrome, Firefox",
        isAccessibleForFree: true,
        offers: {
          "@type": "Offer",
          price: "0.00",
          priceCurrency: "USD",
        },
        url: `${APP_URL}/docs/extension`,
        publisher: { "@id": ORGANIZATION_ID },
        installUrl: CHROME_WEB_STORE_URL,
        sameAs: CHROME_WEB_STORE_URL,
      }}
    />
  );
}

/**
 * The page's own node, for a page that has no other JSON-LD naming it. The
 * site check wants a value equal to the page's URL, and the name and
 * description are the strings the page passes to pageMetadata so the two
 * cannot drift. No isPartOf: the WebSite node is on the home page only, and a
 * bare reference has to resolve on the page that makes it.
 */
export function WebPageStructuredData({
  type = "WebPage",
  path,
  name,
  description,
  nonce,
}: {
  type?: "WebPage" | "ContactPage" | "CollectionPage";
  path: string;
  name: string;
  description: string;
  nonce?: string;
}) {
  const url = `${APP_URL}${path}`;
  return (
    <JsonLd
      nonce={nonce}
      data={{
        "@context": "https://schema.org",
        "@type": type,
        "@id": `${url}#webpage`,
        url,
        name,
        description,
        inLanguage: SEO_LANGUAGE,
        publisher: { "@id": ORGANIZATION_ID },
      }}
    />
  );
}

/**
 * SoftwareSourceCode, on the home page: the statement that this product's
 * source is that repository. Search engines matched "VulnRadar on GitHub" to
 * an unrelated project with the same name; a link alone says the two are
 * related, codeRepository plus targetProduct says what the relation is.
 */
export function SourceCodeStructuredData({ nonce }: { nonce?: string }) {
  return (
    <JsonLd
      nonce={nonce}
      data={{
        "@context": "https://schema.org",
        "@type": "SoftwareSourceCode",
        "@id": SOURCE_ID,
        name: APP_NAME,
        description: APP_DESCRIPTION,
        codeRepository: SEO_GITHUB_URL,
        url: SEO_GITHUB_URL,
        license: SEO_LICENSE,
        programmingLanguage: "TypeScript",
        runtimePlatform: "Node.js",
        author: { "@id": ORGANIZATION_ID },
        publisher: { "@id": ORGANIZATION_ID },
        targetProduct: { "@id": SOFTWARE_ID },
      }}
    />
  );
}

/**
 * BreadcrumbList. Replaces the raw URL in a search result with a readable
 * trail, which measurably improves click-through on deep pages.
 */
export function BreadcrumbStructuredData({
  items,
  nonce,
}: {
  items: { name: string; path: string }[];
  nonce?: string;
}) {
  return (
    <JsonLd
      nonce={nonce}
      data={{
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: items.map((item, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: item.name,
          item: `${APP_URL}${item.path}`,
        })),
      }}
    />
  );
}

/**
 * TechArticle, for documentation pages. Signals to search engines that the
 * page is reference material rather than marketing copy.
 */
export function TechArticleStructuredData({
  title,
  description,
  path,
  dateModified,
  nonce,
}: {
  title: string;
  description: string;
  path: string;
  /**
   * An ISO 8601 date or date-time. A docs page that is in the registry gets
   * its last commit date when this is not given; anything without a real date
   * is left out rather than guessed, and never defaults to the build date.
   */
  dateModified?: string;
  nonce?: string;
}) {
  const source = DOCS_PAGES.find((page) => page.href === path)?.source;
  const modified = dateModified ?? (source && DOCS_LAST_MODIFIED[source]);
  return (
    <JsonLd
      nonce={nonce}
      data={{
        "@context": "https://schema.org",
        "@type": "TechArticle",
        headline: title,
        description,
        url: `${APP_URL}${path}`,
        ...(modified ? { dateModified: modified } : {}),
        inLanguage: SEO_LANGUAGE,
        // Inline as well as by @id: the Organization node is in another
        // script block, and a parser that reads one block at a time would
        // otherwise find an author with no name.
        author: ORGANIZATION_REF,
        publisher: ORGANIZATION_REF,
      }}
    />
  );
}
