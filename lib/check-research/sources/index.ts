/**
 * Every advisory source for one research run, each failing on its own.
 *
 * KEV is read first, because NVD's first run looks its entries up by id; NVD
 * and OSV then run side by side, since they are paced by different hosts. A
 * source that is down, slow, rate limited or unreachable is reported in the
 * run's sources with its reason and the others go on. Nothing here throws.
 */

import type { Advisory } from "../advisory";
import type { ResearchableProduct } from "../products";
import type { SourceOutcome } from "./fetch";
import { fetchKev, type KevEntry } from "./kev";
import { researchNvd } from "./nvd";
import { OSV_SOURCE_LABEL, researchOsv } from "./osv";

export const SOURCE_LABELS = {
  kev: "CISA KEV",
  nvd: "NVD",
  osv: OSV_SOURCE_LABEL,
} as const;

/** One entry of the run row's `sources`. */
export interface SourceReport {
  status: "ok" | "partial" | "failed";
  count: number;
  error?: string;
}

export interface CollectOptions {
  products: readonly ResearchableProduct[];
  since: Date | null;
  now: Date;
  sleep?: (ms: number) => Promise<void>;
}

export interface Collected {
  advisories: Advisory[];
  sources: Record<string, SourceReport>;
}

async function settle<T>(
  run: () => Promise<SourceOutcome<T>>,
  empty: T,
): Promise<SourceOutcome<T>> {
  try {
    return await run();
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
      data: empty,
    };
  }
}

function report<T>(outcome: SourceOutcome<T>, count: number): SourceReport {
  return {
    status: outcome.status,
    count,
    ...(outcome.error ? { error: outcome.error } : {}),
  };
}

export async function collectAdvisories(
  opts: CollectOptions,
): Promise<Collected> {
  const kev = await settle(fetchKev, new Map<string, KevEntry>());
  const kevOk = kev.status !== "failed";

  const [nvd, osv] = await Promise.all([
    settle(
      () =>
        researchNvd({
          targets: opts.products.flatMap((p) =>
            p.nvd
              ? [
                  {
                    product: p.key,
                    vendor: p.nvd.vendor,
                    cpeProduct: p.nvd.product,
                  },
                ]
              : [],
          ),
          since: opts.since,
          now: opts.now,
          kev: kevOk ? kev.data : null,
          sleep: opts.sleep,
        }),
      [] as Advisory[],
    ),
    settle(
      () =>
        researchOsv({
          targets: opts.products.flatMap((p) =>
            p.osv ? [{ product: p.key, ...p.osv }] : [],
          ),
          since: opts.since,
        }),
      [] as Advisory[],
    ),
  ]);

  const advisories = [...nvd.data, ...osv.data].map((advisory) => {
    const listed = advisory.cveIds
      .map((id) => kev.data.get(id))
      .find((entry) => entry !== undefined);
    return listed
      ? {
          ...advisory,
          kev: { dateAdded: listed.dateAdded, ransomware: listed.ransomware },
        }
      : advisory;
  });

  return {
    advisories,
    sources: {
      [SOURCE_LABELS.kev]: report(kev, kev.data.size),
      [SOURCE_LABELS.nvd]: report(nvd, nvd.data.length),
      [SOURCE_LABELS.osv]: report(osv, osv.data.length),
    },
  };
}
