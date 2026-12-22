/**
 * GET /api/security-txt, the one source of /.well-known/security.txt and
 * /security.txt (RFC 9116). Only the settings resolver is mocked.
 */
import { describe, it, expect, vi } from "vitest";

const settings = vi.hoisted(() => ({
  securityEmail: "disclosure@operator.test",
  appUrl: "https://scanner.operator.test",
}));

const APP_URL = "https://scanner.operator.test";

vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: string) =>
    key === "SECURITY_EMAIL" ? settings.securityEmail : undefined,
  ),
  getStoredSetting: vi.fn(async (key: string) =>
    key === "APP_URL" ? settings.appUrl : null,
  ),
}));

const { GET } = await import("@/app/api/security-txt/route");

function field(body: string, name: string): string[] {
  return body
    .split("\n")
    .filter((line) => line.startsWith(`${name}: `))
    .map((line) => line.slice(name.length + 2));
}

describe("GET /api/security-txt", () => {
  it("is served as plain text and cached for a day", async () => {
    const res = await GET();

    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=86400");
  });

  it("takes the contact from the SECURITY_EMAIL setting", async () => {
    const body = await (await GET()).text();

    expect(field(body, "Contact")).toContain("mailto:disclosure@operator.test");
    expect(body).not.toContain("security@vulnradar.dev");
  });

  it("lists only the contact page while the address is the shipped one", async () => {
    settings.securityEmail = "security@vulnradar.dev";
    try {
      const elsewhere = await (await GET()).text();
      expect(field(elsewhere, "Contact")).toEqual([`${APP_URL}/contact`]);
      expect(elsewhere).toMatch(/^Contact: /);
      expect(elsewhere).not.toContain("mailto:");

      settings.appUrl = "https://vulnradar.dev";
      const ours = await (await GET()).text();
      expect(field(ours, "Contact")).toEqual([
        "mailto:security@vulnradar.dev",
        "https://vulnradar.dev/contact",
      ]);
    } finally {
      settings.securityEmail = "disclosure@operator.test";
      settings.appUrl = APP_URL;
    }
  });

  // On a fixed clock, because the milliseconds are dropped: a value exactly a
  // year out also lands below "now plus a year" whenever the clock is mid-second.
  it("expires one day short of a year out, as the RFC recommends", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-03-15T12:00:00.500Z"),
    });
    try {
      const body = await (await GET()).text();

      expect(field(body, "Expires")).toEqual(["2027-03-14T12:00:00.000Z"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("points Policy at the site's security page and Acknowledgments at the hall of fame", async () => {
    const body = await (await GET()).text();

    expect(field(body, "Policy")).toEqual([`${APP_URL}/security`]);
    expect(field(body, "Acknowledgments")).toEqual([
      `${APP_URL}/security/hall-of-fame`,
    ]);
    expect(field(body, "Canonical")).toEqual([
      `${APP_URL}/.well-known/security.txt`,
    ]);
  });

  it("carries no Encryption field, because no key exists to publish", async () => {
    const body = await (await GET()).text();

    expect(field(body, "Encryption")).toEqual([]);
  });
});
