import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { scanBalanced, splitTopLevel } from "./docs-source.mjs";

const NAMESPACE = /\bconst t = useTranslations\("([\w-]+)"\)/;

/**
 * A client docs page keeps its words in a message file. Its source again, with
 * the English of every plain `t("key")` and `t.rich("key", {...})` put back
 * where the page prints it, so the page reads to the compiler like one written
 * in English. A message with a plural stays a call: it counts something only
 * the browser has.
 */
export function inlineMessages(source, root) {
  const namespace = NAMESPACE.exec(source)?.[1];
  const file = join(root, "lib/i18n/messages/en", `${namespace}.json`);
  if (!namespace || !existsSync(file)) return source;
  const messages = JSON.parse(readFileSync(file, "utf8"));

  let out = "";
  let from = 0;
  for (const match of source.matchAll(/(=)?\{\s*t(\.rich)?(\()/g)) {
    const open = match.index;
    if (open < from) continue;
    const call = open + match[0].length - 1;
    const end = scanBalanced(source, call);
    const [key, args = "{}"] = splitTopLevel(source.slice(call + 1, end));
    const name = /^\s*"(\w+)"\s*$/.exec(key)?.[1];
    const english = messages[name];
    const close = /^\s*\}/.exec(source.slice(end + 1));
    if (typeof english !== "string" || /\{\w+,/.test(english) || !close)
      continue;

    const values = new Map(
      splitTopLevel(args.trim().replace(/^\{|\}$/g, "")).flatMap((entry) => {
        const [, id, value] = /^\s*(\w+):\s*([\s\S]+?)\s*$/.exec(entry) ?? [];
        return id ? [[id, value]] : [];
      }),
    );
    const placed = english.replace(/\{(\w+)\}/g, (slot, id) =>
      values.has(id) ? `\${${values.get(id)}}` : slot,
    );
    out += source.slice(from, open);
    if (match[1]) out += `={\`${placed}\`}`;
    else {
      // The element a tag stands for is the one its function returns.
      out += placed
        .replace(/\$\{/g, "{")
        .replace(/<(\w+)>(.*?)<\/\1>/g, (_, tag, inner) =>
          (values.get(tag) ?? inner)
            .replace(/^\([^)]*\)\s*=>\s*/, "")
            .replace(/^\(\s*([\s\S]*?)\s*\)$/, "$1")
            .replace("{chunks}", () => inner),
        );
    }
    from = end + 1 + close[0].length;
  }
  return out + source.slice(from);
}
