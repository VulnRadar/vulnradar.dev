import { createHash } from "node:crypto";
import pool from "@/lib/database/db";
import { logError } from "@/lib/logging/log";
import { askForTranslation } from "@/lib/ai/translate";
import { resolveServerEndpoint } from "@/lib/ai/verify-findings";
import { LOCALE_ENGLISH_NAMES, type Locale } from "@/lib/i18n/config";
import type { CheckDef } from "@/lib/scanner/registry";

/**
 * A finding's text in the reader's language, on demand.
 *
 * Only the check's own words are translated: the title, description, risk,
 * explanation and fix steps that every finding of that check shares. Evidence,
 * excerpts, URLs, code examples, ids and the AI verifier's reasons are never
 * sent. They come from the scanned site, and text a target wrote must not
 * reach a model as instructions; code must not change at all.
 *
 * Same rules as support translation (lib/support/translate.ts): the operator's
 * provider pays, a stored translation is never regenerated, and anything that
 * goes wrong shows English, which is what the finding showed before this
 * existed. Rows are keyed by a hash of the English, so editing a check's text
 * makes a new row rather than serving a translation of the old one.
 */

export const TRANSLATED_FIELDS = [
  "title",
  "description",
  "riskImpact",
  "explanation",
  "fixSteps",
] as const;

export interface FindingTextFields {
  title: string;
  description: string;
  riskImpact: string;
  explanation: string;
  fixSteps: string[];
}

/** Room for a long check in a verbose language, and a cap on the bill. */
const MAX_TRANSLATION_TOKENS = 4000;

/** A translation may run longer than the English, but not this much longer. */
const MAX_LENGTH_RATIO = 3;

/**
 * Markup a model likes to add on its own. A translation may carry one of these
 * only when the English already does (a check about `<script>` tags names one).
 */
const MARKUP = /<\/?[a-z!][^>]*>|```|\*\*|\]\(https?:|^#{1,6}\s|^\s*[-*]\s/gim;

/** The allowlisted fields of a check, and nothing else it carries. */
export function englishFields(def: CheckDef): FindingTextFields {
  return {
    title: def.title,
    description: def.description,
    riskImpact: def.riskImpact,
    explanation: def.explanation,
    fixSteps: [...def.fixSteps],
  };
}

/** sha256 of the English, in TRANSLATED_FIELDS order. */
export function sourceHash(fields: FindingTextFields): string {
  return createHash("sha256")
    .update(JSON.stringify(TRANSLATED_FIELDS.map((key) => fields[key])))
    .digest("hex");
}

function translateSystem(target: Locale): string {
  const language = LOCALE_ENGLISH_NAMES[target];
  return `You translate the text of a web security finding from English into ${language}.

The input is a JSON object. Answer with a JSON object with exactly the same keys, each value translated, and nothing else: no preamble, no notes, no code fence.
- "fixSteps" is an array. Keep the same number of steps in the same order.
- Keep the meaning and the plain, direct tone. Do not add, drop, soften or summarize anything.
- No markup: no HTML, no Markdown, no bullet characters.
- Leave these exactly as they are: URLs, file paths, HTTP header names and values, status codes, cookie and attribute names, code, commands, CLI flags, configuration keys, environment variables, finding and check IDs, CVE and CWE IDs, product, company, plan and service names, and the example host example.com and the address 203.0.113.10.
- Numbers stay numbers.`;
}

function markupIn(text: string): string[] {
  return text.match(MARKUP) ?? [];
}

function fieldText(value: string | string[]): string {
  return Array.isArray(value) ? value.join("\n") : value;
}

/**
 * The model's answer as fields, or null when it is not a faithful
 * translation of `english`: another set of keys, a different number of fix
 * steps, an empty value, a field more than three times as long as the
 * English, or markup the English does not have.
 */
export function parseTranslation(
  answer: string,
  english: FindingTextFields,
): FindingTextFields | null {
  const body = answer
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join() !== [...TRANSLATED_FIELDS].sort().join()) return null;

  const steps = record.fixSteps;
  if (
    !Array.isArray(steps) ||
    steps.length !== english.fixSteps.length ||
    !steps.every((step) => typeof step === "string" && step.trim())
  ) {
    return null;
  }

  const text = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  const title = text(record.title);
  const description = text(record.description);
  const riskImpact = text(record.riskImpact);
  const explanation = text(record.explanation);
  if (!title || !description || !riskImpact || !explanation) return null;
  const out: FindingTextFields = {
    title,
    description,
    riskImpact,
    explanation,
    fixSteps: steps.map((step: string) => step.trim()),
  };

  for (const key of TRANSLATED_FIELDS) {
    const source = fieldText(english[key]);
    const translated = fieldText(out[key]);
    if (translated.length > source.length * MAX_LENGTH_RATIO) return null;
    const allowed = new Set(markupIn(source));
    if (markupIn(translated).some((token) => !allowed.has(token))) return null;
  }
  return out;
}

function isStoredFields(value: unknown): value is FindingTextFields {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    TRANSLATED_FIELDS.every((key) => key in record) &&
    Array.isArray(record.fixSteps)
  );
}

/** The stored translation for this English source, if one exists. */
export async function readCachedFindingTranslation(
  checkId: string,
  locale: Locale,
  hash: string,
): Promise<FindingTextFields | null> {
  const { rows } = await pool.query<{ fields: unknown }>(
    `SELECT fields FROM finding_translations
      WHERE check_id = $1 AND locale = $2 AND source_hash = $3`,
    [checkId, locale, hash],
  );
  const fields = rows[0]?.fields;
  return isStoredFields(fields) ? fields : null;
}

/**
 * A check's stored text for its own page, or null for English: none stored
 * yet, or no database to ask.
 */
export async function storedCheckGuide(
  def: CheckDef,
  locale: Locale,
): Promise<FindingTextFields | null> {
  try {
    return await readCachedFindingTranslation(
      def.id,
      locale,
      sourceHash(englishFields(def)),
    );
  } catch (error) {
    logError("Check guide", `translation of ${def.id} not read`, error);
    return null;
  }
}

/**
 * Ask the operator's model, validate, store. Null when there is no provider,
 * the model refused or timed out, or the answer failed validation.
 *
 * Two readers can miss the cache at once. The row is written with ON CONFLICT
 * DO NOTHING and the loser reads the winner's row back, so both see the same
 * words and the stored one is never overwritten.
 */
export async function generateFindingTranslation(
  checkId: string,
  english: FindingTextFields,
  locale: Locale,
  hash: string,
): Promise<FindingTextFields | null> {
  const endpoint = await resolveServerEndpoint();
  if (!endpoint) return null;

  const translation = await askForTranslation(
    endpoint,
    {
      system: translateSystem(locale),
      original: JSON.stringify(english),
      target: locale,
      maxTokens: MAX_TRANSLATION_TOKENS,
    },
    (answer) => parseTranslation(answer, english),
  );
  if (!translation) return null;
  const { value: fields, model } = translation;

  try {
    const inserted = await pool.query(
      `INSERT INTO finding_translations (check_id, locale, source_hash, fields, model)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (check_id, locale, source_hash) DO NOTHING
       RETURNING check_id`,
      [checkId, locale, hash, JSON.stringify(fields), model],
    );
    if (inserted.rowCount === 0) {
      return (
        (await readCachedFindingTranslation(checkId, locale, hash)) ?? fields
      );
    }
  } catch (err) {
    // This reader still gets the translation; the next one pays for another
    // call. Logged because a cache that never writes shows up as a bill.
    logError("i18n", "could not cache a finding translation", err, {
      checkId,
      locale,
    });
  }
  return fields;
}
