// The sitemap against the sitemaps.org 0.9 grammar, plus the xhtml:link rule
// Google documents for hreflang, and stricter than both.
//
// Google publishes no schema for the xhtml extension and the CI job installs
// nothing, so this applies the XSD's content model by hand: it reads the
// document with a small strict XML reader (no DTD, no CDATA, no entities
// beyond the five predefined and numeric references) and walks the tree. The
// rules it reports under are check-site.mjs's:
//
//   sitemap-schema        the document does not follow the content model
//   sitemap-legacy-tags   a changefreq or priority, which the grammar accepts
//                         and Google ignores
//   sitemap-lastmod       a lastmod that is not YYYY-MM-DD, or lies in the future
//   sitemap-stylesheet    the xml-stylesheet instruction is missing, is not
//                         text/css at /sitemap.css, or is an XSL one
//
// No dependencies.

export const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";
export const XHTML_NS = "http://www.w3.org/1999/xhtml";
export const MAX_URLS = 50_000;
export const MAX_BYTES = 52_428_800;
export const STYLESHEET_HREF = "/sitemap.css";

const CHANGEFREQ = new Set([
  "always",
  "hourly",
  "daily",
  "weekly",
  "monthly",
  "yearly",
  "never",
]);
const NAME = "[A-Za-z_][-A-Za-z0-9_.]*(?::[A-Za-z_][-A-Za-z0-9_.]*)?";
const TAG = new RegExp(
  `<(/)?(${NAME})((?:\\s+[^\\s=/<>"']+\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/)?>`,
  "y",
);
const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const PROLOG_DECLARATION =
  /<\?xml\s+version\s*=\s*(["'])1\.[0-9]+\1(?:\s+encoding\s*=\s*(["'])([A-Za-z][-A-Za-z0-9._]*)\2)?(?:\s+standalone\s*=\s*(["'])(?:yes|no)\4)?\s*\?>/y;
const PROCESSING_INSTRUCTION =
  /<\?([A-Za-z_][-A-Za-z0-9_.:]*)(?:\s+([\s\S]*?))?\?>/y;
const BAD_AMPERSAND = /&(?!(?:amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);)/;

const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (m, e) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITY[e] ?? m;
  });
}

/** The pseudo-attributes of an xml-stylesheet instruction. */
function pseudoAttributes(data) {
  const out = {};
  for (const m of (data ?? "").matchAll(ATTRIBUTE)) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  }
  return out;
}

/**
 * Reads the document into a tree. Anything a conforming parser would refuse
 * is an entry of `errors`; reading goes on where it can, so one run reports
 * what it finds instead of the first problem only.
 */
