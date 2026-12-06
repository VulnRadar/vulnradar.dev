/**
 * Shared by the "rendered in Japanese" suites for the page chrome (footer,
 * header, landing nav, theme switch).
 *
 * The chrome's accessible names were English literals inside pages that
 * declared lang="ja" or "de": a screen reader read a Japanese page with an
 * English "Main" navigation landmark. These are the English names that used to
 * be hardcoded; none of them may come back in a translated render.
 */
export const ENGLISH_CHROME_NAMES = [
  "Main",
  "Mobile",
  "Footer navigation",
  "Contact us",
  "Dark mode",
  "Open menu",
  "Close menu",
  "Go to scanner",
  "Navigation menu",
  "VulnRadar logo",
];

/** The English chrome names found as an aria-label, alt or title in `html`. */
export function englishLabelsIn(html: string): string[] {
  const found: string[] = [];
  for (const attribute of ["aria-label", "alt", "title"]) {
    for (const match of html.matchAll(
      new RegExp(`\\b${attribute}="([^"]*)"`, "g"),
    )) {
      if (ENGLISH_CHROME_NAMES.includes(match[1])) {
        found.push(`${attribute}="${match[1]}"`);
      }
    }
  }
  return found;
}

/** Visible text, tags stripped, for a sentence that is not an attribute. */
export function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}
