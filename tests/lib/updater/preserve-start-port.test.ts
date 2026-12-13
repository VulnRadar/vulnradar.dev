import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  extractStartPort,
  reapplyStartPort,
} from "@/lib/updater/preserve-start-port";

/**
 * 4.0.0 changed the start script from `next start` to `node server.mjs`, and
 * the updater running on a 3.9.x install copies that package.json over one
 * whose start script may carry a port.
 */
describe("upgrading a `next start` install to `node server.mjs`", () => {
  // The flag parsing lives in server.mjs's main(), which boots Next, so the
  // options it declares are read from the source and parsed with here.
  const serverSource = readFileSync(
    path.resolve(__dirname, "../../../server.mjs"),
    "utf8",
  );

  it("carries -p 8080 over onto the new command", () => {
    const { script, preservedPort } = reapplyStartPort(
      "next start -p 8080",
      "node server.mjs",
    );
    expect(script).toBe("node server.mjs -p 8080");
    expect(preservedPort).toBe("8080");
  });

  it("leaves a plain `next start` as a plain `node server.mjs`", () => {
    expect(reapplyStartPort("next start", "node server.mjs")).toEqual({
      script: "node server.mjs",
      preservedPort: null,
    });
  });

  it("server.mjs parses the flag the carried-over script passes it", () => {
    expect(serverSource).toMatch(
      /port: \{ type: "string", short: "p" \}[\s\S]*Number\(values\.port \?\?/,
    );
    const args = "node server.mjs -p 8080".split(" ").slice(2);
    const { values } = parseArgs({
      args,
      options: { port: { type: "string", short: "p" } },
      strict: false,
    });
    expect(values.port).toBe("8080");
  });
});

describe("extractStartPort", () => {
  it("extracts a port from a -p flag", () => {
    expect(extractStartPort("next start -p 8080")).toBe("8080");
  });

  it("extracts a port from a --port flag", () => {
    expect(extractStartPort("next start --port 8080")).toBe("8080");
  });

  it("extracts a port from a --port=N flag", () => {
    expect(extractStartPort("next start --port=8080")).toBe("8080");
  });

  it("returns null for a plain start script with no port flag", () => {
    expect(extractStartPort("next start")).toBeNull();
  });

  it("returns null for undefined/null/empty input", () => {
    expect(extractStartPort(undefined)).toBeNull();
    expect(extractStartPort(null)).toBeNull();
    expect(extractStartPort("")).toBeNull();
  });

  it("does not false-positive on an unrelated flag containing 'p'", () => {
    expect(extractStartPort("next start --experimental-https")).toBeNull();
  });
});

describe("reapplyStartPort", () => {
  it("reapplies the old custom port onto a new plain start script", () => {
    const result = reapplyStartPort("next start -p 8080", "next start");
    expect(result.preservedPort).toBe("8080");
    expect(result.script).toBe("next start -p 8080");
  });

  it("does nothing when the old script had no custom port", () => {
    const result = reapplyStartPort("next start", "next start");
    expect(result.preservedPort).toBeNull();
    expect(result.script).toBe("next start");
  });

  it("does nothing when there was no old script at all (fresh install)", () => {
    const result = reapplyStartPort(undefined, "next start");
    expect(result.preservedPort).toBeNull();
    expect(result.script).toBe("next start");
  });

  it("prefers the new release's own port over restoring the old one", () => {
    const result = reapplyStartPort("next start -p 8080", "next start -p 3000");
    expect(result.preservedPort).toBeNull();
    expect(result.script).toBe("next start -p 3000");
  });

  it("trims the new script before appending the preserved port", () => {
    const result = reapplyStartPort("next start -p 8080", "  next start  ");
    expect(result.script).toBe("next start -p 8080");
  });
});
