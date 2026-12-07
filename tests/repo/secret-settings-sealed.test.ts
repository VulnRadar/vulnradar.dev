import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  SETTINGS_REGISTRY,
  isSecretSetting,
  type SettingDefinition,
} from "@/lib/config/registry";

/**
 * The secret system_settings are sealed at rest (enc-1), and that holds only
 * while every write of system_settings.value goes through one of the two
 * places that seal: the admin set action and the boot backfill. A third
 * writer would store the credential in the clear again, and nothing at
 * runtime would notice, since the reader accepts a legacy plaintext row.
 *
 * Asserted against the tracked tree with git grep, so a new writer anywhere
 * under app/, lib/, scripts/ or the root fails here.
 */

const ROOT = path.resolve(__dirname, "../..");

/** The files allowed to write system_settings, and why. */
const WRITERS: Record<string, string> = {
  "app/api/internal/admin/features/route.ts":
    "the set action, which seals a secret key",
  "lib/database/boot/backfills.ts":
    "sealSecretSettings and the staff two-factor default",
};

/** Writes that touch no value, and so cannot leak one. */
const VALUE_FREE_WRITES: Record<string, RegExp> = {
  "lib/auth/account-deletion.ts":
    /UPDATE system_settings SET updated_by = NULL WHERE updated_by = \$1/,
};

function gitGrep(pattern: string): Array<{ file: string; line: string }> {
  let out = "";
  try {
    out = execFileSync(
      "git",
      [
        "grep",
        "-n",
        "-i",
        "-E",
        pattern,
        "--",
        ".",
        ":!tests",
        ":!graphify-out",
        ":!lib/ai/*-knowledge.md",
        ":!*.md",
      ],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
  } catch (err) {
    // git grep exits 1 when nothing matches.
    if ((err as { status?: number }).status === 1) return [];
    throw err;
  }
  return out
    .split("\n")
    .filter(Boolean)
    .map((row) => {
      const [file, , ...rest] = row.split(":");
      return { file, line: rest.join(":") };
    });
}

describe("secret system_settings stay sealed at rest", () => {
  it("covers every secret:true registry key with isSecretSetting", () => {
    const marked = Object.entries(SETTINGS_REGISTRY)
      .filter(([, def]) => (def as SettingDefinition).secret === true)
      .map(([key]) => key);
    expect(marked.length).toBeGreaterThan(0);
    for (const key of marked) expect(isSecretSetting(key), key).toBe(true);
    for (const key of Object.keys(SETTINGS_REGISTRY)) {
      expect(isSecretSetting(key), key).toBe(marked.includes(key));
    }
  });

  it("writes system_settings only from the two places that seal", () => {
    const hits = gitGrep("INSERT INTO system_settings|UPDATE system_settings");
    const strays = hits.filter(({ file, line }) => {
      if (WRITERS[file]) return false;
      const valueFree = VALUE_FREE_WRITES[file];
      return !(valueFree && valueFree.test(line));
    });
    expect(strays).toEqual([]);
    // The writers really are the ones named above, so this list cannot go
    // stale and quietly bless a file that no longer writes.
    for (const file of Object.keys(WRITERS)) {
      expect(
        hits.some((hit) => hit.file === file),
        file,
      ).toBe(true);
    }
  });

  it("seals in the set action after validation, and opens in the resolver", () => {
    const route = readFileSync(
      path.join(ROOT, "app/api/internal/admin/features/route.ts"),
      "utf8",
    );
    const validated = route.indexOf("validateSettingValue(key, value)");
    const sealed = route.indexOf("sealSetting(checked)");
    expect(validated).toBeGreaterThan(-1);
    expect(sealed).toBeGreaterThan(validated);

    const resolver = readFileSync(
      path.join(ROOT, "lib/config/runtime-config.ts"),
      "utf8",
    );
    expect(resolver).toMatch(/openSetting\(value\)/);
  });
});
