/**
 * A code block's HTML with the highlighter's colour spans taken out, so a test
 * that asks whether a snippet is on the page reads the snippet as written
 * rather than as a run of one-token spans. Only the spans the highlighter makes
 * are removed; every other tag stays for the caller to deal with.
 */
export function plainCode(html: string): string {
  return html.replace(
    /<span style="color:var\(--docs-code-[a-z-]+\)">([^<]*)<\/span>/g,
    "$1",
  );
}
