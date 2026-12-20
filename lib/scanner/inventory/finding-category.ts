import type { Category } from "../types";
import type { SoftwareCategory } from "./types";

/**
 * The finding category a known-vulnerable component of each software category
 * is filed under. Every one is a dependency someone has to upgrade, so all of
 * them are supply-chain. The live correlation (correlate.ts, which re-exports
 * this) and the version checks (lib/scanner/version-checks.ts) both read it,
 * so the two kinds of CVE finding never disagree. Its own module because
 * correlate.ts reaches the database through its settings.
 */
export const SOFTWARE_FINDING_CATEGORY: Readonly<
  Record<SoftwareCategory, Category>
> = {
  server: "supply-chain",
  language: "supply-chain",
  runtime: "supply-chain",
  framework: "supply-chain",
  cms: "supply-chain",
  cdn: "supply-chain",
  library: "supply-chain",
  panel: "supply-chain",
  ecommerce: "supply-chain",
  application: "supply-chain",
};
