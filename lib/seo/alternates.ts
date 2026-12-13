import { APP_URL } from "@/lib/config/constants";

/**
 * The hreflang set of one indexable path, every value an absolute URL.
 *
 * Every language is served at the canonical URL (lib/i18n/config.ts: the locale
 * comes from a cookie or Accept-Language) and a crawler is always served
 * English, so English is the only version with a URL of its own and also the
 * fallback for every other language. A translated URL, when one exists, is
 * added here and nowhere else: the page head (lib/seo/metadata.ts) and the
 * sitemap (lib/seo/sitemap-xml.ts) both read this, so they change together.
 * The origin is the build-time APP_URL for the head and whatever origin the
 * sitemap is rendered for, so the two cannot disagree.
 */
export function pageAlternates(
  path: string,
  origin: string = APP_URL,
): Record<string, string> {
  const url = `${origin}${path}`;
  return { en: url, "x-default": url };
}
