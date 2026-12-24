/**
 * The API quality grade: how well built an API looks, A to F, from the items
 * in ./items.ts.
 *
 * It is a second grade, kept apart from the security grade on purpose. It is
 * stored in result_meta.apiQuality and nothing that scores a scan reads it:
 * not scoreFindings, the site grade, the danger score, the badge, the
 * benchmark, alerts or the CI gate. The security grade stays the one grade
 * a badge, a share or a CI gate uses. The docs read the numbers below.
 */

import type { TargetType } from "../types";

export const API_QUALITY_VERSION = 1;

/** The target types an API quality report is about. */
export const API_TARGET_TYPES: ReadonlySet<TargetType> = new Set([
  "rest-api",
  "graphql",
  "openapi-api",
  "grpc-web",
]);

export const API_QUALITY_STATUSES = [
  "pass",
  "warn",
  "fail",
  "not_checked",
  "not_applicable",
] as const;

export type ApiQualityStatus = (typeof API_QUALITY_STATUSES)[number];

export type ApiQualityItemId =
  | "api-quality-authentication"
  | "api-quality-rate-limits"
  | "api-quality-cors"
  | "api-quality-openapi"
  | "api-quality-versioning"
  | "api-quality-error-format"
  | "api-quality-status-codes"
  | "api-quality-content-type"
  | "api-quality-pagination"
  | "api-quality-https"
  | "api-quality-verbose-errors"
  | "api-quality-methods"
  | "api-quality-graphql-introspection"
  | "api-quality-graphql-depth";

/** How much each item counts toward the score. */
export const API_QUALITY_WEIGHTS: Readonly<Record<ApiQualityItemId, number>> = {
  "api-quality-authentication": 3,
  "api-quality-https": 3,
  "api-quality-cors": 2,
  "api-quality-verbose-errors": 2,
  "api-quality-error-format": 2,
  "api-quality-status-codes": 2,
  "api-quality-rate-limits": 2,
  "api-quality-graphql-depth": 2,
  "api-quality-openapi": 1,
  "api-quality-versioning": 1,
  "api-quality-content-type": 1,
  "api-quality-pagination": 1,
  "api-quality-methods": 1,
  "api-quality-graphql-introspection": 1,
};

/** What a checked status is worth, as a share of the item's weight. */
export const STATUS_VALUE: Readonly<
  Record<Extract<ApiQualityStatus, "pass" | "warn" | "fail">, number>
> = { pass: 1, warn: 0.5, fail: 0 };

/** A fail on any of these caps the grade at CAPPED_GRADE, whatever the score. */
export const GRADE_CAPPING_ITEMS: readonly ApiQualityItemId[] = [
  "api-quality-authentication",
  "api-quality-cors",
  "api-quality-https",
  "api-quality-verbose-errors",
];

export const CAPPED_GRADE: ApiQualityGrade = "C";

/** Fewer checked items than this give no grade. */
export const MIN_CHECKED_ITEMS = 5;

export const NOT_ENOUGH_TO_GRADE = "Not enough to grade";

export type ApiQualityGrade = "A" | "B" | "C" | "D" | "F";

/** The lowest score, out of 100, each grade starts at. */
export const GRADE_THRESHOLDS: readonly (readonly [ApiQualityGrade, number])[] =
  [
    ["A", 90],
    ["B", 80],
    ["C", 70],
    ["D", 60],
    ["F", 0],
  ];

export interface GradeOutcome {
  grade: ApiQualityGrade | null;
  /** 0 to 100, or null with no grade. */
  score: number | null;
  /** Why there is no grade, or which failed items capped it. */
  note?: string;
}

const isChecked = (
  status: ApiQualityStatus,
): status is keyof typeof STATUS_VALUE => status in STATUS_VALUE;

/**
 * not_checked and not_applicable items are left out of both sides of the
 * score, so an item the scan could not look at never costs or earns a grade.
 */
export function gradeApiQuality(
  items: readonly { id: ApiQualityItemId; status: ApiQualityStatus }[],
): GradeOutcome {
  const checked = items.filter((i) => isChecked(i.status));
  if (checked.length < MIN_CHECKED_ITEMS)
    return { grade: null, score: null, note: NOT_ENOUGH_TO_GRADE };
  let earned = 0;
  let possible = 0;
  for (const item of checked) {
    const weight = API_QUALITY_WEIGHTS[item.id];
    possible += weight;
    earned += weight * STATUS_VALUE[item.status as keyof typeof STATUS_VALUE];
  }
  const score = Math.round((earned / possible) * 100);
  let grade = GRADE_THRESHOLDS.find(([, min]) => score >= min)![0];
  const capping = checked
    .filter((i) => i.status === "fail" && GRADE_CAPPING_ITEMS.includes(i.id))
    .map((i) => i.id);
  if (capping.length > 0 && (grade === "A" || grade === "B")) {
    grade = CAPPED_GRADE;
    return {
      grade,
      score,
      note: `Capped at ${CAPPED_GRADE} by ${capping.join(", ")}`,
    };
  }
  return { grade, score };
}
