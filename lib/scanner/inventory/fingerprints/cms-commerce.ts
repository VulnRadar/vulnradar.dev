import type {
  Fingerprint,
  Implied,
  Rule,
  RuleProvenance,
  RuleSource,
} from "../types";

/**
 * Content management systems, site generators, shops and Moodle.
 *
 * Three kinds of rule live here, and `provenance` says which:
 *
 * - `fixture`: a response showed it. WordPress and Moodle have real captures
 *   (wordpress-core-assets, moodle-frontpage). The generator tag of every
 *   other product comes from the detector this table replaces, which read it
 *   from real sites for several releases, and is held in place by the
 *   hand-built cms-generator-tags fixture that carries all 28 names.
 * - `wappalyzer`: adapted from the webappanalyzer data set (GPL-3.0,
 *   enthec/webappanalyzer), one technology at a time, each behind a fixture.
 *   Those rules carry `source` and THIRD_PARTY_NOTICES.md is built from it.
 *   Taken so far: WordPress, WooCommerce and PrestaShop.
 * - `vendor-docs`: written from the vendor's documentation with no capture
 *   behind it, so capped at 80 and shown as "likely" until a real response
 *   backs it. Each has a synthetic fixture.
 *
 * Version handling follows the engine: a generator that prints one number
 * ("Drupal 10 (https://www.drupal.org)") is a `major` version, shown and never
 * looked up. WordPress needs only two components because it prints "6.4" for
 * the first 6.4 release.
 */

const php: Implied = { name: "PHP", category: "language" };

const fromUpstream = (technology: string): RuleSource => ({
  upstream: "webappanalyzer",
  technology,
});

interface GeneratorOptions {
  weight: number;
  provenance: RuleProvenance;
  minComponents?: number;
  source?: RuleSource;
}

/**
 * A generator value starts with the product's name, and the old detector read
 * only that first token, so "WordPress.com" and "Hugo-like" stay unmatched.
 * `names` are regex fragments, so a product with two spellings lists both. An
 * optional version follows, with a leading "v" or " - " tolerated
 * ("Jekyll v4.3.2", "concrete5 - 8.5.4") and a prerelease suffix kept so the
 * engine can mark it.
 */
function generatorPattern(names: readonly string[]): RegExp {
  return new RegExp(
    `^\\s*(?:${names.join("|")})` +
      `(?:\\s+(?:-\\s+)?v?(\\d+(?:\\.\\d+){0,3}(?:-[\\w.-]{1,32})?))?` +
      `(?=\\s|$)`,
    "i",
  );
}

function generatorMeta(names: readonly string[], o: GeneratorOptions): Rule {
  return {
    in: "meta",
    name: "generator",
    match: generatorPattern(names),
    version: { group: 1, minComponents: o.minComponents },
    weight: o.weight,
    provenance: o.provenance,
    ...(o.source ? { source: o.source } : {}),
  };
}

/** The same value arrives in an X-Generator header on some CMSes (Drupal, Craft). */
function generatorHeader(names: readonly string[], o: GeneratorOptions): Rule {
  return {
    in: "header",
    name: "x-generator",
    match: generatorPattern(names),
    version: { group: 1, minComponents: o.minComponents },
    weight: o.weight,
    provenance: o.provenance,
  };
}

function generatorRules(
  names: readonly string[],
  o: Partial<GeneratorOptions> = {},
): Rule[] {
  const options: GeneratorOptions = {
    weight: 99,
    provenance: "fixture",
    ...o,
  };
  return [generatorMeta(names, options), generatorHeader(names, options)];
}

/** Products whose only rule is their generator tag. */
function generatorOnly(
  name: string,
  names: readonly string[],
  implies?: readonly Implied[],
): Fingerprint {
  return {
    name,
    category: "cms",
    rules: generatorRules(names),
    ...(implies ? { implies } : {}),
  };
}

