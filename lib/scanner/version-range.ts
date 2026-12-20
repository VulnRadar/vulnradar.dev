/**
 * Affected-range arithmetic for version checks.
 *
 * A version is numeric components plus at most one trailing letter, the
 * OpenSSL 1.1.1k form, read through the inventory's normalizeVersion.
 * Anything else is unparseable and never matches: build metadata
 * ("1.2.3+build"), a distro revision ("1.18.0-0ubuntu1"), a milestone
 * ("9.0.0.M1") or a wildcard ("2.4.x") names a build whose fixes the number
 * alone cannot tell, and a prerelease sits outside the release order OSV's
 * ranges are written in. Nothing here guesses a version.
 */

import { normalizeVersion } from "./inventory/version";
import type { VersionRange } from "./packs/types";

export interface ParsedVersion {
  parts: readonly number[];
  /** "" when there is no trailing letter. */
  letter: string;
}

/** The version, or null when it is anything but numbers and one trailing letter. */
export function parseVersion(raw: string): ParsedVersion | null {
  const normalized = normalizeVersion(raw, 1);
  if (!normalized || normalized.kind === "prerelease") return null;
  // normalizeVersion drops a packaging suffix; here any dropped text refuses.
  const text = raw
    .trim()
    .replace(/^v(?=\d)/i, "")
    .toLowerCase();
  if (text !== normalized.version) return null;
  const letter = /[a-z]$/.test(text) ? text.slice(-1) : "";
  const parts = (letter ? text.slice(0, -1) : text).split(".").map(Number);
  if (!parts.every(Number.isSafeInteger)) return null;
  return { parts, letter };
}

/** Numeric parts left to right with a missing part read as 0, then the letter. */
export function compareVersions(a: ParsedVersion, b: ParsedVersion): number {
  const length = Math.max(a.parts.length, b.parts.length);
  for (let i = 0; i < length; i++) {
    const diff = (a.parts[i] ?? 0) - (b.parts[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return a.letter === b.letter ? 0 : a.letter < b.letter ? -1 : 1;
}

export function formatVersion(v: ParsedVersion): string {
  return `${v.parts.join(".")}${v.letter}`;
}

/**
 * The release just before `v` when the number alone says what it is: 1.20.1
 * gives 1.20.0, 1.1.1k gives 1.1.1j, 1.1.1a gives 1.1.1. Null for 2.0.0,
 * whose predecessor could be 1.9.9 or 1.12.4.
 */
export function previousRelease(v: ParsedVersion): ParsedVersion | null {
  if (v.letter) {
    const letter =
      v.letter === "a" ? "" : String.fromCharCode(v.letter.charCodeAt(0) - 1);
    return { parts: v.parts, letter };
  }
  const last = v.parts[v.parts.length - 1];
  if (last === 0) return null;
  return { parts: [...v.parts.slice(0, -1), last - 1], letter: "" };
}

/** A range as bounds; null lo is from the first release, null hi is unfixed. */
interface Interval {
  lo: ParsedVersion | null;
  hi: { v: ParsedVersion; inclusive: boolean } | null;
}

/** Null when a bound does not parse or both ends are given. */
function toInterval(range: VersionRange): Interval | null {
  if (range.fixed !== undefined && range.lastAffected !== undefined)
    return null;
  const lo = range.introduced === "0" ? null : parseVersion(range.introduced);
  if (range.introduced !== "0" && !lo) return null;
  const end = range.fixed ?? range.lastAffected;
  if (end === undefined) return { lo, hi: null };
  const v = parseVersion(end);
  if (!v) return null;
  return { lo, hi: { v, inclusive: range.fixed === undefined } };
}

/** Whether every bound of the range parses, so the comparator can judge it. */
export function rangeParses(range: VersionRange): boolean {
  return toInterval(range) !== null;
}

function contains(i: Interval, v: ParsedVersion): boolean {
  if (i.lo && compareVersions(v, i.lo) < 0) return false;
  if (!i.hi) return true;
  const c = compareVersions(v, i.hi.v);
  return c < 0 || (c === 0 && i.hi.inclusive);
}

/** The first range `version` falls in, or undefined. An unparseable version matches none. */
export function matchingRange(
  version: string,
  ranges: readonly VersionRange[],
): VersionRange | undefined {
  const v = parseVersion(version);
  if (!v) return undefined;
  return ranges.find((range) => {
    const i = toInterval(range);
    return !!i && contains(i, v);
  });
}

export function inRange(
  version: string,
  ranges: readonly VersionRange[],
): boolean {
  return matchingRange(version, ranges) !== undefined;
}

/** True when interval `a` ends before `b` starts. */
function endsBefore(a: Interval, b: Interval): boolean {
  if (!a.hi || !b.lo) return false;
  const c = compareVersions(a.hi.v, b.lo);
  return c < 0 || (c === 0 && !a.hi.inclusive);
}

/** Touching or overlapping intervals joined, in order. */
function merged(ranges: readonly VersionRange[]): Interval[] {
  const intervals = ranges
    .map(toInterval)
    .filter((i): i is Interval => i !== null)
    .sort((a, b) => (!a.lo ? -1 : !b.lo ? 1 : compareVersions(a.lo, b.lo)));
  const out: Interval[] = [];
  for (const i of intervals) {
    const last = out[out.length - 1];
    // [1.0, 1.2) and [1.2, 2.0) touch: together they hold every version between.
    const touches =
      last && (!last.hi || !i.lo || compareVersions(i.lo, last.hi.v) <= 0);
    if (!touches) {
      out.push({ ...i });
      continue;
    }
    if (!last.hi || !i.hi) last.hi = null;
    else {
      const c = compareVersions(i.hi.v, last.hi.v);
      if (c > 0 || (c === 0 && i.hi.inclusive)) last.hi = i.hi;
    }
  }
  return out;
}

/**
 * Whether `a` holds every version `b` holds. A `b` range that does not parse
 * is never covered: nobody can say which versions it names.
 */
export function rangesCover(
  a: readonly VersionRange[],
  b: readonly VersionRange[],
): boolean {
  const outer = merged(a);
  return b.every((range) => {
    const inner = toInterval(range);
    if (!inner) return false;
    return outer.some((o) => {
      if (o.lo && (!inner.lo || compareVersions(inner.lo, o.lo) < 0))
        return false;
      if (!o.hi) return true;
      if (!inner.hi) return false;
      const c = compareVersions(inner.hi.v, o.hi.v);
      return c < 0 || (c === 0 && (o.hi.inclusive || !inner.hi.inclusive));
    });
  });
}

/** Whether some version could be in both. */
export function rangesOverlap(
  a: readonly VersionRange[],
  b: readonly VersionRange[],
): boolean {
  const left = a.map(toInterval).filter((i): i is Interval => i !== null);
  const right = b.map(toInterval).filter((i): i is Interval => i !== null);
  return left.some((x) =>
    right.some((y) => !endsBefore(x, y) && !endsBefore(y, x)),
  );
}

/** "from 0.6.18 up to, not including, 1.20.1", in the evidence's words. */
export function describeRange(range: VersionRange): string {
  const from =
    range.introduced === "0" ? "the first release" : range.introduced;
  if (range.fixed !== undefined)
    return `affected from ${from} up to, not including, ${range.fixed}`;
  if (range.lastAffected !== undefined)
    return `affected from ${from} up to and including ${range.lastAffected}`;
  return `affected from ${from} on, with no fixed release`;
}
