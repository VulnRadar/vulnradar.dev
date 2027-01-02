import type { PageContext } from "./page-context";

/**
 * The data a framework writes into its page for the browser to start from, as
 * plain values: Next.js, Nuxt, Remix and React Router, SvelteKit, Astro,
 * Inertia, Livewire, and JSON in a script or a data attribute.
 *
 * It is parsed and not searched, so a code example that a documentation page
 * carries along stays a piece of text and never counts as a field.
 */
export interface PageData {
  from: string;
  value: unknown;
}

// shortcut: read per page, raise them if a real page carries more.
const MAX_PIECES = 200;
const MAX_CHARS = 1_000_000;
const MAX_DEPTH = 50;

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The object or list that opens at `from`, up to the bracket that closes it. */
function literalAt(code: string, from: number): string {
  const part = /"(?:[^"\\]|\\.)*"|[{[]|[}\]]/g;
  part.lastIndex = from;
  let depth = 0;
  for (let m = part.exec(code); m; m = part.exec(code)) {
    if (/^[{[]/.test(m[0])) depth++;
    else if (/^[}\]]/.test(m[0]) && --depth === 0)
      return code.slice(from, part.lastIndex);
  }
  return "";
}

/**
 * The literals right after each match. Nothing is read twice: one inside
 * another is skipped, and one that never closes ends the search.
 */
function* literalsAfter(
  code: string,
  opening: RegExp,
): Generator<[opening: RegExpMatchArray, literal: string]> {
  let end = 0;
  for (const m of code.matchAll(opening)) {
    if (m.index < end) continue;
    const from = m.index + m[0].length;
    const literal = literalAt(code, from);
    if (!literal) return;
    end = from + literal.length;
    yield [m, literal];
  }
}

/** A literal as devalue writes it: names without quotes, dates, void 0. */
function parsedLiteral(text: string): unknown {
  return (
    parsed(text) ??
    parsed(
      text.replace(
        /("(?:[^"\\]|\\.)*")|([{,]\s*)([A-Za-z_$][\w$]*)\s*:|void 0|new Date\((\d+)\)/g,
        (_, string?: string, lead?: string, name?: string, date?: string) =>
          string ?? (name ? `${lead}"${name}":` : (date ?? "null")),
      ),
    )
  );
}

/**
 * A flat list whose objects name positions in it, put together again. Nuxt
 * writes `{"password":7}`, React Router `{"_6":7}` with the name at 6 too.
 */
function unflattened(list: unknown): unknown {
  if (!Array.isArray(list)) return list;
  const open = new Set<number>();
  let steps = 0;
  const at = (i: unknown): unknown => {
    if (
      typeof i !== "number" ||
      open.has(i) ||
      open.size > MAX_DEPTH ||
      ++steps > 20_000
    )
      return null;
    const value: unknown = list[i];
    if (typeof value !== "object" || value === null) return value;
    open.add(i);
    const made = Array.isArray(value)
      ? value.map(at)
      : Object.fromEntries(
          Object.entries(value).map(([name, to]) => [
            /^_\d+$/.test(name) ? String(list[Number(name.slice(1))]) : name,
            at(to),
          ]),
        );
    open.delete(i);
    return made;
  };
  return at(0);
}

/** Astro writes every value with its kind in front: [0, "Sam"], [1, [...]]. */
function withoutKinds(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return null;
  const inner = (v: unknown) => withoutKinds(v, depth + 1);
  if (Array.isArray(value))
    return value.length === 2 && typeof value[0] === "number"
      ? inner(value[1])
      : value.map(inner);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, v]) => [name, inner(v)]),
  );
}

const STATE =
  /\b(?:window|self|globalThis)\.(__[A-Za-z]\w{1,40})\s*=\s*(?=[{[])/g;
const SVELTE_DATA = /\bdata:\s*(?=\[\s*(?:null|\{\s*type:))/g;
const FLIGHT = /\bself\.__next_f\.push\(\s*(?=\[)/g;
const STREAMED = /\bstreamController\.enqueue\(\s*("(?:[^"\\]|\\.)*")/g;

function* inScript(code: string, type: string | null): Generator<PageData> {
  if (type && /json/i.test(type)) {
    if (/ld\+json|importmap|speculationrules/i.test(type)) return;
    const value = parsed(code);
    const nuxt =
      Array.isArray(value) && /^\s*\[\s*(?:\[\s*"[A-Z]|\{"\w+":\d)/.test(code);
    yield nuxt
      ? { from: "Nuxt", value: unflattened(withoutWrappers(value)) }
      : { from: "a data script", value };
    return;
  }
  let flight = "";
  for (const [, literal] of literalsAfter(code, FLIGHT)) {
    const push = parsed(literal);
    if (Array.isArray(push) && typeof push[1] === "string") flight += push[1];
  }
  for (const row of flight.split("\n")) {
    const json = /^[0-9a-f]{1,6}:([[{].*)$/.exec(row)?.[1];
    if (json) yield { from: "Next.js", value: parsed(json) };
  }
  for (const m of code.matchAll(STREAMED))
    for (const line of String(parsed(m[1]!)).split("\n"))
      yield { from: "React Router", value: unflattened(parsed(line)) };
  for (const [[, name], literal] of literalsAfter(code, STATE))
    yield { from: name!, value: parsedLiteral(literal) };
  if (code.includes("__sveltekit_"))
    for (const [, literal] of literalsAfter(code, SVELTE_DATA))
      yield { from: "SvelteKit", value: parsedLiteral(literal) };
}

/** Nuxt marks what it made reactive: ["ShallowReactive", 1] stands for 1. */
function withoutWrappers(list: unknown[]): unknown[] {
  const seen = (i: number, depth = 0): unknown => {
    const v = list[i];
    return Array.isArray(v) &&
      typeof v[0] === "string" &&
      typeof v[1] === "number" &&
      depth < 5
      ? seen(v[1], depth + 1)
      : v;
  };
  return list.map((_, i) => seen(i));
}

const DATA_ATTRIBUTE = /^(?:data-|wire:snapshot$|wire:initial-data$|props$)/;

function* inMarkup(ctx: PageContext): Generator<PageData> {
  for (const { tag, attrs } of ctx.elements)
    for (const [name, text] of Object.entries(attrs)) {
      if (!DATA_ATTRIBUTE.test(name) || !/^\s*[{[]/.test(text)) continue;
      const value = parsed(text);
      if (tag === "astro-island")
        yield { from: "Astro", value: withoutKinds(value) };
      else if (name === "data-page") yield { from: "Inertia", value };
      else
        yield {
          from: name.startsWith("wire:") ? "Livewire" : `the ${name} attribute`,
          value,
        };
    }
}

export function* pageData(ctx: PageContext): Generator<PageData> {
  if (!ctx.isHtml || ctx.body.length > MAX_CHARS) return;
  let pieces = 0;
  const all = function* () {
    for (const { src, code, type } of ctx.scripts)
      if (!src) yield* inScript(code, type);
    yield* inMarkup(ctx);
  };
  for (const piece of all()) {
    if (typeof piece.value !== "object" || piece.value === null) continue;
    yield piece;
    if (++pieces >= MAX_PIECES) return;
  }
}
