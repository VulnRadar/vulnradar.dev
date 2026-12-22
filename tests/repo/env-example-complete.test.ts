import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";

// .env.example is the self-hoster's reference: a variable the app validates, or
// a run-time setting it will read from the environment, has to be named there.
const ROOT = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const named = new Set(
  Array.from(
    read(".env.example").matchAll(/^(?:# )?([A-Z0-9][A-Z0-9_]+)=/gm),
    (m) => m[1],
  ),
);

describe(".env.example", () => {
  it("names every variable in the lib/config/env.ts schema", () => {
    const keys = Array.from(
      read("lib/config/env.ts").matchAll(/^ {2}([A-Z][A-Z0-9_]+):/gm),
      (m) => m[1],
    );
    expect(keys).toContain("DATABASE_URL");
    expect(keys.filter((key) => !named.has(key))).toEqual([]);
  });

  it("names every run-time setting the environment can supply", () => {
    const keys = Object.entries(SETTINGS_REGISTRY)
      .filter(([, setting]) => setting.tier === "runtime")
      .map(([key]) => key);
    expect(keys.filter((key) => !named.has(key))).toEqual([]);
  });
});
