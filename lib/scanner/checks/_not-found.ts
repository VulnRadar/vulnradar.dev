/**
 * Whether a page is the site's own "not found" page, judged by the words in
 * its title or first heading.
 *
 * A single-page app or a framework's catch-all answers every unknown path
 * with its not-found page and a 200, so a check that fires on the path alone
 * ("/admin/...", "/account/...") reads that page as the thing the path names.
 * The words are checked only where a page names itself, never in body text,
 * because a page that discusses 404 errors is not a not-found page.
 */
const NOT_FOUND_WORDS =
  /\b(?:404|not found|could(?: not|n['’]t) find|can(?:not|['’]t) be found|no such page|does(?: not|n['’]t) exist|is missing)\b/i;

const NAMING_ELEMENT = /<(?:title|h1)\b[^>]{0,200}>([^<]{0,200})</gi;

export function looksLikeNotFoundPage(body: string): boolean {
  NAMING_ELEMENT.lastIndex = 0;
  for (const m of body.matchAll(NAMING_ELEMENT)) {
    if (NOT_FOUND_WORDS.test(m[1])) return true;
  }
  return false;
}

/**
 * Whether the answer is a refusal or a miss rather than the resource: a
 * not-found page, or a JSON error document (`{"error": ...}`, or a problem
 * document carrying a 4xx or 5xx status). The detectors that read the shape
 * of a URL are not handed the status, and a URL that drew an error shows
 * nothing about the id in it.
 */
export function looksLikeErrorAnswer(body: string): boolean {
  if (looksLikeNotFoundPage(body)) return true;
  const head = body.slice(0, 400);
  return (
    // `{"error": false, "data": ...}` and `{"errors": []}` wrap a success.
    /^\s*\{\s*"(?:error|errors)"\s*:\s*(?!null\b|false\b|\[\s*\])/i.test(
      head,
    ) ||
    (/^\s*\{/.test(head) && /"status"\s*:\s*[45]\d\d\b/.test(head))
  );
}
