import type { Vulnerability } from "./types";

/**
 * The part of a finding that getSafetyRating and getDangerScore read, plus the
 * two fields strangerVisible (lib/shared/stranger-view.ts) decides on.
 */
export type RatingFinding = Pick<
  Vulnerability,
  | "id"
  | "severity"
  | "category"
  | "cveIds"
  | "aiVerdict"
  | "aiConfidence"
  | "confidence"
  | "confidenceFactors"
>;

/**
 * A scan's `findings` column cut down to the fields a safety rating needs.
 *
 * A stored finding also carries its description, explanation, fix steps and
 * code examples, which makes the column tens of KB per scan. A list that only
 * wants one verdict per row should not ship all of that to Node and parse it.
 *
 * Refers to the bare column `findings`, so it works against scan_history and
 * host_reputation alike, in a query where only one table in scope has that
 * column. tests/lib/scanner/rating-findings-sql.test.ts fails if the rating
 * code starts reading a field this leaves out. The confidence and its factors
 * are in it because the grade weighs a finding by how sure the scanner is: a
 * list without them would grade a site differently from its own result page.
 */
export const RATING_FINDINGS_SQL = `(SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', e->>'id',
    'severity', e->>'severity',
    'category', e->>'category',
    'cveIds', e->'cveIds',
    'aiVerdict', e->'aiVerdict',
    'aiConfidence', e->'aiConfidence',
    'confidence', e->'confidence',
    'confidenceFactors', e->'confidenceFactors')), '[]'::jsonb)
  FROM jsonb_array_elements(COALESCE(findings, '[]'::jsonb)) e)`;
