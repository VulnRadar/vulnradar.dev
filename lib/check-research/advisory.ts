/**
 * The one shape every advisory source is parsed into, and the severity code
 * computes from it.
 *
 * Every text field is someone else's writing: an NVD description, a GitHub
 * advisory summary, a CISA product name. It is stored and shown as data, never
 * as markup or instructions, so it passes through stripHiddenText on the way
 * in (escape sequences, bidi overrides and Unicode tag characters gone) and is
 * cut to the column's length. A reference URL is kept as text and never
 * fetched.
 */

import { stripHiddenText } from "@/lib/ai/chat/untrusted";
import { SEVERITY_PRIORITY } from "@/lib/config/constants";
import { severityFromCvssScore } from "@/lib/scanner/cvss";
import type { Severity } from "@/lib/scanner/types";
import {
  MAX_CHECK_REFERENCE_LENGTH,
  MAX_CHECK_TITLE_LENGTH,
} from "@/lib/scanner/version-check-schema";

/**
 * One affected interval, in OSV's semantics: from `introduced` ("0" for the
 * first release) up to `fixed` (exclusive) or `lastAffected` (inclusive), or
 * open-ended when neither is set.
 */
export interface AdvisoryRange {
  introduced: string;
  fixed?: string;
  lastAffected?: string;
}

export interface AdvisoryCvss {
  version: string;
  vector: string;
  score: number;
}

export interface Advisory {
  source: "nvd" | "osv";
  /** The source's own id: a CVE id from NVD, a GHSA or PYSEC id from OSV. */
  id: string;
  cveIds: string[];
  ghsaIds: string[];
  /** The researched product key (see products.ts). */
  product: string;
  ranges: AdvisoryRange[];
  cvss: AdvisoryCvss | null;
  /** The advisory database's own rating, when it gives one. */
  dbSeverity: Severity | null;
  /**
   * A definition's `kev` is `{ dateAdded }` alone: copy that and leave
   * `ransomware` here, since the strict schema refuses an extra key.
   */
  /** What the database published, when `ranges` is only the part of it that can be read. */
  publishedRanges?: AdvisoryRange[];
  kev: { dateAdded: string; ransomware: boolean } | null;
  /** A definition has one `cwe`: the first of these. */
  cwe: string[];
  published: string | null;
  modified: string | null;
  /** Withdrawn by its database, or a Rejected CVE: it can retire a check. */
  withdrawn: boolean;
  title: string;
  summary: string;
  references: string[];
}

/** A definition's title limit, so a copied title is never refused. */
export const TITLE_MAX = MAX_CHECK_TITLE_LENGTH;
export const SUMMARY_MAX = 2000;
export const MAX_REFERENCES = 8;

const CVE_ID = /^CVE-\d{4}-\d{4,}$/;
const GHSA_ID = /^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/;
const CWE_ID = /^CWE-\d{1,5}$/;

/** Text from an advisory, made inert and bounded. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const clean = stripHiddenText(value).replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  // Do not end on half of a surrogate pair.
  let cut = max - 3;
  if (/[\ud800-\udbff]/.test(clean.charAt(cut - 1))) cut -= 1;
  return `${clean.slice(0, cut)}...`;
}

/** The https references only, none longer than a definition takes, cleaned, deduplicated, at most eight. */
export function cleanReferences(urls: readonly unknown[]): string[] {
  const kept = new Set<string>();
  for (const raw of urls) {
    if (typeof raw !== "string") continue;
    const text = stripHiddenText(raw).trim();
    if (text.length > MAX_CHECK_REFERENCE_LENGTH || !URL.canParse(text))
      continue;
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password) continue;
    kept.add(url.href);
    if (kept.size === MAX_REFERENCES) break;
  }
  return [...kept];
}

function ids(values: readonly unknown[], pattern: RegExp): string[] {
  const kept = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const id = value.trim().toUpperCase();
    if (pattern.test(id)) kept.add(id);
  }
  return [...kept];
}

export const cveIdsOf = (values: readonly unknown[]) => ids(values, CVE_ID);
export const cweIdsOf = (values: readonly unknown[]) => ids(values, CWE_ID);

/** GHSA ids keep their lowercase body, which is how GitHub prints them. */
export function ghsaIdsOf(values: readonly unknown[]): string[] {
  const kept = new Set<string>();
  for (const value of values) {
    if (typeof value === "string" && GHSA_ID.test(value.trim())) {
      kept.add(value.trim());
    }
  }
  return [...kept];
}

/** Identical intervals collapsed: OSV lists one per range type. */
export function uniqueRanges(
  ranges: readonly AdvisoryRange[],
): AdvisoryRange[] {
  const seen = new Map<string, AdvisoryRange>();
  for (const range of ranges) {
    const key = `${range.introduced}|${range.fixed ?? ""}|${range.lastAffected ?? ""}`;
    if (!seen.has(key)) seen.set(key, range);
  }
  return [...seen.values()];
}

/**
 * The severity code gives an advisory: the CVSS band, else the database's own
 * rating, else null (an admin sets one before a draft can be approved). A KEV
 * listing raises it to at least high, because exploitation is no longer a
 * question.
 */
export function advisorySeverity(
  advisory: Pick<Advisory, "cvss" | "dbSeverity" | "kev">,
): Severity | null {
  const base = advisory.cvss
    ? severityFromCvssScore(advisory.cvss.score)
    : advisory.dbSeverity;
  if (!advisory.kev) return base;
  if (!base || SEVERITY_PRIORITY[base] < SEVERITY_PRIORITY.high) return "high";
  return base;
}
