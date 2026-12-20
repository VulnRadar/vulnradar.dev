import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { packChecks } from "@/lib/scanner/packs";

/**
 * The safety rating runs in the browser, and finding-tier.ts needs only the
 * tier each pack check declares. Importing the packs for that put every
 * pack's write-ups, fix examples and patterns in the client bundle of eight
 * routes, so it reads lib/scanner/packs/tiers.generated.json instead.
 *
 * After a pack adds or changes a tier, rewrite the file with
 * `npx vitest run tests/lib/scanner/packs/pack-tiers.test.ts -u`.
 */

const ROOT = path.resolve(__dirname, "../../../..");

describe("the pack tiers the browser reads", () => {
  it("are exactly the tiers the packs declare", async () => {
    const declared = Object.fromEntries(
      packChecks
        .flatMap(({ check }) => (check.tier ? [[check.id, check.tier]] : []))
        .sort(([a], [b]) => (a! < b! ? -1 : 1)),
    );
    await expect(`${JSON.stringify(declared, null, 2)}\n`).toMatchFileSnapshot(
      path.join(ROOT, "lib/scanner/packs/tiers.generated.json"),
    );
  });

  it("reach the safety rating without any pack module", () => {
    const resolve = (from: string, spec: string): string | null => {
      const base = spec.startsWith("@/")
        ? path.join(ROOT, spec.slice(2))
        : spec.startsWith(".")
          ? path.resolve(path.dirname(from), spec)
          : null;
      if (!base) return null;
      return (
        ["", ".ts", ".tsx", "/index.ts"]
          .map((ext) => base + ext)
          .find((f) => existsSync(f) && /\.(tsx?|json)$/.test(f)) ?? null
      );
    };
    const seen = new Set<string>();
    const queue = [path.join(ROOT, "lib/scanner/safety-rating.ts")];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      if (file.endsWith(".json")) continue;
      const source = readFileSync(file, "utf8");
      // Type-only imports are erased and never reach the bundle.
      for (const m of source.matchAll(
        /^(?:import|export)\s+(?!type\s)[^;]*?\sfrom\s+"([^"]+)"/gm,
      )) {
        const next = resolve(file, m[1]!);
        if (next) queue.push(next);
      }
    }
    const packModules = [...seen]
      .map((f) => path.relative(ROOT, f).replace(/\\/g, "/"))
      .filter((f) => f.startsWith("lib/scanner/packs/") && f.endsWith(".ts"));
    expect(seen.size).toBeGreaterThan(3);
    expect(packModules).toEqual([]);
  });
});
