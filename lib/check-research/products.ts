/**
 * What VulnRadar can prove a version of, and so what research may look for.
 *
 * A version check fires on an inventory entry, so an advisory is only worth
 * drafting for a product the inventory reads a version of. Two kinds qualify:
 * a fingerprint with a version capture whose name has an identifier in
 * cve-map.ts, and a client-side library in library-fingerprints.ts, read from
 * its script URL and looked up by its npm package (libraryProductKey).
 *
 * A product whose version is read but that has no identifier is listed as
 * "no advisory identifier". Adding one goes through cve-map.ts with its
 * recorded fixture, upstream, never as an in-app setting: a wrong vendor and
 * product pair answers "no CVEs" for every host.
 *
 * Inventory names and npm packages share one key space, and one key names
 * two products today: "angular" is the Angular inventory entry (looked up as
 * @angular/core) and the AngularJS script library (npm "angular"). AngularJS
 * advisories with no fixed release would then read as Angular 17's, so the
 * library is held out as a key conflict until the keys are told apart.
 */

import { cveMapEntryFor } from "@/lib/scanner/inventory/cve-map";
import { FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints";
import { evidenceSource } from "@/lib/scanner/inventory/source-label";
import type { Fingerprint, Rule } from "@/lib/scanner/inventory/types";
import {
  LIBRARY_FINGERPRINTS,
  libraryProductKey,
  type LibraryFingerprint,
} from "@/lib/scanner/library-fingerprints";

export interface ResearchableProduct {
  /** The inventory canonical name lowercased, or the npm package of a library. */
  key: string;
  name: string;
  kind: "inventory" | "library";
  /** Where the version is read, in the wording finding evidence uses. */
  versionFrom: string[];
  nvd?: { vendor: string; product: string };
  osv?: { ecosystem: string; package: string };
}

export interface UnmappedProduct {
  key: string;
  name: string;
  versionFrom: string[];
  note: string;
}

export interface ProductList {
  researchable: ResearchableProduct[];
  noIdentifier: UnmappedProduct[];
  keyConflicts: UnmappedProduct[];
}

function ruleSource(rule: Rule): string {
  if (rule.in === "header") return evidenceSource([`header ${rule.name}`]);
  if (rule.in === "meta") return evidenceSource([`meta ${rule.name}`]);
  return "page markup";
}

function versionSources(fp: Fingerprint): string[] {
  const sources = new Set<string>();
  for (const rule of fp.rules) {
    if ("version" in rule && rule.version) sources.add(ruleSource(rule));
  }
  return [...sources];
}

export function listProducts(
  fingerprints: readonly Fingerprint[] = FINGERPRINTS,
  libraries: readonly LibraryFingerprint[] = LIBRARY_FINGERPRINTS,
): ProductList {
  const researchable: ResearchableProduct[] = [];
  const noIdentifier: UnmappedProduct[] = [];
  const keyConflicts: UnmappedProduct[] = [];
  const keys = new Map<string, string>();

  for (const fp of fingerprints) {
    const versionFrom = versionSources(fp);
    if (versionFrom.length === 0) continue;
    const key = fp.name.toLowerCase();
    const entry = cveMapEntryFor(key);
    if (!entry) {
      noIdentifier.push({
        key,
        name: fp.name,
        versionFrom,
        note: "no advisory identifier",
      });
      continue;
    }
    keys.set(key, fp.name);
    researchable.push({
      key,
      name: fp.name,
      kind: "inventory",
      versionFrom,
      ...(entry.nvd ? { nvd: entry.nvd } : {}),
      ...(entry.osv ? { osv: entry.osv } : {}),
    });
  }

  for (const lib of libraries) {
    const key = libraryProductKey(lib.name) ?? lib.npmPackage.toLowerCase();
    const taken = keys.get(key);
    if (taken !== undefined) {
      keyConflicts.push({
        key,
        name: lib.name,
        versionFrom: ["script URL"],
        note: `same product key as ${taken}`,
      });
      continue;
    }
    keys.set(key, lib.name);
    researchable.push({
      key,
      name: lib.name,
      kind: "library",
      versionFrom: ["script URL"],
      osv: { ecosystem: "npm", package: lib.npmPackage },
    });
  }

  return { researchable, noIdentifier, keyConflicts };
}
