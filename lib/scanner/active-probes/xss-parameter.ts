import { randomBytes } from "node:crypto";
import { stripTagElements } from "../checks/_tag-scan";
import { tokenize, type StartTagToken } from "../html/tokenizer";
import type { Vulnerability } from "../types";
import type { ProbeAnswer, ProbeContext } from "./context";
import { buildFinding } from "./shared";

/** Where an address starting "javascript:" runs when it is opened. */
const OPENS_ADDRESS = new Set([
  "a href",
  "area href",
  "iframe src",
  "form action",
  "button formaction",
  "input formaction",
]);

interface Escape {
  /** Said in the evidence: where the value was printed. */
  where: string;
  value: string;
  escaped: (tag: StartTagToken) => boolean;
}

/** The page as a browser with scripts on reads it. noscript and template hold
 *  nothing that runs, and only HTML that is not a redirect is ever shown. */
function read({ status, headers, body }: ProbeAnswer) {
  if (status >= 300 && status < 400) return [];
  if (!/^text\/html/i.test(headers.get("content-type") ?? "")) return [];
  return tokenize(stripTagElements(body, ["noscript", "template"]));
}

/**
 * For each kind of place the word came back in, the one value that would get
 * out of it. shortcut: a value inside a script is only tried with </script>,
 * so a string whose quotes are not escaped but whose < is goes unseen; that
 * needs a JavaScript parser.
 */
function escapes(answer: ProbeAnswer, word: string): Escape[] {
  const found = new Map<string, Escape>();
  const isTag = (tag: StartTagToken) => tag.tag === word;
  let rawTag = "";
  for (const token of read(answer)) {
    if (token.kind === "start") {
      rawTag = token.tag;
      for (const [name, value] of Object.entries(token.attrs)) {
        const inName = name.includes(word);
        if (!inName && !value.includes(word)) continue;
        found.set("attribute", {
          where: `the ${inName ? "attributes" : `${name} attribute`} of <${token.tag}>`,
          // Closes either quote, or none, and adds an attribute.
          value: `${word}" ${word} ' ${word} `,
          escaped: (tag) => word in tag.attrs,
        });
        const place = `${token.tag} ${name}`;
        if (OPENS_ADDRESS.has(place) && value.trim().startsWith(word))
          found.set(place, {
            where: `the start of the ${name} of <${token.tag}>`,
            value: `javascript:${word}`,
            escaped: (tag) =>
              tag.tag === token.tag &&
              !!tag.attrs[name]?.trim().startsWith(`javascript:${word}`),
          });
      }
    } else if (token.kind === "end") {
      rawTag = "";
    } else if (token.kind === "comment" && token.text.includes(word)) {
      found.set("comment", {
        where: "a comment",
        value: `--><${word}>`,
        escaped: isTag,
      });
    } else if (token.kind === "text" && token.text.includes(word)) {
      // The parser gives a script, a title or a textarea its content as text.
      const inside = /^(?:script|style|title|textarea|xmp|iframe)$/.test(rawTag)
        ? rawTag
        : "";
      found.set(`text ${inside}`, {
        where: inside ? `a <${inside}>` : "the page's text",
        value: `${inside && `</${inside}>`}<${word}>`,
        escaped: isTag,
      });
    }
  }
  return [...found.values()];
}

/**
 * Reflected XSS in a parameter of an address. A harmless random word goes
 * first, and only where it comes back is one value sent per place, made to get
 * out of that place. The answer is then parsed: the word has to have become a
 * tag, an attribute or a javascript: address, which text never does.
 */
export async function checkXssParameterProbe(
  ctx: ProbeContext,
): Promise<Vulnerability[]> {
  const findings: Vulnerability[] = [];
  for (const point of ctx.claim("xss-parameter")) {
    const word = `vr${randomBytes(6).toString("hex")}`;
    const plain = await ctx.send("xss-parameter", point, word);
    if (!plain) continue;
    for (const { where, value, escaped } of escapes(plain, word)) {
      const answer = await ctx.send("xss-parameter", point, value);
      if (!answer) continue;
      const out = read(answer).some((t) => t.kind === "start" && escaped(t));
      if (!out) continue;
      const { origin, pathname } = new URL(point.url);
      const finding = buildFinding(
        "reflected-parameter-xss",
        `${origin}${pathname}`,
        point.param,
        `${origin}${pathname} prints ${point.param} in ${where} without escaping it. Requested with ${point.param}=${value}, the page came back with that value read as markup.`,
        96,
        "Active reflection probe (GET parameter)",
      );
      if (finding) findings.push(finding);
      break;
    }
  }
  return findings;
}
