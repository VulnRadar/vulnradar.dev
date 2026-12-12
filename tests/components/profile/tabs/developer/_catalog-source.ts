import { readFileSync } from "node:fs";
import path from "node:path";
import { flatten, type Tree } from "../../../../lib/i18n/_messages";

const ROOT = path.resolve(__dirname, "../../../../..");
const EN = flatten(
  JSON.parse(
    readFileSync(
      path.join(ROOT, "lib/i18n/messages/en/profileDeveloper.json"),
      "utf8",
    ),
  ) as Tree,
);

/**
 * A Developer-tab source file with every `t("some.key", ...)` call replaced by
 * the English sentence behind it, as a string literal.
 *
 * The suites that read these components as text (to prove a hint was moved, a
 * control is wired, a label exists) were written when the words sat in the
 * JSX. They still ask the same questions of the same words; this puts the
 * words back where they look. The placeholders stay as written
 * ("Team for {name}"), and a call whose key is built at run time is left alone.
 */
export function withCatalog(source: string): string {
  let out = "";
  let at = 0;
  const call = /\bt(?:\.rich)?\(\s*"([A-Za-z][\w.-]*)"/g;
  for (let m = call.exec(source); m; m = call.exec(source)) {
    const text = EN.get(m[1]);
    if (text === undefined) continue;
    // Find the matching close paren of the call.
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < source.length && depth > 0; i++) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") depth--;
    }
    out += source.slice(at, m.index) + JSON.stringify(text);
    at = i;
    call.lastIndex = i;
  }
  return out + source.slice(at);
}

/** Read a repo file with its `t("key")` calls resolved to English. */
export function readWithCatalog(rel: string): string {
  return withCatalog(readFileSync(path.join(ROOT, rel), "utf8"));
}