function readDocument(xml) {
  const errors = [];
  const prolog = { declaration: null, instructions: [] };
  const src = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;
  let i = 0;

  PROLOG_DECLARATION.lastIndex = 0;
  const decl = PROLOG_DECLARATION.exec(src);
  if (decl) {
    prolog.declaration = { encoding: decl[3] ?? null };
    i = decl[0].length;
  }

  // Misc: whitespace, comments and instructions, up to the root element.
  for (;;) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      if (end === -1) {
        errors.push("A comment in the prolog is never closed.");
        return { errors, prolog, root: null };
      }
      i = end + 3;
    } else if (src.startsWith("<?", i)) {
      PROCESSING_INSTRUCTION.lastIndex = i;
      const m = PROCESSING_INSTRUCTION.exec(src);
      if (!m) {
        errors.push("A processing instruction in the prolog is malformed.");
        return { errors, prolog, root: null };
      }
      if (m[1].toLowerCase() === "xml") {
        errors.push("The XML declaration is not first in the document.");
      } else {
        prolog.instructions.push({ target: m[1], data: m[2] ?? "" });
      }
      i += m[0].length;
    } else if (src.startsWith("<!", i)) {
      errors.push("The document carries a DOCTYPE, which a sitemap never has.");
      return { errors, prolog, root: null };
    } else {
      break;
    }
  }
  if (src[i] !== "<") {
    errors.push("The document has no root element.");
    return { errors, prolog, root: null };
  }

  let root = null;
  const stack = [];
  const open = (name, attrs) => {
    const node = { name, attrs, children: [], text: "", mixed: false };
    if (stack.length > 0) stack[stack.length - 1].children.push(node);
    else if (root) errors.push("More than one root element.");
    else root = node;
    return node;
  };

  while (i < src.length) {
    if (src[i] !== "<") {
      const next = src.indexOf("<", i);
      const text = src.slice(i, next === -1 ? src.length : next);
      i = next === -1 ? src.length : next;
      if (BAD_AMPERSAND.test(text)) {
        errors.push("A bare & in text, which has to be written &amp;.");
      }
      const top = stack[stack.length - 1];
      if (top) {
        top.text += text;
        if (/\S/.test(text)) top.mixed = true;
      } else if (/\S/.test(text)) {
        errors.push("Text after the root element.");
      }
      continue;
    }
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      if (end === -1) {
        errors.push("A comment is never closed.");
        break;
      }
      i = end + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", i)) {
      errors.push("A CDATA section, which a sitemap never needs.");
      const end = src.indexOf("]]>", i);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    if (src.startsWith("<?", i) || src.startsWith("<!", i)) {
      errors.push("A processing instruction or declaration inside the root.");
      const end = src.indexOf(">", i);
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    TAG.lastIndex = i;
    const tag = TAG.exec(src);
    if (!tag) {
      errors.push(`A malformed tag at offset ${i}.`);
      break;
    }
    i += tag[0].length;
    const [, closing, name, rawAttrs, selfClosing] = tag;
    if (closing) {
      const top = stack.pop();
      if (!top || top.name !== name) {
        errors.push(`</${name}> closes ${top ? `<${top.name}>` : "nothing"}.`);
      }
      continue;
    }
    const attrs = {};
    for (const a of rawAttrs.matchAll(ATTRIBUTE)) {
      const value = a[2] ?? a[3] ?? "";
      if (a[1] in attrs)
        errors.push(`<${name}> repeats the attribute ${a[1]}.`);
      if (BAD_AMPERSAND.test(value)) {
        errors.push(`The attribute ${a[1]} of <${name}> has a bare &.`);
      }
      attrs[a[1]] = decodeXml(value);
    }
    const node = open(name, attrs);
    if (!selfClosing) stack.push(node);
  }
  if (stack.length > 0) {
    errors.push(`<${stack[stack.length - 1].name}> is never closed.`);
  }
  if (!root) errors.push("The document has no root element.");
  return { errors, prolog, root };
}

/** Whether `value` is a calendar date written YYYY-MM-DD. */
function isCalendarDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d
  );
}

const RANK = {
  loc: 0,
  lastmod: 1,
  changefreq: 2,
  priority: 3,
  "xhtml:link": 4,
};

function absoluteUrl(value) {
  if (!/^https?:\/\/[^\s]+$/.test(value)) return false;
  try {
    return new URL(value).hostname !== "";
  } catch {
    return false;
  }
}

/**
 * Validates a sitemap. Returns `{ problems, urls, prolog }`: each problem is
 * `{ rule, message }` under the rule names in the header of this file, and
 * `urls` is what the tree held (loc, lastmod, changefreq, priority and the
 * xhtml:link pairs), whatever was wrong with it.
 *
 * `now` is a Date; a lastmod later than the day after `now` in UTC is in the
 * future. The one day of slack is time zones: a commit made after midnight in
 * a zone ahead of UTC has a calendar date UTC has not reached yet, and that is
 * the author's real date, not a made-up one.
 */
