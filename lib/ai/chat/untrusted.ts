/**
 * Shaping for text the assistant reads but nobody on our side wrote: what a
 * scanner lifted from a target, a finding title built from a banner or a DNS
 * record, the URL a teammate typed. The model is told such fields are data,
 * and this is what makes that claim hold up: the characters that hide or
 * reorder text on screen are gone, the length is bounded, and nothing in the
 * field can close the envelope an account tool's result travels in.
 *
 * It lowers the injection risk, it does not remove it. The controls that do
 * are that every tool is read-only and that the reply's links and images are
 * filtered on the way out (links.ts).
 */

/** The tag account tool results are wrapped in (accountToolOutput). */
const FENCE_TAG = "tool_result";

// ANSI and other escape sequences: CSI (ESC [ or the one-byte C1 form),
// OSC up to BEL or ST, then any other two-byte ESC sequence. Removed whole,
// so "ESC[31m" does not leave "[31m" behind once the ESC itself is stripped.
// The escapes are spelled out because the characters are invisible.
const ESCAPE_SEQUENCE =
  // oxlint-disable-next-line no-control-regex -- removing them is the point
  /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[@-_]/g;

// C0 and C1 controls except tab and newline, DEL, zero-width characters,
// bidi overrides and isolates, and the byte order mark. These are the
// characters that make text read differently to a person than to a model.
const INVISIBLE =
  // oxlint-disable-next-line no-control-regex -- removing them is the point
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

// The Unicode tag block: invisible on screen, but a model reads each one as
// the ASCII letter it shadows, so a whole instruction can ride in it.
const TAG_CHARACTERS = /[\u{e0000}-\u{e007f}]/gu;

// "<tool_result", "</tool_result", with whitespace or invisible characters
// between the pieces, and with the full-width and small-form "<" a model
// reads as the same tag.
const FENCE = new RegExp(
  `[<\\uff1c\\ufe64][\\s\\u200b-\\u200f\\u2060\\ufeff]*(/?)[\\s\\u200b-\\u200f\\u2060\\ufeff]*${FENCE_TAG}`,
  "gi",
);

/**
 * Rewrites anything that would open or close the result envelope, so a
 * target cannot end the data block early and write text that reads as ours.
 * Safe to run over serialised JSON: the replacement adds no quote or
 * backslash.
 */
export function neutraliseFence(text: string): string {
  return text.replace(FENCE, `($1${FENCE_TAG}`);
}

/** Escape sequences and the characters that hide or reorder text, removed. */
export function stripHiddenText(text: string): string {
  return text
    .replace(ESCAPE_SEQUENCE, "")
    .replace(INVISIBLE, "")
    .replace(TAG_CHARACTERS, "");
}

/**
 * Untrusted text as the model should see it: escapes and invisible
 * characters removed, runs of blank lines collapsed to one, the envelope tag
 * neutralised, and at most `max` characters.
 */
export function untrusted(text: unknown, max: number): string {
  const clean = neutraliseFence(stripHiddenText(String(text ?? "")))
    .replace(/(?:[ \t]*\n){3,}/g, "\n\n")
    .trim();
  if (clean.length <= max) return clean;
  // Do not end on half of a surrogate pair.
  let cut = max - 3;
  if (/[\ud800-\udbff]/.test(clean.charAt(cut - 1))) cut -= 1;
  return `${clean.slice(0, Math.max(cut, 0))}...`;
}

/**
 * What an account tool hands the model: its JSON inside a labelled envelope.
 * The label is what the prompt's rule on scan data points at, and the fence
 * pass over the whole JSON covers every field, including the ones that are
 * the reader's own and were not shaped one by one.
 */
export function accountToolOutput(tool: string, output: unknown) {
  return {
    type: "text" as const,
    value: `<${FENCE_TAG} tool="${tool}" trust="data">${neutraliseFence(
      JSON.stringify(output) ?? "null",
    )}</${FENCE_TAG}>`,
  };
}
