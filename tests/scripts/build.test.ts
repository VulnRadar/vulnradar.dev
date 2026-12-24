import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";

import { buildNodeOptions } from "../../scripts/build.mjs";

const ROOT = path.resolve(__dirname, "../..");

/**
 * `npm run build` died in the type check on a server where Node gives itself a
 * 2 GB heap. Two things keep that from coming back: the build does not check
 * the tests, and it raises the heap when Node's own is small.
 */
describe("npm run build", () => {
  it("runs the script, which works on Windows where NODE_OPTIONS=... does not", () => {
    const pkg = JSON.parse(
      readFileSync(path.join(ROOT, "package.json"), "utf8"),
    );
    expect(pkg.scripts.build).toBe("node scripts/build.mjs");
  });

  it("raises the heap on a small machine and keeps the other options", () => {
    expect(buildNodeOptions(undefined, 2048)).toBe("--max-old-space-size=3072");
    expect(buildNodeOptions("--trace-warnings", 1024)).toBe(
      "--trace-warnings --max-old-space-size=3072",
    );
  });

  it("never lowers a heap that is already larger", () => {
    expect(buildNodeOptions("", 4144)).toBe("");
  });

  it("leaves a limit the operator set alone, in every spelling Node takes", () => {
    for (const set of [
      "--max-old-space-size=1536",
      "--max_old_space_size=8192",
      "--max-old-space-size-percentage=60",
    ]) {
      expect(buildNodeOptions(set, 1024)).toBe(set);
    }
  });
});

describe("tsconfig.build.json", () => {
  const filesOf = (name: string) => {
    const file = path.join(ROOT, name);
    const { config, error } = ts.readConfigFile(file, ts.sys.readFile);
    expect(error).toBeUndefined();
    return ts
      .parseJsonConfigFileContent(config, ts.sys, ROOT)
      .fileNames.map((f) => path.relative(ROOT, f).replaceAll("\\", "/"));
  };

  it("is what next build checks", () => {
    expect(readFileSync(path.join(ROOT, "next.config.mjs"), "utf8")).toMatch(
      /^\s*tsconfigPath: "tsconfig\.build\.json",$/m,
    );
  });

  it("leaves out the tests and nothing else", () => {
    const built = new Set(filesOf("tsconfig.build.json"));
    const leftOut = filesOf("tsconfig.json").filter((f) => !built.has(f));
    expect(leftOut.length).toBeGreaterThan(500);
    expect(
      leftOut.filter(
        (f) => !f.startsWith("tests/") && f !== "vitest.config.ts",
      ),
    ).toEqual([]);
  });
});