export function validateSitemap(xml, { now = new Date() } = {}) {
  const problems = [];
  const schema = (message) =>
    problems.push({ rule: "sitemap-schema", message });
  const urls = [];

  if (Buffer.byteLength(xml, "utf8") > MAX_BYTES) {
    schema(`The file is over ${MAX_BYTES} bytes.`);
  }
  const { errors, prolog, root } = readDocument(xml);
  for (const e of errors) schema(e);

  if (!prolog.declaration) {
    schema(
      'There is no XML declaration; it has to be <?xml version="1.0" encoding="UTF-8"?>.',
    );
  } else if ((prolog.declaration.encoding ?? "").toLowerCase() !== "utf-8") {
    schema("The XML declaration does not name encoding UTF-8.");
  }

  const stylesheets = prolog.instructions.filter(
    (p) => p.target.toLowerCase() === "xml-stylesheet",
  );
  const sheet = (message) =>
    problems.push({ rule: "sitemap-stylesheet", message });
  for (const p of prolog.instructions) {
    if (
      /xslt?/i.test(p.target) &&
      p.target.toLowerCase() !== "xml-stylesheet"
    ) {
      sheet(`A <?${p.target}?> instruction names XSL.`);
    } else if (p.target.toLowerCase() !== "xml-stylesheet") {
      schema(`An unexpected <?${p.target}?> instruction before the root.`);
    }
  }
  if (stylesheets.length !== 1) {
    sheet(
      `${stylesheets.length} xml-stylesheet instructions before the root, expected exactly 1 (type text/css, href ${STYLESHEET_HREF}).`,
    );
  }
  for (const p of stylesheets) {
    const attrs = pseudoAttributes(p.data);
    if (/xslt?/i.test(p.data)) sheet("The stylesheet instruction names XSL.");
    if ((attrs.type ?? "").toLowerCase() !== "text/css") {
      sheet(
        `The stylesheet type is ${attrs.type ?? "missing"}, expected text/css.`,
      );
    }
    if (attrs.href !== STYLESHEET_HREF) {
      sheet(
        `The stylesheet href is ${attrs.href ?? "missing"}, expected ${STYLESHEET_HREF}.`,
      );
    }
  }

  if (!root) return { problems, urls, prolog };

  if (root.name !== "urlset") {
    schema(`The root element is <${root.name}>, expected <urlset>.`);
    return { problems, urls, prolog };
  }
  for (const [key, value] of Object.entries(root.attrs)) {
    if (key === "xmlns") {
      if (value !== SITEMAP_NS)
        schema(`xmlns is ${value}, expected ${SITEMAP_NS}.`);
    } else if (key === "xmlns:xhtml") {
      if (value !== XHTML_NS)
        schema(`xmlns:xhtml is ${value}, expected ${XHTML_NS}.`);
    } else {
      schema(
        `<urlset> carries ${key}: no other namespace or attribute is allowed.`,
      );
    }
  }
  if (!("xmlns" in root.attrs)) {
    schema(`<urlset> does not declare xmlns="${SITEMAP_NS}".`);
  }
  if (root.mixed) schema("Text directly inside <urlset>.");

  let usesXhtml = false;
  let count = 0;
  for (const child of root.children) {
    if (child.name !== "url") {
      schema(`<${child.name}> inside <urlset>: only <url> is allowed.`);
      continue;
    }
    count++;
    const entry = { loc: "", lastmod: undefined, links: [] };
    if (Object.keys(child.attrs).length > 0)
      schema("A <url> carries attributes.");
    if (child.mixed) schema("Text directly inside a <url>.");
    const seen = new Set();
    let rank = -1;
    child.children.forEach((el, index) => {
      if (!(el.name in RANK)) {
        schema(
          `<${el.name}> inside <url>: only loc, lastmod, changefreq, priority and xhtml:link are allowed.`,
        );
        return;
      }
      if (index === 0 && el.name !== "loc")
        schema("A <url> does not start with <loc>.");
      if (el.name !== "xhtml:link" && seen.has(el.name)) {
        schema(`<${el.name}> appears twice in one <url>.`);
      }
      seen.add(el.name);
      if (RANK[el.name] < rank) {
        schema(
          `<${el.name}> is out of order: the order is loc, lastmod, changefreq, priority, xhtml:link.`,
        );
      }
      rank = Math.max(rank, RANK[el.name]);
      if (el.children.length > 0) schema(`<${el.name}> has child elements.`);

      if (el.name === "xhtml:link") {
        usesXhtml = true;
        if (el.text !== "" || el.children.length > 0) {
          schema("An xhtml:link is not empty.");
        }
        const keys = Object.keys(el.attrs).sort().join(",");
        if (keys !== "href,hreflang,rel") {
          schema(
            `An xhtml:link has the attributes ${keys || "none"}, expected exactly rel, hreflang and href.`,
          );
        }
        if (el.attrs.rel !== "alternate") {
          schema(
            `An xhtml:link has rel="${el.attrs.rel ?? ""}", expected alternate.`,
          );
        }
        if (!el.attrs.hreflang) schema("An xhtml:link has no hreflang.");
        if (!absoluteUrl(el.attrs.href ?? "")) {
          schema(
            `An xhtml:link href is not an absolute URL: ${(el.attrs.href ?? "").slice(0, 80)}`,
          );
        }
        entry.links.push({
          rel: el.attrs.rel,
          hreflang: el.attrs.hreflang ?? "",
          href: el.attrs.href ?? "",
        });
        return;
      }
      if (Object.keys(el.attrs).length > 0)
        schema(`<${el.name}> carries attributes.`);
      const value = decodeXml(el.text);
      if (el.name === "loc") {
        entry.loc = value;
        if (value.length < 12 || value.length > 2048) {
          schema(`A <loc> is ${value.length} characters, expected 12 to 2048.`);
        }
        if (!absoluteUrl(value)) {
          schema(
            `A <loc> is not an absolute http or https URL: ${value.slice(0, 80)}`,
          );
        }
        // The protocol wants the five characters escaped in a loc, so a raw
        // quote or angle bracket is a document a strict consumer refuses.
        if (/[<>'"]/.test(el.text)) {
          schema(
            `A <loc> has an unescaped <, >, ' or ": ${value.slice(0, 80)}`,
          );
        }
      } else if (el.name === "lastmod") {
        entry.lastmod = value;
      } else if (el.name === "changefreq") {
        entry.changefreq = value;
        if (!CHANGEFREQ.has(value))
          schema(`<changefreq> is ${value}, which the grammar does not list.`);
      } else if (el.name === "priority") {
        entry.priority = value;
        if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(value)) {
          schema(`<priority> is ${value}, expected a decimal from 0.0 to 1.0.`);
        }
      }
    });
    if (!seen.has("loc")) schema("A <url> has no <loc>.");
    urls.push(entry);
  }
  if (usesXhtml && root.attrs["xmlns:xhtml"] !== XHTML_NS) {
    schema(
      `An xhtml:link is used but <urlset> does not declare xmlns:xhtml="${XHTML_NS}".`,
    );
  }
  if (count > MAX_URLS) schema(`${count} <url> entries, at most ${MAX_URLS}.`);

  const ceiling = new Date(now.getTime() + 86_400_000)
    .toISOString()
    .slice(0, 10);
  for (const url of urls) {
    if (url.changefreq !== undefined || url.priority !== undefined) {
      problems.push({
        rule: "sitemap-legacy-tags",
        message: `${url.loc.slice(0, 80)} carries a changefreq or priority, which Google ignores.`,
      });
    }
    if (url.lastmod !== undefined) {
      if (!isCalendarDate(url.lastmod)) {
        problems.push({
          rule: "sitemap-lastmod",
          message: `${url.loc.slice(0, 80)} has the lastmod ${url.lastmod.slice(0, 40)}, which is not a YYYY-MM-DD date.`,
        });
      } else if (url.lastmod > ceiling) {
        problems.push({
          rule: "sitemap-lastmod",
          message: `${url.loc.slice(0, 80)} has the lastmod ${url.lastmod}, which is in the future.`,
        });
      }
    }
  }
  return { problems, urls, prolog };
}
