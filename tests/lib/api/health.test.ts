/**
 * The body of GET /api/health: the API versions from the same constants the
 * router and the Deprecation headers read, the client releases from
 * lib/api/client-versions.json, and nothing about the server's own build.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calendar = vi.hoisted(() => ({ deprecatedAt: "", sunset: "" }));
vi.mock("@/lib/config/config-values", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/config-values")>()),
  get CONFIG_API_V3_DEPRECATED_AT() {
    return calendar.deprecatedAt;
  },
  get CONFIG_API_V3_SUNSET() {
    return calendar.sunset;
  },
}));

import { healthBody } from "@/lib/api/health";
import CLIENT_VERSIONS from "@/lib/api/client-versions.json";
import {
  CONFIG_API_CURRENT_VERSION,
  CONFIG_API_SUPPORTED_VERSIONS,
} from "@/lib/config/config-values";
import { APP_VERSION, ENGINE_VERSION } from "@/lib/config/constants";
import { compareSemver } from "@/lib/updater/semver";

const SEMVER = /^\d+\.\d+\.\d+(?:[-.]?[0-9A-Za-z.]+)?$/;

const require = createRequire(import.meta.url);

function installedVersion(pkg: string): string {
  return (require(`${pkg}/package.json`) as { version: string }).version;
}

beforeEach(() => {
  calendar.deprecatedAt = "";
  calendar.sunset = "";
});

describe("healthBody", () => {
  it("has exactly the documented shape", () => {
    expect(healthBody(true)).toEqual({
      status: "ok",
      api: {
        current: CONFIG_API_CURRENT_VERSION,
        supported: [...CONFIG_API_SUPPORTED_VERSIONS],
        deprecated: [],
      },
      clients: {
        "python-sdk": CLIENT_VERSIONS["python-sdk"],
        cli: CLIENT_VERSIONS.cli,
        extension: CLIENT_VERSIONS.extension,
      },
    });
  });

  it("says degraded, and nothing more, when the database did not answer", () => {
    const body = healthBody(false);
    expect(body.status).toBe("degraded");
    expect(Object.keys(body)).toEqual(["status", "api", "clients"]);
  });

  it("lists v3 with its Sunset once the release sets the dates", () => {
    calendar.deprecatedAt = "2026-12-01T00:00:00.000Z";
    calendar.sunset = "2027-06-01T00:00:00.000Z";

    expect(healthBody(true).api.deprecated).toEqual([
      { version: "v3", sunset: "2027-06-01T00:00:00.000Z" },
    ]);
  });

  it("names a minimum and a latest release for each client, the minimum never above the latest", () => {
    for (const [name, { minimum, latest }] of Object.entries(CLIENT_VERSIONS)) {
      expect(minimum, name).toMatch(SEMVER);
      expect(latest, name).toMatch(SEMVER);
      expect(compareSemver(minimum, latest), name).toBeLessThanOrEqual(0);
    }
    expect(Object.keys(CLIENT_VERSIONS).sort()).toEqual(
      ["cli", "extension", "python-sdk"].sort(),
    );
  });

  it("never carries a version of the server's own build", () => {
    // clients is pinned to client-versions.json above, and a client release
    // may share a number with the app (an SDK 4.0.0 beside app 4.0.0).
    const { clients, ...server } = healthBody(true);
    expect(clients).toEqual(CLIENT_VERSIONS);
    const text = JSON.stringify(server);
    const pkg = JSON.parse(
      readFileSync(join(process.cwd(), "package.json"), "utf8"),
    ) as { version: string };
    for (const version of [
      pkg.version,
      APP_VERSION,
      ENGINE_VERSION,
      installedVersion("next"),
      installedVersion("react"),
      installedVersion("pg"),
    ]) {
      expect(text).not.toContain(`"${version}"`);
    }
    expect(JSON.stringify(healthBody(true))).not.toMatch(
      /commit|build|next|engine|node/i,
    );
  });
});
