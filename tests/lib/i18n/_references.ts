/**
 * Which English message keys any source file refers to.
 *
 * Shared by key-parity.test.ts (a report) and tests/repo/i18n-keys-used.test.ts
 * (a gate). It reads source text, not types, so it errs toward "used": a file
 * that opens a namespace and happens to contain the same word as a key (a
 * status of "clean") hides that key from the list.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../..");
export const SOURCE_DIRS = ["app", "components", "hooks", "lib"];
const SKIPPED_DIRS = new Set(["node_modules", ".next"]);
const MESSAGES_PATH = path.join("lib", "i18n", "messages");

interface Source {
  dir: string;
  /** A .ts module (a key table, a helper) rather than a component. */
  isModule: boolean;
  /** Identifier-shaped string literals: "scanner", "nav.scanner". */
  literals: Set<string>;
  /** The static start of a template literal such as `severity${level}`. */
  prefixes: Set<string>;
  /** The static end of one that starts with a value: `${id}.label`. */
  suffixes: Set<string>;
  /** Namespaces this file opens with useTranslations("nav") and the like. */
  namespaces: Set<string>;
  /** Matches data by its English (lib/i18n/from-english.ts). */
  byEnglish: boolean;
}

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (full.includes(MESSAGES_PATH)) continue;
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.(?:tsx?|mjs|jsx?)$/.test(entry.name)) found.push(full);
  }
  return found;
}

const LITERAL = /["'`]([A-Za-z][\w.]*)["'`]/g;
const TEMPLATE_PREFIX = /`([A-Za-z][\w.]*)\$\{/g;
const TEMPLATE_SUFFIX = /`\$\{[^`]*\}(\.[A-Za-z][\w.]*)`/g;
const NAMESPACE_CALL =
  /(?:useTranslations|getTranslations|getTranslator|createTranslator)\(\s*(?:\{[^)]*?namespace:\s*)?["'`]([A-Za-z][\w.]*)["'`]|namespace:\s*["'`]([A-Za-z][\w.]*)["'`]/g;

function readSource(file: string): Source {
  const text = readFileSync(file, "utf8");
  return {
    dir: path.dirname(file),
    isModule: file.endsWith(".ts") || file.endsWith(".mjs"),
    literals: new Set([...text.matchAll(LITERAL)].map((m) => m[1])),
    prefixes: new Set([...text.matchAll(TEMPLATE_PREFIX)].map((m) => m[1])),
    suffixes: new Set([...text.matchAll(TEMPLATE_SUFFIX)].map((m) => m[1])),
    namespaces: new Set(
      [...text.matchAll(NAMESPACE_CALL)].map((m) => m[1] ?? m[2]),
    ),
    byEnglish: text.includes("fromEnglish("),
  };
}

/**
 * Whether a source file refers to the key `namespace.inner`.
 *
 * Either it writes the whole path (`t("nav.scanner")`), or it writes the part
 * after the namespace ("scanner") in a file that opens that namespace. A plain
 * module beside a file that opens it counts as well: a key table such as
 * app/dashboard/scan-announcement.ts holds the `announce*` names, and
 * app/dashboard/page.tsx is what translates them. A component does not borrow
 * its neighbour's namespace, since a word like "clean" turns up in half of them.
 * A name built as a template literal (`severity${level}`) matches by its static
 * start.
 */
function makeIsReferenced(sources: Source[]) {
  const openedIn = new Map<string, Set<string>>();
  for (const source of sources) {
    for (const namespace of source.namespaces) {
      let dirs = openedIn.get(namespace);
      if (!dirs) openedIn.set(namespace, (dirs = new Set()));
      dirs.add(source.dir);
    }
  }

  const everyLiteral = new Set(sources.flatMap((s) => [...s.literals]));
  // A template that spells the namespace itself (`emailDigest.bulkScan.${key}`),
  // as a mail builder does with a translator opened on the whole catalog.
  const fullPrefixes = [
    ...new Set(sources.flatMap((s) => [...s.prefixes])),
  ].filter((prefix) => prefix.includes("."));

  // Who may read a namespace's keys, worked out once and not for every key:
  // the files that open it, and the plain modules beside them.
  const readers = new Map(
    [...openedIn].map(([opened, dirs]) => {
      const own = sources.filter((s) => s.namespaces.has(opened));
      const all = sources.filter(
        (s) => s.namespaces.has(opened) || (s.isModule && dirs.has(s.dir)),
      );
      return [
        opened,
        {
          literals: new Set(all.flatMap((s) => [...s.literals])),
          prefixes: new Set(all.flatMap((s) => [...s.prefixes])),
          suffixes: new Set(own.flatMap((s) => [...s.suffixes])),
          byEnglish: own.some((s) => s.byEnglish),
        },
      ];
    }),
  );

  return (namespace: string, inner: string): boolean => {
    const full = `${namespace}.${inner}`;
    if (everyLiteral.has(full)) return true;
    if (
      fullPrefixes.some(
        (prefix) =>
          prefix.startsWith(`${namespace}.`) && full.startsWith(prefix),
      )
    ) {
      return true;
    }
    // A nested namespace (useTranslations("scan.refusal")) reads the rest of
    // the key ("staffBlocklist") on its own. Only a file that opens it may name
    // a key by its end alone (`${id}.label`): that says little about which key.
    const parts = full.split(".");
    for (let depth = 1; depth < parts.length; depth++) {
      const by = readers.get(parts.slice(0, depth).join("."));
      if (!by) continue;
      const rest = parts.slice(depth).join(".");
      if (by.literals.has(rest)) return true;
      if ([...by.prefixes].some((prefix) => rest.startsWith(prefix)))
        return true;
      if (depth === 1) continue;
      if (by.byEnglish) return true;
      if ([...by.suffixes].some((end) => rest.endsWith(end))) return true;
    }
    return false;
  };
}

/** Whether some file refers to `namespace.inner`; built once, from disk. */
export function loadIsReferenced(): (
  namespace: string,
  inner: string,
) => boolean {
  const sources = SOURCE_DIRS.flatMap((dir) =>
    sourceFiles(path.join(ROOT, dir)),
  ).map(readSource);
  return makeIsReferenced(sources);
}
