/**
 * GET /api/version: the release check, and the block that tells a client which
 * API versions this server speaks. Only the GitHub fetch, the staff check and,
 * where a test needs a future state, the dormant constants are replaced.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockFetchLatestRelease = vi.fn();
vi.mock("@/lib/updater/github-release", () => ({
  fetchLatestRelease: (...args: unknown[]) => mockFetchLatestRelease(...args),
}));

const mockRequireStaff = vi.fn();
vi.mock("@/lib/auth/authorization", () => ({
  requireStaff: () => mockRequireStaff(),
}));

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

import {
  CONFIG_API_CURRENT_VERSION,
  CONFIG_API_SUPPORTED_VERSIONS,
} from "@/lib/config/config-values";
import { APP_VERSION, ENGINE_VERSION } from "@/lib/config/constants";

async function loadGet() {
  vi.resetModules();
  return (await import("@/app/api/version/route")).GET;
}

const DORMANT_BLOCK = {
  current: CONFIG_API_CURRENT_VERSION,
  supported: [...CONFIG_API_SUPPORTED_VERSIONS],
  deprecated: {},
};

const STAFF = { userId: 1, role: "admin" };

beforeEach(() => {
  calendar.deprecatedAt = "";
  calendar.sunset = "";
  mockFetchLatestRelease.mockReset();
  mockRequireStaff.mockReset();
  mockRequireStaff.mockResolvedValue(STAFF);
});

describe("who sees the server's own versions", () => {
  beforeEach(() => {
    mockFetchLatestRelease.mockResolvedValue({
      version: "99.0.0",
      htmlUrl: "https://example.test/release",
    });
  });

  it("answers everyone else without the exact app or engine version", async () => {
    mockRequireStaff.mockResolvedValue(null);
    const GET = await loadGet();

    const res = await GET();
    const text = await res.text();

    expect(text).not.toContain(APP_VERSION);
    expect(text).not.toContain(ENGINE_VERSION);
    const json = JSON.parse(text);
    expect(json.engine).toBeNull();
    // A behind or ahead verdict would say how this server's version relates
    // to the latest release, so it is not sent either.
    expect(json.status).toBe("unknown");
    expect(json.latest).toBeNull();
    expect(mockFetchLatestRelease).not.toHaveBeenCalled();
  });

  it("keeps current a string, only the release line, for clients that require it", async () => {
    mockRequireStaff.mockResolvedValue(null);
    const GET = await loadGet();

    const json = await (await GET()).json();

    expect(json.current).toBe(APP_VERSION.split(".")[0]);
  });

  it("treats a failed staff check as everyone else", async () => {
    mockRequireStaff.mockRejectedValue(new Error("database down"));
    const GET = await loadGet();

    const text = await (await GET()).text();

    expect(text).not.toContain(ENGINE_VERSION);
    expect(JSON.parse(text).status).toBe("unknown");
  });

  it("gives signed-in staff the full answer, never cached by a shared cache", async () => {
    const GET = await loadGet();

    const res = await GET();
    const json = await res.json();

    expect(json.current).toBe(APP_VERSION);
    expect(json.engine).toBe(ENGINE_VERSION);
    expect(json.latest).toBe("99.0.0");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
});

describe("GET /api/version", () => {
  describe("the api block is on every answer", () => {
    it("when the release lookup succeeds", async () => {
      mockFetchLatestRelease.mockResolvedValue({
        version: "99.0.0",
        htmlUrl: "https://example.test/release",
      });
      const GET = await loadGet();

      const json = await (await GET()).json();

      expect(json.api).toEqual(DORMANT_BLOCK);
      expect(json.latest).toBe("99.0.0");
      expect(json.status).toBe("behind");
    });

    it("when GitHub has no answer", async () => {
      mockFetchLatestRelease.mockResolvedValue(null);
      const GET = await loadGet();

      const json = await (await GET()).json();

      expect(json.api).toEqual(DORMANT_BLOCK);
      expect(json.status).toBe("unknown");
    });

    it("when the release lookup throws", async () => {
      mockFetchLatestRelease.mockRejectedValue(new Error("offline"));
      const GET = await loadGet();

      const json = await (await GET()).json();

      expect(json.api).toEqual(DORMANT_BLOCK);
      expect(json.status).toBe("unknown");
    });
  });

  it.each([
    ["staff", STAFF],
    ["everyone else", null],
  ])(
    "keeps every key installed clients already parse, for %s",
    async (_who, staff) => {
      mockRequireStaff.mockResolvedValue(staff);
      mockFetchLatestRelease.mockResolvedValue(null);
      const GET = await loadGet();

      const json = await (await GET()).json();

      expect(typeof json.current).toBe("string");
      expect(json.api).toEqual(DORMANT_BLOCK);
      for (const key of [
        "current",
        "engine",
        "latest",
        "status",
        "message",
        "release_url",
      ]) {
        expect(json).toHaveProperty(key);
      }
    },
  );

  it("reports the v3 calendar once the release sets it", async () => {
    calendar.deprecatedAt = "2026-12-01T00:00:00.000Z";
    calendar.sunset = "2027-06-01T00:00:00.000Z";
    mockFetchLatestRelease.mockResolvedValue(null);
    const GET = await loadGet();

    const json = await (await GET()).json();

    expect(json.api.deprecated).toEqual({
      v3: {
        deprecatedAt: "2026-12-01T00:00:00.000Z",
        sunsetAt: "2027-06-01T00:00:00.000Z",
      },
    });
  });
});
