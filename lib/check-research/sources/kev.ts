/**
 * CISA's Known Exploited Vulnerabilities catalog, read whole once per run.
 *
 * Only the fields research uses are parsed, each entry on its own, so one
 * malformed entry is dropped instead of failing the catalog. The catalog marks
 * an advisory as exploited in the wild (which raises its severity and puts it
 * first), and on a first run it names the CVEs to look up in NVD for each
 * researched product.
 */

import { z } from "zod";
import { cleanText, cveIdsOf, cweIdsOf } from "../advisory";
import { fetchSource, type SourceOutcome } from "./fetch";

export interface KevEntry {
  cveId: string;
  vendorProject: string;
  product: string;
  dateAdded: string;
  ransomware: boolean;
  cwes: string[];
}

const ENTRY = z.object({
  cveID: z.string(),
  vendorProject: z.string(),
  product: z.string(),
  dateAdded: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  knownRansomwareCampaignUse: z.string(),
  cwes: z.array(z.string()).optional(),
});

const CATALOG = z.object({ vulnerabilities: z.array(z.unknown()) });

export function parseKevCatalog(data: unknown): Map<string, KevEntry> | null {
  const catalog = CATALOG.safeParse(data);
  if (!catalog.success) return null;
  const entries = new Map<string, KevEntry>();
  for (const raw of catalog.data.vulnerabilities) {
    const parsed = ENTRY.safeParse(raw);
    if (!parsed.success) continue;
    const [cveId] = cveIdsOf([parsed.data.cveID]);
    if (!cveId) continue;
    entries.set(cveId, {
      cveId,
      vendorProject: cleanText(parsed.data.vendorProject, 120),
      product: cleanText(parsed.data.product, 120),
      dateAdded: parsed.data.dateAdded,
      ransomware:
        parsed.data.knownRansomwareCampaignUse.toLowerCase() === "known",
      cwes: cweIdsOf(parsed.data.cwes ?? []),
    });
  }
  return entries;
}

export async function fetchKev(): Promise<
  SourceOutcome<Map<string, KevEntry>>
> {
  const res = await fetchSource({ source: "kev" });
  if (!res.ok) return { status: "failed", error: res.error, data: new Map() };
  const entries = parseKevCatalog(res.data);
  if (!entries) {
    return {
      status: "failed",
      error: "catalog did not match its schema",
      data: new Map(),
    };
  }
  return { status: "ok", data: entries };
}
