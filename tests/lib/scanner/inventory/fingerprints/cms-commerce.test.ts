import { describe, expect, it } from "vitest";
import { detect, validateTable } from "@/lib/scanner/inventory/engine";
import { buildInventoryInput } from "@/lib/scanner/inventory/input";
import { cmsCommerceFingerprints } from "@/lib/scanner/inventory/fingerprints/cms-commerce";
import type { Rule } from "@/lib/scanner/inventory/types";
import { assertLinear } from "../_assert-linear";
import {
  listFixtures,
  loadFixture,
  runFixture,
  runModuleFixtures,
} from "../_fixture-harness";

const TABLE = cmsCommerceFingerprints;
const NAMES = TABLE.map((fingerprint) => fingerprint.name);

/**
 * The 32 keys of CMS_GENERATOR_MAP in lib/scanner/software-inventory.ts as they
 * stood before this table replaced them, with the canonical name each one
 * produced. Copied here because the original is not exported and the wiring
 * work deletes it.
 */
const LEGACY_KEYS: Record<string, string> = {
  wordpress: "WordPress",
  drupal: "Drupal",
  "joomla!": "Joomla",
  joomla: "Joomla",
  typo3: "TYPO3",
  ghost: "Ghost",
  hugo: "Hugo",
  gatsby: "Gatsby",
  wix: "Wix",
  squarespace: "Squarespace",
  shopify: "Shopify",
  mediawiki: "MediaWiki",
  magento: "Magento",
  jekyll: "Jekyll",
  eleventy: "Eleventy",
  "11ty": "Eleventy",
  hexo: "Hexo",
  docusaurus: "Docusaurus",
  "craft cms": "Craft CMS",
  craftcms: "Craft CMS",
  webflow: "Webflow",
  hubspot: "HubSpot",
  pelican: "Pelican",
  middleman: "Middleman",
  nikola: "Nikola",
  vuepress: "VuePress",
  bookstack: "BookStack",
  concrete5: "Concrete CMS",
  "concrete cms": "Concrete CMS",
  prestashop: "PrestaShop",
  contao: "Contao",
  silverstripe: "SilverStripe",
};

function patternsOf(rule: Rule): RegExp[] {
  const out: RegExp[] = [];
  if ("match" in rule && rule.match) out.push(rule.match);
  if (rule.in === "cookie") {
    if (rule.name instanceof RegExp) out.push(rule.name);
    if (rule.valueMatch) out.push(rule.valueMatch);
  }
  if (rule.in === "attr" && rule.name instanceof RegExp) out.push(rule.name);
  return out;
}

