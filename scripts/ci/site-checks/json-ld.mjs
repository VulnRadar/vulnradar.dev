// The structural rules for one page's JSON-LD, apart from anything that needs
// the network (the logo fetch) or the sameAs list. check-site.mjs parses the
// blocks, calls this, and files each problem under its rule:
//
//   json-ld-vocabulary  a @context other than https://schema.org, a @type
//                       outside the committed table, or a property it does
//                       not allow for that type
//   json-ld-required    one Organization, one WebSite on / only, a
//                       SoftwareApplication with a name and a priced offer, a
//                       BreadcrumbList that is numbered and points at real pages
//   json-ld-ref         an {"@id"} reference with nothing to resolve to
//   json-ld-banned      markup for rich results Google retired or that needs
//                       data this site does not have
//   json-ld-date        a TechArticle dateModified that is not the sitemap's
//
// No dependencies.

import { readFileSync } from "node:fs";

export const VOCABULARY = JSON.parse(
  readFileSync(
    new URL("./schema-org-vocabulary.json", import.meta.url),
    "utf8",
  ),
);

const BANNED_TYPES = new Set([
  "AggregateRating",
  "Review",
  "FAQPage",
  "HowTo",
  "SearchAction",
]);
const BANNED_PROPERTIES = new Set(["aggregateRating", "review", "reviews"]);
const KEYWORDS = new Set(["@context", "@type", "@id", "@graph"]);

const typesOf = (node) =>
  [node["@type"]].flat().filter((t) => typeof t === "string");

/** Every property a type allows: its own and everything up its extends chain. */
function allowedProperties(type, seen = new Set()) {
  const entry = VOCABULARY.types[type];
  if (!entry || seen.has(type)) return new Set();
  seen.add(type);
  const out = new Set(entry.properties);
  for (const parent of entry.extends) {
    for (const p of allowedProperties(parent, seen)) out.add(p);
  }
  return out;
}

const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Calls `visit` on every plain object in `value`, outermost first. */
export function walkObjects(value, visit) {
  if (Array.isArray(value)) {
    for (const v of value) walkObjects(v, visit);
  } else if (isObject(value)) {
    visit(value);
    for (const v of Object.values(value)) walkObjects(v, visit);
  }
}

/** The nodes a block states directly: itself, its array, or its @graph. */
function topLevelNodes(block) {
  const items = Array.isArray(block) ? block : [block];
  return items.flatMap((item) =>
    isObject(item) && Array.isArray(item["@graph"])
      ? item["@graph"].filter(isObject)
      : isObject(item)
        ? [item]
        : [],
  );
}

/** A reference is an object with an @id and nothing but, at most, a @type. */
const isReference = (o) =>
  typeof o["@id"] === "string" &&
  Object.keys(o).every((k) => k === "@id" || k === "@type");

/** The URL a node names for itself or points at: a string, or an @id/url object. */
export function urlOf(value) {
  if (typeof value === "string") return value;
  if (isObject(value)) {
    const u = value["@id"] ?? value.url ?? value.contentUrl;
    return typeof u === "string" ? u : undefined;
  }
  return undefined;
}

function hasPrice(offer) {
  if (!isObject(offer)) return false;
  const priced = (o) =>
    isObject(o) && o.price !== undefined && o.price !== null && o.price !== "";
  if (priced(offer)) return true;
  return [offer.priceSpecification].flat().some(priced);
}

/**
 * Checks the blocks of one page. `locs` is a Set of normalised sitemap loc
 * hrefs (see `normalUrl`). Returns the problems, plus what the caller needs
 * for the checks that cannot run here: the Organization node (for its logo
 * and sameAs) and every SoftwareApplication node.
 */
