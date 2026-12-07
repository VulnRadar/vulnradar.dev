/**
 * The software inventory panel's labels and icons stay in step with the
 * fingerprint engine: a category the engine can emit has a label, a brand icon
 * is keyed by a name the scanner really produces, and the copy has no middle
 * dot. Pure: no rendering.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CATEGORY_LABEL,
  LIKELY_BELOW,
  LIKELY_MIN,
  isLikely,
} from "@/components/scanner/software-inventory-panel";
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

// The legacy detector in software-inventory.ts still names some products
// (Vercel Analytics, Hugo, ...) that the tables do not carry yet. Every quoted
// string in it is a candidate; a BRANDS key must still be one of them.
const legacy = new Set(
  [
    ...readFileSync("lib/scanner/software-inventory.ts", "utf8").matchAll(
      /"([^"\n]+)"/g,
    ),
  ].map((m) => m[1]),
);

const canonical = new Set<string>([
  ...TABLES.map((f) => f.name),
  ...TABLES.flatMap((f) => (f.implies ?? []).map((i) => i.name)),
  ...LIBRARY_FINGERPRINTS.map((l) => l.name),
  ...legacy,
]);

describe("software inventory panel labels", () => {
  it("labels every category the engine can emit", () => {
    for (const category of CATEGORY_PRIORITY) {
      expect(CATEGORY_LABEL[category], category).toBeTruthy();
    }
    for (const f of TABLES) {
      expect(CATEGORY_LABEL[f.category], f.name).toBeTruthy();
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
