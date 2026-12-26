import ts from "typescript";
import { CATALOG } from "@/lib/i18n/messages/catalog";

/**
 * A profile component's source with every `t("key")` call replaced by the
 * English sentence the catalog holds for it, so a test that reads what the
 * surface says (a hint's wording, which switch it names) keeps reading
 * sentences after the words moved out of the JSX. Only translators opened on
 * the profile namespace (or `prefix`) are replaced; anything else is left as written.
 */
export function englishSource(source: string, prefix = "profile"): string {
  const sf = ts.createSourceFile(
    "x.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const namespaces = new Map<string, string>();
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      node.initializer.expression.text === "useTranslations"
    ) {
      const [arg] = node.initializer.arguments;
      if (arg && ts.isStringLiteral(arg) && arg.text.startsWith(prefix)) {
        namespaces.set(node.name.text, arg.text);
      }
    }
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const english = CATALOG.en as unknown as Record<string, unknown>;
  const lookup = (path: string): string | null => {
    let found: unknown = english;
    for (const part of path.split(".")) {
      if (found === null || typeof found !== "object") return null;
      found = (found as Record<string, unknown>)[part];
    }
    return typeof found === "string" ? found : null;
  };

  const edits: Array<[number, number, string]> = [];
  for (const call of calls) {
    const callee = call.expression;
    const name = ts.isIdentifier(callee)
      ? callee.text
      : ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression)
        ? callee.expression.text
        : "";
    const namespace = namespaces.get(name);
    const [key] = call.arguments;
    if (!namespace || !key || !ts.isStringLiteral(key)) continue;
    const text = lookup(`${namespace}.${key.text}`);
    if (text === null) continue;
    // Rich tags are markup around words, not words.
    edits.push([
      call.getStart(sf),
      call.getEnd(),
      JSON.stringify(text.replace(/<\/?\w+>/g, "")),
    ]);
  }
  // Inner calls first would shift outer offsets, so drop any call that sits
  // inside another replaced one.
  const kept = edits.filter(
    ([start, end]) =>
      !edits.some(
        ([s, e]) => (s < start && e >= end) || (s <= start && e > end),
      ),
  );
  kept.sort((a, b) => b[0] - a[0]);
  let out = source;
  for (const [start, end, text] of kept) {
    out = out.slice(0, start) + text + out.slice(end);
  }
  return out;
}
