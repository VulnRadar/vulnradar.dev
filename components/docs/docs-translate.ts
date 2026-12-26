import {
  cloneElement,
  createElement,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { ContactBy } from "@/app/legal/contact-by";
import { LegalChangeNote } from "@/components/legal/legal-change-note";
import { LegalPageHeading } from "@/components/legal/legal-page-header";
import { LegalSection } from "@/components/legal/legal-section";
import { LegalDate, LegalValue } from "@/components/legal/legal-value";
import { Callout } from "@/components/shared/callout";
import { CodeBlock } from "./docs-code-block";
import { DocsCodeTabs } from "./docs-code-tabs";
import { InlineCode } from "./docs-inline-code";
import { slugifyHeading } from "./docs-prose";
import { DocsSubSection } from "./docs-section";

/**
 * The docs and the legal pages in another language, without the pages knowing.
 *
 * A page stays the English JSX it is. This walks the tree the page returns and
 * hands each block of text to `translate` as one message, in which the
 * elements inside the sentence are numbered:
 *
 *   Go to <1/>. The list is under <2>the add form</2>.
 *
 * and puts the original elements back where the translation has their numbers.
 * A translation is only ever text between elements the page already had, so it
 * cannot bring an element, a link or an attribute of its own. The extractor
 * (scripts/docs/extract-translations.mjs) runs this same function to list the
 * messages, which is why it knows nothing about files or languages.
 */
export type TranslateMessage = (english: string) => string | undefined;

/** Never read, never changed. */
const CODE = new Set<unknown>([
  InlineCode,
  LegalValue,
  LegalDate,
  "code",
  "pre",
  "kbd",
  "samp",
  "script",
  "style",
]);

/**
 * Called where it stands in a sentence: which words it says depends on the
 * deployment, so they are the sentence's and not a slot in it.
 */
const INLINED = new Set<unknown>([ContactBy]);

/** Inside a sentence, a message of its own. */
const BLOCKS = new Set<unknown>("p ul ol dl table div h2 h3 h4".split(" "));

/**
 * Server components read through their props like client ones, because what
 * they render is not all prose: highlighted code, a label from the app's own
 * translations.
 */
const BY_PROPS = new Set<unknown>([
  Callout,
  CodeBlock,
  DocsCodeTabs,
  LegalChangeNote,
  LegalPageHeading,
  LegalSection,
]);

/** The props that hold words, on any component, and the ones that hold those. */
const TEXT_PROPS = new Set(
  (
    "title description header caption label reason summary time need costs " +
    "app api settings content body auth alt aria-label placeholder " +
    "steps tabs columns stats params fields endpoints errors notes bodyParams " +
    "queryParams pathParams groups rows data cells items"
  ).split(" "),
);

/** Table rows, whose keys are the page's own, and figures ("30 days"). */
const EVERY_KEY = new Set(["data", "cells", "stats"]);

type Props = Record<string, unknown> & { children?: ReactNode };
type Component = (props: Props) => ReactNode;

const TAG = /<(\/?)(\d+)(\/?)>/;
const TAGS = /<\/?\d+\/?>/g;

/**
 * A component whose own words have to be reached by calling it: one written in
 * a docs page, or a server component of components/docs. A client component
 * cannot be called from here, so its words come in through its props or from
 * useDocsText.
 */
function isCallable(type: unknown): type is Component {
  return (
    typeof type === "function" &&
    (type as { $$typeof?: symbol }).$$typeof !==
      Symbol.for("react.client.reference") &&
    !BY_PROPS.has(type)
  );
}

/** `<span>` with nothing on it only holds text together. */
const isTransparent = (node: ReactElement<Props>) =>
  node.type === Fragment ||
  (node.type === "span" && Object.keys(node.props).join() === "children");

function hasText(node: ReactNode): boolean {
  if (typeof node === "string") return node.trim() !== "";
  if (typeof node === "number") return true;
  if (Array.isArray(node)) return node.some(hasText);
  return (
    isValidElement<Props>(node) &&
    isTransparent(node) &&
    hasText(node.props.children)
  );
}

const asArray = (node: ReactNode): ReactNode[] =>
  Array.isArray(node) ? node : [node];

/**
 * Whether a translation has exactly the elements of its English text, properly
 * nested. One that does not is not shown.
 */
export function fitsEnglish(english: string, translation: string): boolean {
  const tags = translation.match(TAGS) ?? [];
  const expected = english.match(TAGS) ?? [];
  if ([...tags].sort().join() !== [...expected].sort().join()) return false;
  const open: string[] = [];
  for (const tag of tags) {
    const [, closes, n, empty] = TAG.exec(tag)!;
    if (closes) {
      if (open.pop() !== n) return false;
    } else if (!empty) open.push(n);
  }
  return open.length === 0;
}

export function translateDocsTree(
  root: ReactNode,
  translate: TranslateMessage,
): ReactNode {
  function sentence(content: ReactNode): ReactNode[] {
    const slots: ReactElement<Props>[] = [];

    function encode(node: ReactNode): string {
      if (typeof node === "string" || typeof node === "number") {
        return String(node);
      }
      if (Array.isArray(node)) return node.map(encode).join("");
      if (!isValidElement<Props>(node)) return "";
      if (isTransparent(node)) return encode(node.props.children);
      if (INLINED.has(node.type)) {
        return encode((node.type as Component)(node.props));
      }
      const n = slots.push(node);
      if (!CODE.has(node.type) && !BLOCKS.has(node.type)) {
        const inner = encode(node.props.children);
        if (/\p{L}|\d/u.test(inner.replace(TAGS, ""))) {
          return `<${n}>${inner}</${n}>`;
        }
        slots.length = n;
      }
      return `<${n}/>`;
    }

    function decode(text: string): ReactNode[] {
      const open: { slot?: ReactElement<Props>; out: ReactNode[] }[] = [
        { out: [] },
      ];
      for (const part of text.split(/(<\/?\d+\/?>)/)) {
        const [, closes, n, empty] = TAG.exec(part) ?? [];
        const slot = slots[Number(n) - 1];
        const { out } = open[open.length - 1];
        if (!slot) {
          if (part) out.push(part);
        } else if (closes) {
          open.pop();
          open[open.length - 1].out.push(withContent(slot, out));
        } else if (empty) out.push(walk(slot));
        else open.push({ slot, out: [] });
      }
      return open[0].out;
    }

    const raw = encode(content).replace(/[ \t\r\n]+/g, " ");
    const english = raw.trim();
    const translation = english ? translate(english) : undefined;
    const fits = translation !== undefined && fitsEnglish(english, translation);
    // English goes through the same rebuild: a sentence nobody has translated
    // can still hold a list or a menu path that somebody has.
    return decode(raw.replace(english, () => (fits ? translation : english)));
  }

  const walkText = (text: string) =>
    hasText(text) ? sentence(text).join("") : text;

  function walkValue(value: unknown, everyKey = false): unknown {
    if (typeof value === "string") {
      // One lower-case word in a table is a field, a value or a key.
      return everyKey && /^[a-z-]+$/.test(value) ? value : walkText(value);
    }
    if (Array.isArray(value)) {
      return value.map((item) => walkValue(item, everyKey));
    }
    if (isValidElement(value)) return walk(value);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, held]) => [
        key,
        everyKey || TEXT_PROPS.has(key)
          ? walkValue(held, everyKey || EVERY_KEY.has(key))
          : held,
      ]),
    );
  }

  /** The element again, its text props translated, around new children. */
  function withContent(
    node: ReactElement<Props>,
    children: ReactNode[],
  ): ReactElement {
    const { children: _english, ...rest } = node.props;
    const next = walkValue(rest) as Props;
    // Its anchor is a slug of the title, and a link must not depend on the
    // language of whoever made it.
    if (node.type === DocsSubSection && !rest.id) {
      next.id = slugifyHeading(String(rest.title));
    }
    return cloneElement(node, next, ...children);
  }

  function walk(node: ReactNode): ReactNode {
    if (typeof node === "string") return walkText(node);
    if (Array.isArray(node)) {
      return hasText(node)
        ? createElement(Fragment, null, ...sentence(node))
        : createElement(Fragment, null, ...node.map(walk));
    }
    if (!isValidElement<Props>(node) || CODE.has(node.type)) return node;
    const { type, props, key } = node;
    if (isCallable(type)) {
      const output = walk(type(props));
      return key === null ? output : createElement(Fragment, { key }, output);
    }
    const { children } = props;
    if (children === undefined) return withContent(node, []);
    return withContent(
      node,
      hasText(children) ? sentence(children) : asArray(children).map(walk),
    );
  }

  return walk(root);
}
