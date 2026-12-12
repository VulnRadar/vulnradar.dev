/**
 * The software inventory panel's labels and icons stay in step with the
 * fingerprint engine: a category the engine can emit has a label, a brand icon
 * is keyed by a name the scanner really produces, and the copy has no middle
 * dot. Pure: no rendering.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CATEGORY_KEY,
  LIKELY_BELOW,
  LIKELY_MIN,
  isLikely,
} from "@/components/scanner/software-inventory-panel";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { BRANDS } from "@/components/scanner/tech-icon";
import {
  CERTAIN_CONFIDENCE,
  CATEGORY_PRIORITY,
  DISPLAY_FLOOR,
} from "@/lib/scanner/inventory/engine";
import type { Fingerprint } from "@/lib/scanner/inventory/types";
import { BACKEND_FRAMEWORK_FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints/backend-frameworks";
import { cmsCommerceFingerprints } from "@/lib/scanner/inventory/fingerprints/cms-commerce";
import { frontendServiceFingerprints } from "@/lib/scanner/inventory/fingerprints/frontend-services";
import { panelFingerprints } from "@/lib/scanner/inventory/fingerprints/panels";
import { phpFrameworkFingerprints } from "@/lib/scanner/inventory/fingerprints/php-frameworks";
import { SERVER_FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints/servers";
import { LIBRARY_FINGERPRINTS } from "@/lib/scanner/library-fingerprints";

const TABLES: readonly Fingerprint[] = [
  ...BACKEND_FRAMEWORK_FINGERPRINTS,
  ...cmsCommerceFingerprints,
  ...frontendServiceFingerprints,
  ...panelFingerprints,
  ...phpFrameworkFingerprints,
  ...SERVER_FINGERPRINTS,
];

const canonical = new Set<string>([
  ...TABLES.map((f) => f.name),
  ...TABLES.flatMap((f) => (f.implies ?? []).map((i) => i.name)),
  ...LIBRARY_FINGERPRINTS.map((l) => l.name),
]);

describe("software inventory panel labels", () => {
  // The words live in the catalog, one per language; "swCategoryServer"
  // is looked up in result.json.
  const labelled = (category: string, locale: keyof typeof CATALOG) => {
    const key = CATEGORY_KEY[category as keyof typeof CATEGORY_KEY];
    const messages = CATALOG[locale].result as Record<string, string>;
    return key ? messages[key] : undefined;
  };

  it("labels every category the engine can emit, in every language", () => {
    for (const locale of Object.keys(CATALOG) as (keyof typeof CATALOG)[]) {
      for (const category of CATEGORY_PRIORITY) {
        expect(labelled(category, locale), category).toBeTruthy();
      }
      for (const f of TABLES) {
        expect(labelled(f.category, locale), f.name).toBeTruthy();
      }
    }
  });

  it("uses no middle dot in the panel copy", () => {
    const src = readFileSync(
      "components/scanner/software-inventory-panel.tsx",
      "utf8",
    );
    expect(src).not.toMatch(/·/);
    expect(src).not.toMatch(/\\u00b7/i);
  });

  it("tags only the 60 to 89 band as likely, with the engine's own limits", () => {
    expect(LIKELY_MIN).toBe(DISPLAY_FLOOR);
    expect(LIKELY_BELOW).toBe(CERTAIN_CONFIDENCE);
    expect(isLikely(undefined)).toBe(false);
    expect(isLikely(59)).toBe(false);
    expect(isLikely(60)).toBe(true);
    expect(isLikely(89)).toBe(true);
    expect(isLikely(90)).toBe(false);
  });
});

describe("tech icon brands", () => {
  it("keys every brand by a name the scanner can produce", () => {
    const stray = Object.keys(BRANDS).filter((k) => !canonical.has(k));
    expect(stray).toEqual([]);
  });
});