function page(headers: string[], body: string, url = "https://example.test/") {
  const h = new Headers();
  for (const line of headers) {
    const colon = line.indexOf(":");
    h.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  return detect(buildInventoryInput(h, body, url), TABLE);
}

const generatorPage = (content: string) =>
  `<html><head><meta name="generator" content="${content}"></head><body></body></html>`;

describe("cms and commerce table", () => {
  it("is sound", () => {
    expect(validateTable(TABLE)).toEqual([]);
  });

  it("names the 28 generator products plus the commerce and Moodle entries", () => {
    expect(new Set(Object.values(LEGACY_KEYS)).size).toBe(28);
    for (const name of new Set(Object.values(LEGACY_KEYS))) {
      expect(NAMES, name).toContain(name);
    }
    expect(NAMES).toEqual(
      expect.arrayContaining(["WooCommerce", "OpenCart", "Moodle"]),
    );
    expect(new Set(NAMES).size).toBe(NAMES.length);
  });

  it("files shops as ecommerce, Moodle as an application, the rest as cms", () => {
    const ecommerce = [
      "WooCommerce",
      "Magento",
      "PrestaShop",
      "OpenCart",
      "Shopify",
    ];
    for (const fingerprint of TABLE) {
      const expected = ecommerce.includes(fingerprint.name)
        ? "ecommerce"
        : fingerprint.name === "Moodle"
          ? "application"
          : "cms";
      expect(fingerprint.category, fingerprint.name).toBe(expected);
    }
  });

  it("runs every pattern in linear time", () => {
    for (const fingerprint of TABLE) {
      for (const rule of fingerprint.rules) {
        for (const pattern of patternsOf(rule)) assertLinear(pattern);
      }
    }
  });

  it("marks every rule taken from webappanalyzer with the upstream technology", () => {
    const sourced = TABLE.flatMap((fingerprint) =>
      fingerprint.rules
        .filter((rule) => rule.source)
        .map((rule) => `${fingerprint.name}=${rule.source?.technology}`),
    );
    expect([...new Set(sourced)].sort()).toEqual([
      "PrestaShop=PrestaShop",
      "WooCommerce=WooCommerce",
      "WordPress=WordPress",
    ]);
    for (const fingerprint of TABLE) {
      for (const rule of fingerprint.rules) {
        if (rule.provenance === "wappalyzer") {
          expect(rule.source?.upstream, fingerprint.name).toBe(
            "webappanalyzer",
          );
        }
      }
    }
  });

  it("backs every vendor-docs rule with a synthetic fixture", () => {
    for (const fingerprint of TABLE) {
      if (!fingerprint.rules.some((r) => r.provenance === "vendor-docs"))
        continue;
      const synthetic = listFixtures().filter((slug) => {
        const f = loadFixture(slug);
        return (
          f.expect.kind === "synthetic" &&
          f.expect.must.some((m) => m.name === fingerprint.name)
        );
      });
      expect(synthetic.length, fingerprint.name).toBeGreaterThan(0);
    }
  });
});

describe("old CMS_GENERATOR_MAP", () => {
  it.each(Object.entries(LEGACY_KEYS))(
    "key %s still gives %s from a generator tag, with and without a version",
    (key, canonical) => {
      for (const content of [key, key.toUpperCase(), `${key} 1.2.3`]) {
        const found = page([], generatorPage(content)).find(
          (d) => d.name === canonical,
        );
        expect(found, content).toBeDefined();
        expect(found?.confidence ?? 0).toBeGreaterThanOrEqual(95);
      }
      const versioned = page([], generatorPage(`${key} 1.2.3`)).find(
        (d) => d.name === canonical,
      );
      expect(versioned?.version).toBe("1.2.3");
      expect(versioned?.versionKind).toBe("exact");
    },
  );

  it.each(Object.entries(LEGACY_KEYS))(
    "key %s also reads from an X-Generator header",
    (key, canonical) => {
      const names = page([`X-Generator: ${key} 2.0.1`], "").map((d) => d.name);
      expect(names).toContain(canonical);
    },
  );

  it("names Gatsby from its page markers too, in the same row", () => {
    const root = page([], '<div id="___gatsby"></div>');
    expect(root.find((d) => d.name === "Gatsby")).toMatchObject({
      category: "cms",
      confidence: 92,
    });
    const weak = page([], "<p>see /page-data/ for more</p>");
    expect(weak.find((d) => d.name === "Gatsby")?.confidence).toBe(70);
  });

  it("reads the real values the old first-token rule missed", () => {
    expect(
      page([], generatorPage("Wix.com Website Builder")).map((d) => d.name),
    ).toContain("Wix");
    expect(page([], generatorPage("Craft CMS")).map((d) => d.name)).toContain(
      "Craft CMS",
    );
    expect(
      page([], generatorPage("Concrete CMS - 9.2.1")).find(
        (d) => d.name === "Concrete CMS",
      )?.version,
    ).toBe("9.2.1");
  });

  it("does not take a product that only starts with a known name", () => {
    for (const content of ["WordPress.com", "Hugoish 1.0", "Ghostwriter 2.1"]) {
      expect(
        page([], generatorPage(content)).map((d) => d.name),
        content,
      ).toEqual([]);
    }
  });
});

describe("versions", () => {
  it("keeps a major-only Drupal generator as major, which is never looked up", () => {
    const drupal = page(
      [],
      generatorPage("Drupal 10 (https://www.drupal.org)"),
    ).find((d) => d.name === "Drupal");
    expect(drupal?.version).toBe("10");
    expect(drupal?.versionKind).toBe("major");
    // Drupal 10.1 is two numbers, still not a release.
    expect(
      page([], generatorPage("Drupal 10.1")).find((d) => d.name === "Drupal")
        ?.versionKind,
    ).toBe("partial");
    expect(
      page([], generatorPage("Drupal 10.1.8")).find((d) => d.name === "Drupal")
        ?.versionKind,
    ).toBe("exact");
  });

  it("calls WordPress 6.4 exact, because it prints two numbers for a first release", () => {
    const wp = page([], generatorPage("WordPress 6.4")).find(
      (d) => d.name === "WordPress",
    );
    expect(wp?.version).toBe("6.4");
    expect(wp?.versionKind).toBe("exact");
  });

  it("marks 7.2-beta3-65106 as the prerelease of 7.2", () => {
    const wp = page([], generatorPage("WordPress 7.2-beta3-65106")).find(
      (d) => d.name === "WordPress",
    );
    expect(wp?.version).toBe("7.2");
    expect(wp?.versionKind).toBe("prerelease");
  });

  it("reads the version from the emoji loader when the generator tag is gone", () => {
    const body = `<script>var s={"concatemoji":"https://example.test/wp-includes/js/wp-emoji-release.min.js?ver=6.4.3"}</script>`;
    const wp = page([], body).find((d) => d.name === "WordPress");
    expect(wp?.version).toBe("6.4.3");
    expect(wp?.versionKind).toBe("exact");
  });

  it("reads it from a block stylesheet and ignores sub-package versions", () => {
    const body = `<link rel="stylesheet" href="/wp-includes/blocks/group/style.min.css?ver=6.5">
      <script src="/wp-includes/js/dist/dom-ready.min.js?ver=3"></script>
      <script src="/wp-includes/js/dist/vendor/wp-polyfill.min.js?ver=3.15.0"></script>`;
    const wp = page([], body).find((d) => d.name === "WordPress");
    expect(wp?.version).toBe("6.5");
    expect(wp?.versionKind).toBe("exact");
  });

  it("makes the version partial when the generator and the assets disagree", () => {
    const body = `<meta name="generator" content="WordPress 6.4.3">
      <link rel="stylesheet" href="/wp-includes/blocks/group/style.min.css?ver=6.1.1">`;
    const wp = page([], body).find((d) => d.name === "WordPress");
    expect(wp?.versionKind).toBe("partial");
  });

  it("finds WordPress in the second generator tag", () => {
    const body = `<meta name="generator" content="Site Kit by Google 1.119.0">
      <meta name="generator" content="WordPress 6.4.3">`;
    const names = page([], body).map((d) => d.name);
    expect(names).toContain("WordPress");
    expect(names).not.toContain("Site Kit");
  });

  it("reads the Joomla version from its header", () => {
    // On its own the header is vendor-docs, so capped: shown as "likely".
    expect(
      page(["X-Content-Encoded-By: Joomla! 3.9.28"], "<html></html>").find(
        (d) => d.name === "Joomla",
      )?.confidence,
    ).toBe(80);
    expect(
      page(
        ["X-Content-Encoded-By: Joomla! 3.9.28"],
        generatorPage("Joomla! - Open Source Content Management"),
      ).find((d) => d.name === "Joomla")?.version,
    ).toBe("3.9.28");
  });
});

describe("commerce", () => {
  it("needs WordPress before it reports WooCommerce", () => {
    const names = page([], generatorPage("WooCommerce 8.5.2")).map(
      (d) => d.name,
    );
    expect(names).not.toContain("WooCommerce");
  });

  it("reads the WooCommerce version from its assets", () => {
    const body = `<link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/woocommerce.css?ver=9.1.4">`;
    const woo = page([], body).find((d) => d.name === "WooCommerce");
    expect(woo?.version).toBe("9.1.4");
    expect(woo?.versionKind).toBe("exact");
    expect(woo?.confidence ?? 0).toBeGreaterThanOrEqual(90);
  });

  it("keeps a lone weak path below the certain line", () => {
    expect(
      page([], `<a href="/static/version1700000000/other/x.js">x</a>`),
    ).toEqual([]);
    const joomla = page(
      [],
      `<script src="/media/system/js/core.js"></script>`,
    ).find((d) => d.name === "Joomla");
    expect(joomla?.confidence).toBeLessThan(90);
  });

  it("never carries a cookie value into a detection", () => {
    const secret = "f".repeat(32);
    const json = JSON.stringify(
      page(
        [
          `Set-Cookie: PrestaShop-a30a9934ef476d11c53a1b4b3bdb4d4b=${secret}; path=/`,
          `Set-Cookie: OCSESSID=${secret}; path=/`,
          `Set-Cookie: MoodleSession=${secret}; path=/`,
        ],
        "",
      ),
    );
    expect(json).toContain("PrestaShop");
    expect(json).toContain("OpenCart");
    expect(json).toContain("Moodle");
    expect(json).not.toContain(secret);
  });

  it("does not take a Moodle cookie for WordPress or Drupal", () => {
    const names = page(["Set-Cookie: MoodleSession=abc; path=/"], "").map(
      (d) => d.name,
    );
    expect(names).toEqual(["Moodle", "PHP"]);
  });
});

describe("rules taken from webappanalyzer", () => {
  // The notices file is built from `source`, so each marked rule has to be
  // shown matching, not only the product it belongs to.
  const evidenceOf = (slug: string, product: string) =>
    runFixture(loadFixture(slug), TABLE).find((d) => d.name === product)
      ?.evidence ?? [];

  it("matches WordPress by its Link header, X-Pingback header and asset path", () => {
    expect(evidenceOf("wordpress-no-generator", "WordPress")).toEqual(
      expect.arrayContaining([
        "header link",
        "header x-pingback",
        expect.stringMatching(/^asset \/wp-includes\//),
      ]),
    );
  });

  it("matches PrestaShop by its cookie, Powered-By header and module path", () => {
    expect(evidenceOf("prestashop-cookie", "PrestaShop")).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^cookie PrestaShop-[0-9a-f]{32}$/),
        "header powered-by",
        expect.stringMatching(/^asset \/modules\/ps_/),
      ]),
    );
  });

  it("matches WooCommerce by its generator tag, plugin assets and recently viewed cookie", () => {
    expect(evidenceOf("woocommerce-plugin-assets", "WooCommerce")).toEqual(
      expect.arrayContaining([
        "meta generator",
        expect.stringMatching(/^asset \/wp-content\/plugins\/woocommerce\//),
        "cookie woocommerce_recently_viewed",
      ]),
    );
  });
});

describe("real captures", () => {
  it("wordpress-core-assets reads 7.2 as a prerelease and implies PHP", () => {
    const found = runFixture(loadFixture("wordpress-core-assets"), TABLE);
    const wp = found.find((d) => d.name === "WordPress");
    expect(wp?.version).toBe("7.2");
    expect(wp?.versionKind).toBe("prerelease");
    expect(found.find((d) => d.name === "PHP")?.evidence).toEqual([
      "implied by WordPress",
    ]);
  });

  it("moodle-frontpage names Moodle from the session cookie and the script path", () => {
    const moodle = runFixture(loadFixture("moodle-frontpage"), TABLE).find(
      (d) => d.name === "Moodle",
    );
    expect(moodle?.category).toBe("application");
    expect(moodle?.evidence).toEqual(
      expect.arrayContaining(["cookie MoodleSession"]),
    );
  });
});

runModuleFixtures(TABLE, NAMES);