export const cmsCommerceFingerprints: readonly Fingerprint[] = [
  {
    name: "WordPress",
    category: "cms",
    rules: [
      ...generatorRules(["wordpress"], { minComponents: 2 }),
      {
        in: "header",
        name: "link",
        match: /rel="?https:\/\/api\.w\.org\/"?/i,
        weight: 97,
        provenance: "fixture",
        source: fromUpstream("WordPress"),
      },
      {
        in: "header",
        name: "x-pingback",
        match: /\/xmlrpc\.php$/i,
        weight: 80,
        provenance: "wappalyzer",
        source: fromUpstream("WordPress"),
      },
      {
        in: "header",
        name: "x-wp-total",
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match: /\/wp-(?:content|includes)\//,
        weight: 90,
        provenance: "fixture",
        source: fromUpstream("WordPress"),
      },
      // The emoji loader is inlined as JSON on current WordPress and a script
      // tag on older ones, so it is read from the markup rather than from assets.
      {
        in: "html",
        match:
          /wp-emoji-release\.min\.js\?ver=(\d+\.\d+(?:\.\d+)?(?:-[\w.-]{1,32})?)/,
        version: { group: 1, minComponents: 2 },
        weight: 90,
        provenance: "fixture",
      },
      // Only named core files carry the core version. dom-ready.min.js?ver=3
      // and wp-polyfill.min.js?ver=3.15.0 are sub-package versions.
      {
        in: "asset",
        match:
          /\/wp-includes\/blocks\/[\w-]{1,64}\/style(?:\.min)?\.css\?ver=(\d+\.\d+(?:\.\d+)?(?:-[\w.-]{1,32})?)/,
        version: { group: 1, minComponents: 2 },
        weight: 80,
        provenance: "fixture",
      },
    ],
    implies: [php],
  },
  {
    name: "WooCommerce",
    category: "ecommerce",
    requires: ["WordPress"],
    rules: [
      // A second generator tag, printed after WordPress's own.
      generatorMeta(["woocommerce"], {
        weight: 99,
        provenance: "wappalyzer",
        source: fromUpstream("WooCommerce"),
      }),
      {
        in: "asset",
        match: /\/wp-content\/plugins\/woocommerce\//,
        weight: 90,
        provenance: "wappalyzer",
        source: fromUpstream("WooCommerce"),
      },
      // The plugin's own assets are stamped with the plugin version.
      {
        in: "asset",
        match:
          /\/wp-content\/plugins\/woocommerce\/[^?#]{0,160}\?ver=(\d+(?:\.\d+){1,3})/,
        version: { group: 1 },
        weight: 85,
        provenance: "wappalyzer",
        source: fromUpstream("WooCommerce"),
      },
      {
        in: "cookie",
        name: "woocommerce_recently_viewed",
        weight: 75,
        provenance: "wappalyzer",
        source: fromUpstream("WooCommerce"),
      },
      {
        in: "cookie",
        name: /^(?:woocommerce_items_in_cart|woocommerce_cart_hash|wp_woocommerce_session_[0-9a-f]{32})$/,
        weight: 80,
        provenance: "vendor-docs",
      },
    ],
  },
  {
    name: "Drupal",
    category: "cms",
    rules: [
      // "Drupal 10 (https://www.drupal.org)": one number, so `major` and never
      // sent to a vulnerability database, which would read it as 10.0.
      ...generatorRules(["drupal"], { weight: 97 }),
      {
        in: "header",
        name: "x-drupal-cache",
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "header",
        name: "x-drupal-dynamic-cache",
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "attr",
        name: /^data-drupal-/,
        weight: 75,
        provenance: "vendor-docs",
      },
      {
        in: "html",
        match: /Drupal\.settings/,
        weight: 75,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match: /\/sites\/(?:default|all)\/(?:files|modules|themes)\//,
        weight: 70,
        provenance: "vendor-docs",
      },
    ],
    implies: [php],
  },
  {
    name: "Joomla",
    category: "cms",
    rules: [
      // Joomla 4 dropped the generator tag by default, so the paths matter more
      // than the tag on a current install.
      ...generatorRules(["joomla!?"]),
      {
        in: "header",
        name: "x-content-encoded-by",
        match: /^Joomla!?\s+(\d+(?:\.\d+){1,3})/i,
        version: { group: 1 },
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match: /\/media\/system\/js\//,
        weight: 60,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match: /\/components\/com_[a-z0-9_]{1,40}\//,
        weight: 60,
        provenance: "vendor-docs",
      },
    ],
    implies: [php],
  },
  {
    name: "Magento",
    category: "ecommerce",
    rules: [
      ...generatorRules(["magento"]),
      {
        in: "header",
        name: "x-magento-cache-debug",
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "header",
        name: "x-magento-tags",
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "cookie",
        name: "mage-cache-sessid",
        weight: 70,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match:
          /\/static\/(?:version\d{1,12}\/)?(?:frontend|adminhtml)\/Magento\//,
        weight: 75,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match: /\/static\/version\d{1,12}\//,
        weight: 55,
        provenance: "vendor-docs",
      },
    ],
    implies: [php],
  },
  {
    name: "PrestaShop",
    category: "ecommerce",
    rules: [
      ...generatorRules(["prestashop"]),
      {
        in: "cookie",
        name: /^PrestaShop-[0-9a-f]{32}$/,
        weight: 95,
        provenance: "wappalyzer",
        source: fromUpstream("PrestaShop"),
      },
      {
        in: "header",
        name: "powered-by",
        match: /^Prestashop$/i,
        weight: 90,
        provenance: "wappalyzer",
        source: fromUpstream("PrestaShop"),
      },
      {
        in: "asset",
        match: /\/modules\/ps_[a-z]{1,32}\//,
        weight: 70,
        provenance: "wappalyzer",
        source: fromUpstream("PrestaShop"),
      },
    ],
    implies: [php],
  },
  {
    name: "OpenCart",
    category: "ecommerce",
    rules: [
      { in: "cookie", name: "OCSESSID", weight: 80, provenance: "vendor-docs" },
      {
        in: "asset",
        match: /\/catalog\/view\/(?:theme|javascript)\//,
        weight: 75,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match: /index\.php\?route=(?:common|product|checkout|account)\//,
        weight: 55,
        provenance: "vendor-docs",
      },
    ],
    implies: [php],
  },
  {
    name: "Shopify",
    category: "ecommerce",
    rules: [
      // Shopify prints no generator tag itself; a theme sometimes does.
      ...generatorRules(["shopify"]),
      { in: "header", name: "x-shopid", weight: 80, provenance: "vendor-docs" },
      {
        in: "header",
        name: "x-shopify-stage",
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match: /^https?:\/\/cdn\.shopify\.com\//i,
        weight: 75,
        provenance: "vendor-docs",
      },
      {
        in: "cookie",
        name: /^_shopify_[ys]$/,
        weight: 70,
        provenance: "vendor-docs",
      },
    ],
  },
  {
    name: "Moodle",
    category: "application",
    rules: [
      {
        in: "cookie",
        name: /^MoodleSession/,
        weight: 98,
        provenance: "fixture",
      },
      {
        in: "asset",
        match: /\/lib\/javascript\.php\/\d{1,20}\//,
        weight: 70,
        provenance: "fixture",
      },
      {
        in: "html",
        match: /M\.cfg\s{0,3}=\s{0,3}\{"wwwroot"/,
        weight: 85,
        provenance: "fixture",
      },
    ],
    implies: [php],
  },

  // Products with nothing but a generator tag. Every key of the old
  // CMS_GENERATOR_MAP still resolves to the same canonical name here.
  generatorOnly("TYPO3", ["typo3"], [php]),
  generatorOnly("Ghost", ["ghost"]),
  generatorOnly("Hugo", ["hugo"]),
  {
    // Filed with the other static-site generators. Its page markers came from
    // the old body-marker table, which called it a framework; one entry per
    // product, because the engine keeps only the first of two.
    name: "Gatsby",
    category: "cms",
    rules: [
      ...generatorRules(["gatsby"]),
      { in: "html", match: /___gatsby/i, weight: 92, provenance: "fixture" },
      {
        in: "html",
        match: /\/page-data\//i,
        weight: 70,
        provenance: "fixture",
      },
    ],
  },
  generatorOnly("Wix", ["wix(?:\\.com\\s+website\\s+builder)?"]),
  generatorOnly("Squarespace", ["squarespace"]),
  generatorOnly("MediaWiki", ["mediawiki"], [php]),
  generatorOnly("Jekyll", ["jekyll"]),
  generatorOnly("Eleventy", ["eleventy", "11ty"]),
  generatorOnly("Hexo", ["hexo"]),
  generatorOnly("Docusaurus", ["docusaurus"]),
  generatorOnly("Craft CMS", ["craft\\s?cms"], [php]),
  generatorOnly("Webflow", ["webflow"]),
  generatorOnly("HubSpot", ["hubspot"]),
  generatorOnly("Pelican", ["pelican"]),
  generatorOnly("Middleman", ["middleman"]),
  generatorOnly("Nikola", ["nikola"]),
  generatorOnly("VuePress", ["vuepress"]),
  generatorOnly("BookStack", ["bookstack"], [php]),
  generatorOnly("Concrete CMS", ["concrete5", "concrete\\s+cms"], [php]),
  generatorOnly("Contao", ["contao"], [php]),
  generatorOnly("SilverStripe", ["silverstripe"], [php]),
];
