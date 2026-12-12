import { CATALOG } from "@/lib/i18n/messages/catalog";

/**
 * Source-reading suites pin wording and markup straight from a component file.
 * A translated component no longer carries its English in the file: it carries
 * `t("key")`. This puts the English back, from the same catalog, so an
 * assertion about what a heading or a button says is still an assertion about
 * what the English reader sees, and the markup around it is unchanged.
 */
const NAMESPACES = ["result", "scan", "scanForm", "dashboard"] as const;

function flatten(
  value: unknown,
  prefix: string,
  out: Map<string, string>,
): void {
  if (typeof value === "string") {
    out.set(prefix, value);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      flatten(inner, prefix ? `${prefix}.${key}` : key, out);
    }
  }
}

const english = new Map<string, string>();
for (const namespace of NAMESPACES) {
  flatten(CATALOG.en[namespace], "", english);
}

/** The English for a message key, or the key itself when there is none. */
export function englishFor(key: string): string {
  return english.get(key) ?? key;
}

/**
 * `source` with every `t("key")` read back as its English words: a JSX child
 * becomes bare text, an attribute value a quoted string, and a call a string
 * literal. Keys written out as `"errorKind.x.y"` are read back too.
 */
export function withEnglish(source: string): string {
  const has = (key: string) => english.has(key);
  return source
    .replace(/=\{t\("([\w.]+)"\)\}/g, (all, key: string) =>
      has(key) ? `=${JSON.stringify(english.get(key))}` : all,
    )
    .replace(/\{t\("([\w.]+)"(?:,\s*\{[^()]*\})?\)\}/g, (all, key: string) =>
      has(key) ? (english.get(key) as string) : all,
    )
    .replace(/\bt\("([\w.]+)"(?:,\s*\{[^()]*\})?\)/g, (all, key: string) =>
      has(key) ? JSON.stringify(english.get(key)) : all,
    )
    .replace(/"(errorKind\.[\w.]+)"/g, (all, key: string) =>
      has(key) ? JSON.stringify(english.get(key)) : all,
    );
}
