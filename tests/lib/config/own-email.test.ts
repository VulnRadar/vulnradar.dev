import { afterEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => ({ values: {} as Record<string, string> }));

vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return {
    getSetting: async (key: keyof typeof SETTINGS_REGISTRY) =>
      saved.values[key] ?? (process.env[key] || SETTINGS_REGISTRY[key].default),
    getStoredSetting: async (key: string) => saved.values[key] ?? null,
  };
});

async function on(url: string) {
  vi.stubEnv("APP_URL", url);
  vi.resetModules();
  const { ownEmail } = await import("@/lib/config/own-email");
  return Promise.all(
    (["LEGAL_EMAIL", "SECURITY_EMAIL", "SUPPORT_EMAIL"] as const).map(ownEmail),
  );
}

const SHIPPED = [
  "legal@vulnradar.dev",
  "security@vulnradar.dev",
  "support@vulnradar.dev",
];

afterEach(() => {
  saved.values = {};
  vi.unstubAllEnvs();
  vi.doUnmock("@/lib/config/config-values");
  vi.resetModules();
});

async function alertAddressOn(url: string, support?: string) {
  vi.stubEnv("APP_URL", url);
  vi.stubEnv("NEXT_PUBLIC_SUPPORT_EMAIL", "");
  vi.stubEnv("SUPPORT_EMAIL", support ?? "");
  vi.resetModules();
  const { staffAlertAddress } = await import("@/lib/config/own-email");
  return staffAlertAddress();
}

describe("staffAlertAddress", () => {
  it("never posts another instance's tickets to vulnradar.dev", async () => {
    await expect(alertAddressOn("https://scanner.example.org")).rejects.toThrow(
      "SUPPORT_EMAIL is not set",
    );
  });

  it("uses the address its owner set, in the environment or the panel", async () => {
    expect(
      await alertAddressOn("https://scanner.example.org", "help@example.org"),
    ).toBe("help@example.org");
    saved.values = { SUPPORT_EMAIL: "panel@example.org" };
    expect(await alertAddressOn("https://scanner.example.org")).toBe(
      "panel@example.org",
    );
  });

  it("is unchanged on vulnradar.dev", async () => {
    expect(await alertAddressOn("https://vulnradar.dev")).toBe(
      "support@vulnradar.dev",
    );
  });
});

describe("ownEmail", () => {
  it.each([
    "https://vulnradar.dev",
    "https://VulnRadar.dev:8443/",
    "https://sandbox.vulnradar.dev",
  ])("keeps the shipped addresses on %s", async (url) => {
    expect(await on(url)).toEqual(SHIPPED);
  });

  it.each([
    "https://scanner.example.org",
    "http://localhost:3000",
    "https://notvulnradar.dev",
    "https://vulnradar.dev.example.org",
  ])("counts them as not set on %s", async (url) => {
    expect(await on(url)).toEqual([null, null, null]);
  });

  it("follows the saved public URL over the environment", async () => {
    saved.values = { APP_URL: "https://scanner.example.org" };
    expect(await on("https://vulnradar.dev")).toEqual([null, null, null]);
  });

  it("returns what an owner set as it is, on any host", async () => {
    saved.values = {
      LEGAL_EMAIL: "legal@example.org",
      SECURITY_EMAIL: "someone@vulnradar.dev",
    };
    expect(await on("https://scanner.example.org")).toEqual([
      "legal@example.org",
      "someone@vulnradar.dev",
      null,
    ]);
  });

  it("returns a constant edited in the source", async () => {
    // The setting's default is the constant, so both hold the same value.
    saved.values = { LEGAL_EMAIL: "legal@example.org" };
    vi.doMock("@/lib/config/config-values", async (original) => ({
      ...(await original<object>()),
      CONFIG_LEGAL_EMAIL: "legal@example.org",
    }));
    expect((await on("https://scanner.example.org"))[0]).toBe(
      "legal@example.org",
    );
  });
});
