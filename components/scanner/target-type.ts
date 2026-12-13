import { confidenceLabel } from "@/lib/scanner/confidence";

/**
 * What the scanner thinks a target is, as the result, history and scan form
 * show it. The ids are the ones POST /api/v4/scan accepts as `targetType` and
 * GET /api/v4/history accepts as `?type=`. "unknown" is something the
 * classifier can answer but a person cannot pick.
 */
export const TARGET_TYPES = [
  "website",
  "spa",
  "static-site",
  "rest-api",
  "graphql",
  "openapi-api",
  "grpc-web",
  "mail-only",
  "dns-only",
  "redirect-only",
] as const;

export type TargetType = (typeof TARGET_TYPES)[number];

/** Message-key suffix for a type: "rest-api" -> "RestApi". */
export function targetTypeKey(type: TargetType): string {
  return type
    .split("-")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
}

export function isTargetType(value: unknown): value is TargetType {
  return (
    typeof value === "string" &&
    (TARGET_TYPES as readonly string[]).includes(value)
  );
}

export type TargetConfidence = "high" | "medium" | "low";

/** result.target, read out of a stored result. */
export interface ResultTarget {
  /** A known type, or null when the classifier could not tell. */
  type: TargetType | null;
  confidence: TargetConfidence;
  /** True when the person chose the type (target_type_source "user"). */
  setByUser: boolean;
  /** What the classifier itself answered, kept when the person overrode it. */
  detected: TargetType | null;
  /** Plain-text lines that led to the type. Never markup. */
  evidence: string[];
}

export interface NotApplicableCheck {
  id: string;
  title: string;
  reason: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readConfidence(raw: unknown): TargetConfidence {
  if (raw === "high" || raw === "medium" || raw === "low") return raw;
  return typeof raw === "number" && Number.isFinite(raw)
    ? confidenceLabel(raw)
    : "high";
}

/**
 * The stored result's `target`, checked rather than trusted: a scan from before
 * classification has none, and the object is read back from JSON.
 */
export function readResultTarget(result: unknown): ResultTarget | null {
  const raw = asRecord(asRecord(result)?.target);
  if (!raw) return null;
  const type = isTargetType(raw.type) ? raw.type : null;
  const setByUser = raw.source === "user";
  const detectedType = asRecord(raw.detected)?.type ?? raw.detected;
  return {
    type,
    confidence: readConfidence(raw.confidence),
    setByUser,
    detected: isTargetType(detectedType)
      ? detectedType
      : setByUser
        ? null
        : type,
    // The engine stores { signal, detail }; the detail is the sentence.
    evidence: Array.isArray(raw.evidence)
      ? raw.evidence
          .map((line) =>
            typeof line === "string" ? line : asRecord(line)?.detail,
          )
          .filter((line): line is string => typeof line === "string")
      : [],
  };
}

/** The checks the profile marked not applicable, each with its reason. */
export function readNotApplicable(result: unknown): NotApplicableCheck[] {
  const raw = asRecord(result)?.notApplicable;
  if (!Array.isArray(raw)) return [];
  const rows: NotApplicableCheck[] = [];
  for (const item of raw) {
    const entry = asRecord(item);
    // The API sends { id, title, reason }; a stored result keeps the whole
    // finding as { finding, reason }.
    const row = asRecord(entry?.finding) ?? entry;
    if (!row || typeof row.id !== "string" || typeof row.title !== "string") {
      continue;
    }
    rows.push({
      id: row.id,
      title: row.title,
      reason: typeof entry?.reason === "string" ? entry.reason : "",
    });
  }
  return rows;
}

/**
 * The answer of PATCH history/[id]/target-type: the new type, and the
 * categories the scan skipped under its old one (they never ran, so only a
 * new scan can look at them).
 */
export interface TargetTypeChange {
  type: TargetType;
  skippedCategories: string[];
}

export function readTargetTypeChange(
  body: unknown,
  type: TargetType,
): TargetTypeChange {
  const raw = asRecord(body);
  const skipped = raw?.skippedCategories;
  return {
    type,
    skippedCategories: Array.isArray(skipped)
      ? skipped.filter((name): name is string => typeof name === "string")
      : [],
  };
}

/** A history row as the type column and filter see it. */
export interface RowWithType {
  targetType?: string | null;
  scanType?: string | null;
}

/** "repo" for a repository scan, a known type, or null (unclassified). */
export function rowTypeKey(row: RowWithType): TargetType | "repo" | null {
  if (row.scanType === "github") return "repo";
  return isTargetType(row.targetType) ? row.targetType : null;
}
