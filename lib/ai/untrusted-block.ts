import { randomBytes } from "node:crypto";
import { stripHiddenText } from "@/lib/ai/chat/untrusted";

/** An id for the marker lines, which the text between them cannot know. */
export const newBlockId = () => randomBytes(8).toString("hex");

/**
 * Text the scanned site (or a repository, or whoever ran the scan) chose,
 * wrapped so a model reads it as data.
 *
 * It used to be pasted into prompts as bare "title: ..." and "evidence: ..."
 * lines, so a page could print a line of its own ("live_probe: ...", or a
 * sentence addressed to the model) and have it read as part of the question.
 * Here it is one JSON value, which has no raw line breaks, between marker
 * lines carrying an id drawn per call: the text cannot end the block, because
 * it cannot know the id. The system prompt says what the markers mean.
 *
 * JSON.stringify keeps tag characters and bidi overrides as they are, so every
 * string is stripped of those first, the same way the chat's own tool results
 * are.
 */
export function untrustedBlock(data: unknown, id = newBlockId()): string {
  return `<<<SCAN_DATA ${id}>>>\n${JSON.stringify(data, (_key, value) => (typeof value === "string" ? stripHiddenText(value) : value), 2)}\n<<<END_SCAN_DATA ${id}>>>`;
}