export function checkJsonLd({ blocks, siteOrigin, isHome, locs, lastmod }) {
  const problems = [];
  const add = (rule, message) => problems.push({ rule, message });
  const top = [];

  for (const block of blocks) {
    const items = Array.isArray(block) ? block : [block];
    for (const item of items) {
      if (!isObject(item)) {
        add("json-ld-vocabulary", "A JSON-LD block is not an object.");
        continue;
      }
      if (item["@context"] !== VOCABULARY.context) {
        add(
          "json-ld-vocabulary",
          `A JSON-LD block has the @context ${JSON.stringify(item["@context"])?.slice(0, 60)}, expected ${VOCABULARY.context}.`,
        );
      }
    }
    top.push(...topLevelNodes(block));
  }

  const all = [];
  for (const node of top) walkObjects(node, (o) => all.push(o));

  for (const node of all) {
    if (node["@type"] === undefined) continue;
    const types = typesOf(node);
    const unknown = types.filter((t) => !VOCABULARY.emitted.includes(t));
    // The vocabulary rule owns an unknown @type; the banned rule owns the
    // five this site must not mark up, so they are not also reported here.
    for (const t of unknown) {
      if (!BANNED_TYPES.has(t)) {
        add(
          "json-ld-vocabulary",
          `@type ${t.slice(0, 40)} is not in the committed vocabulary table.`,
        );
      }
    }
    const known = types.filter((t) => VOCABULARY.emitted.includes(t));
    if (known.length === 0) continue;
    const allowed = new Set(known.flatMap((t) => [...allowedProperties(t)]));
    for (const key of Object.keys(node)) {
      if (KEYWORDS.has(key) || allowed.has(key)) continue;
      if (BANNED_PROPERTIES.has(key)) continue;
      add(
        "json-ld-vocabulary",
        `${key.slice(0, 40)} is not a property schema.org allows on ${known.join(" or ")}.`,
      );
    }
  }

  for (const node of all) {
    for (const t of typesOf(node)) {
      if (BANNED_TYPES.has(t))
        add(
          "json-ld-banned",
          `A ${t} node: there are no real ratings to mark up, and the other types are retired rich results.`,
        );
    }
    for (const key of Object.keys(node)) {
      if (BANNED_PROPERTIES.has(key))
        add(
          "json-ld-banned",
          `A ${key} property: there are no real ratings or reviews to mark up.`,
        );
    }
  }

  const organizations = top.filter((n) => typesOf(n).includes("Organization"));
  const organizationId = `${siteOrigin}/#organization`;
  let organization = null;
  if (organizations.length !== 1) {
    add(
      "json-ld-required",
      `${organizations.length} top-level Organization nodes, expected exactly 1.`,
    );
  } else {
    organization = organizations[0];
    if (organization["@id"] !== organizationId) {
      add(
        "json-ld-required",
        `The Organization @id is ${String(organization["@id"]).slice(0, 80)}, expected ${organizationId}.`,
      );
    }
  }

  const websites = top.filter((n) => typesOf(n).includes("WebSite"));
  if (isHome) {
    if (websites.length !== 1) {
      add(
        "json-ld-required",
        `${websites.length} top-level WebSite nodes on the home page, expected exactly 1.`,
      );
    } else if (!websites[0].name || !websites[0].url) {
      add("json-ld-required", "The WebSite node needs a name and a url.");
    }
  } else if (websites.length > 0) {
    add(
      "json-ld-required",
      "A WebSite node on a page that is not the home page: Google reads the site name from / only.",
    );
  }

  const software = all.filter((n) =>
    typesOf(n).includes("SoftwareApplication"),
  );
  for (const app of software) {
    const offers = [app.offers ?? app.offer]
      .flat()
      .filter((o) => o !== undefined);
    if (!app.name)
      add("json-ld-required", "A SoftwareApplication has no name.");
    if (!offers.some(hasPrice)) {
      add(
        "json-ld-required",
        `The SoftwareApplication ${String(app.name ?? "").slice(0, 40)} has no offer with a price.`,
      );
    }
  }

  for (const list of all.filter((n) => typesOf(n).includes("BreadcrumbList"))) {
    const items = [list.itemListElement].flat().filter((i) => i !== undefined);
    if (items.length < 2) {
      add(
        "json-ld-required",
        `A BreadcrumbList has ${items.length} items, expected 2 or more.`,
      );
    }
    items.forEach((entry, index) => {
      const last = index === items.length - 1;
      if (!isObject(entry) || Number(entry.position) !== index + 1) {
        add(
          "json-ld-required",
          `BreadcrumbList item ${index + 1} is not numbered position ${index + 1}.`,
        );
      }
      if (!isObject(entry)) return;
      const named =
        entry.name ?? (isObject(entry.item) ? entry.item.name : undefined);
      if (!named)
        add(
          "json-ld-required",
          `BreadcrumbList item ${index + 1} has no name.`,
        );
      if (!last) {
        const target = urlOf(entry.item);
        if (!target || !locs.has(normalUrl(target))) {
          add(
            "json-ld-required",
            `BreadcrumbList item ${index + 1} points at ${String(target).slice(0, 80)}, which is not a sitemap page.`,
          );
        }
      }
    });
  }

  const nodeIds = new Set(
    all
      .filter((o) => typeof o["@id"] === "string" && !isReference(o))
      .map((o) => o["@id"]),
  );
  for (const o of all) {
    if (isReference(o) && !nodeIds.has(o["@id"])) {
      add(
        "json-ld-ref",
        `A reference to ${o["@id"].slice(0, 80)} has no node with that @id on the page.`,
      );
    }
  }

  for (const article of all.filter((n) => typesOf(n).includes("TechArticle"))) {
    if (
      lastmod &&
      typeof article.dateModified === "string" &&
      article.dateModified.slice(0, 10) !== lastmod.slice(0, 10)
    ) {
      add(
        "json-ld-date",
        `dateModified is ${article.dateModified.slice(0, 30)}, the sitemap lastmod is ${lastmod.slice(0, 30)}.`,
      );
    }
  }

  return { problems, organization, software };
}

/** A URL in the form two spellings of the same page share, or the input. */
export function normalUrl(value) {
  try {
    return new URL(value).href;
  } catch {
    return String(value);
  }
}
