/**
 * The Google and Bing ownership tags used to read NEXT_PUBLIC_* values that
 * Next inlines at build time, and the Docker image passes no build arguments
 * for them, so a self-hoster on the image could never emit the tag. The
 * server-only names are read on each render now, and the public names stay as
 * a fallback.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const NAMES = [
  "GOOGLE_SITE_VERIFICATION",
  "BING_SITE_VERIFICATION",
  "NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION",
  "NEXT_PUBLIC_BING_SITE_VERIFICATION",
];

afterEach(() => {
  vi.unstubAllEnvs();
});

function clear() {
  for (const n of NAMES) vi.stubEnv(n, "");
}

async function verification() {
  const { getSiteVerification } = await import("@/lib/config/constants");
  return getSiteVerification();
}

describe("getSiteVerification", () => {
  it("is empty by default, so no tag is emitted", async () => {
    clear();
    expect(await verification()).toEqual({ google: "", bing: "" });
  });

  it("reads the server-only names at call time, after the module loaded", async () => {
    clear();
    await verification();
    vi.stubEnv("GOOGLE_SITE_VERIFICATION", "g-runtime");
    vi.stubEnv("BING_SITE_VERIFICATION", "b-runtime");
    expect(await verification()).toEqual({
      google: "g-runtime",
      bing: "b-runtime",
    });
  });

  it("falls back to the public names", async () => {
    clear();
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION", "g-public");
    vi.stubEnv("NEXT_PUBLIC_BING_SITE_VERIFICATION", "b-public");
    expect(await verification()).toEqual({
      google: "g-public",
      bing: "b-public",
    });
  });

  it("prefers the server-only name when both are set", async () => {
    clear();
    vi.stubEnv("GOOGLE_SITE_VERIFICATION", "g-server");
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION", "g-public");
    expect((await verification()).google).toBe("g-server");
  });
});

describe("the root layout metadata", () => {
  async function metadata() {
    vi.resetModules();
    vi.doMock("next/headers", () => ({
      headers: async () => new Headers(),
      cookies: async () => ({ get: () => undefined }),
    }));
    vi.doMock("next-intl", () => ({ NextIntlClientProvider: () => null }));
    vi.doMock("next-intl/server", () => ({
      getLocale: async () => "en",
      getMessages: async () => ({}),
    }));
    vi.doMock("@/lib/admin/service-state", () => ({
      maintenanceGate: async () => ({ active: false }),
    }));
    vi.doMock("@/lib/notifications/active-notifications", () => ({
      loadActiveNotifications: async () => [],
    }));
    const none = () => null;
    const mocks: Record<string, string[]> = {
      "providers/theme-provider": ["ThemeProvider"],
      "auth/tos-gate": ["TosGate"],
      "shared/backup-codes-mount": ["BackupCodesMount"],
      "modals/discord-profile-modal-wrapper": ["DiscordProfileModalWrapper"],
      "modals/github-profile-modal-wrapper": ["GithubProfileModalWrapper"],
      "providers/auth-provider": ["AuthProvider"],
      "ui/toaster": ["Toaster"],
      "admin/staff-heartbeat": ["StaffHeartbeat"],
      "admin/impersonation-banner": ["ImpersonationBanner"],
      "shared/site-notifications": ["SiteNotificationsWrapper"],
      "shared/cookie-notice": ["CookieNotice"],
      "shared/ipv4-capture": ["Ipv4Capture"],
      "shared/offline-banner": ["OfflineBanner"],
      "shared/command-palette-mount": ["CommandPaletteMount"],
      "shared/maintenance-screen": ["MaintenanceScreen"],
      "seo/structured-data": ["OrganizationStructuredData"],
      "shared/chat-widget-mount": ["ChatWidgetMount"],
      "shared/tour/tour-mount": ["TourMount"],
    };
    for (const [m, names] of Object.entries(mocks)) {
      vi.doMock(`@/components/${m}`, () =>
        Object.fromEntries(names.map((n) => [n, none])),
      );
    }
    vi.doMock("@/app/globals.css", () => ({}));
    const layout = await import("@/app/layout");
    return layout.generateMetadata();
  }

  it("emits both tags from runtime env", async () => {
    clear();
    vi.stubEnv("GOOGLE_SITE_VERIFICATION", "g-runtime");
    vi.stubEnv("BING_SITE_VERIFICATION", "b-runtime");
    const m = await metadata();
    expect(m.verification).toEqual({
      google: "g-runtime",
      other: { "msvalidate.01": "b-runtime" },
    });
  });

  it("omits verification entirely when nothing is set", async () => {
    clear();
    const m = await metadata();
    expect(m.verification).toBeUndefined();
  });

  it("emits only the tag that is set", async () => {
    clear();
    vi.stubEnv("NEXT_PUBLIC_BING_SITE_VERIFICATION", "b-public");
    const m = await metadata();
    expect(m.verification).toEqual({ other: { "msvalidate.01": "b-public" } });
  });
});
