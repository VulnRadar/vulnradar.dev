import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import {
  MIN_VERSION,
  atLeast,
  checkCliPublished,
  defaultsToV4,
} from "../../../scripts/release/check-cli-published.mjs";

/**
 * The gate on the T0 email (scripts/release/check-cli-published.mjs): npm has
 * to serve the v4-capable CLI, 0.4.0 or later with /api/v4 as its default
 * base, before anyone is told to update.
 */

const REGISTRY = "https://registry.example";
const TARBALL = `${REGISTRY}/vulnradar/-/vulnradar.tgz`;

/** A stand-in for the CLI's lib.mjs, as its defaults read. */
const lib = (base: string) =>
  `export const DEFAULTS = {\n  failOn: "high",\n  apiBase: "${base}",\n};\n`;

function registry(
  version: string,
  source: string,
  tamper = false,
): typeof fetch {
  const bytes = gzipSync(Buffer.from(`package/lib.mjs\0${source}`));
  const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  return (async (input: string) => {
    if (input === `${REGISTRY}/vulnradar/latest`) {
      return Response.json({ version, dist: { tarball: TARBALL, integrity } });
    }
    if (input === TARBALL) {
      return new Response(tamper ? gzipSync(Buffer.from("other")) : bytes);
    }
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
}

const check = (fetchImpl: typeof fetch) =>
  checkCliPublished({ registry: REGISTRY, fetchImpl });

describe("the CLI publish gate", () => {
  it("is 0.4.0, the first CLI on the v4 contract", () => {
    expect(MIN_VERSION).toBe("0.4.0");
  });

  it("passes 0.4.0 and later with an /api/v4 default", async () => {
    for (const version of ["0.4.0", "0.4.2", "1.0.0"]) {
      expect(
        await check(registry(version, lib("https://vulnradar.dev/api/v4"))),
        version,
      ).toEqual([]);
    }
  });

  it("fails 0.3.0, which is on npm already and speaks v3", async () => {
    expect(
      await check(registry("0.3.0", lib("https://vulnradar.dev/api/v4"))),
    ).toEqual([
      "npm installs vulnradar@0.3.0 by default, and the v4-capable CLI is 0.4.0 or later",
    ]);
  });

  it("fails a 0.4.0 that still defaults to /api/v3", async () => {
    expect(
      await check(registry("0.4.0", lib("https://vulnradar.dev/api/v3"))),
    ).toEqual(["vulnradar@0.4.0 does not default its API base to /api/v4"]);
  });

  it("fails a tarball that is not the one npm recorded", async () => {
    expect(
      await check(registry("0.4.0", lib("https://vulnradar.dev/api/v4"), true)),
    ).toEqual(["the 0.4.0 tarball does not match the integrity npm recorded"]);
  });

  it("orders versions numerically, and holds a prerelease of 0.4.0 below it", () => {
    expect(atLeast("0.10.0", "0.4.0")).toBe(true);
    expect(atLeast("0.4.0-rc.1", "0.4.0")).toBe(false);
    expect(atLeast("0.5.0-rc.1", "0.4.0")).toBe(true);
    expect(atLeast("0.3.9", "0.4.0")).toBe(false);
    expect(atLeast("not a version", "0.4.0")).toBe(false);
  });

  it("reads the default only from the apiBase option", () => {
    expect(defaultsToV4('apiBase: "https://self.host/api/v4"')).toBe(true);
    expect(defaultsToV4("move --api-base to /api/v4")).toBe(false);
  });
});
