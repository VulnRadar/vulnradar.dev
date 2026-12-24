import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Admin > Settings > Support email has to reach everything that names the
 * address, not only the staff alerts and the legal pages.
 */

const table = vi.hoisted(() => ({
  rows: [] as { key: string; value: string }[],
}));
vi.mock("@/lib/database/db", () => ({
  default: {
    query: async (sql: string) => ({
      rows: sql.includes("system_settings") ? table.rows : [],
    }),
  },
}));
// The real link keeps the address out of server HTML until it has mounted.
vi.mock("@/components/shared/email-link", () => ({
  EmailLink: ({ address }: { address: string }) => address,
}));
vi.mock("next-intl", async (original) => ({
  ...(await original<typeof import("next-intl")>()),
  useTranslations: () =>
    Object.assign((key: string) => key, {
      rich: (key: string, tags: { mail?: (chunks: string) => unknown }) =>
        tags.mail ? tags.mail(key) : key,
    }),
}));

const SAVED = "help@example.org";

async function load() {
  const runtime = await import("@/lib/config/runtime-config");
  const { supportEmail } = await import("@/lib/config/support-email");
  return { ...runtime, supportEmail };
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPPORT_EMAIL", "");
  vi.stubEnv("SUPPORT_EMAIL", "");
  table.rows = [];
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("vulnradar.supportEmail")
  ];
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the support address", () => {
  it("is the saved value, then the environment, then the shipped one", async () => {
    const { getSetting, invalidateSettingsCache, supportEmail } = await load();
    invalidateSettingsCache();
    expect(await getSetting("SUPPORT_EMAIL")).toBe("support@vulnradar.dev");
    expect(supportEmail()).toBe("support@vulnradar.dev");

    vi.stubEnv("NEXT_PUBLIC_SUPPORT_EMAIL", "built@example.org");
    expect(supportEmail()).toBe("built@example.org");
    vi.stubEnv("SUPPORT_EMAIL", "public@example.org");
    expect(await getSetting("SUPPORT_EMAIL")).toBe("public@example.org");
    expect(supportEmail()).toBe("public@example.org");

    table.rows = [{ key: "SUPPORT_EMAIL", value: SAVED }];
    invalidateSettingsCache();
    expect(await getSetting("SUPPORT_EMAIL")).toBe(SAVED);
    expect(supportEmail()).toBe(SAVED);

    // Cleared in the panel: the environment is back without a restart.
    table.rows = [];
    invalidateSettingsCache();
    await getSetting("SUPPORT_EMAIL");
    expect(supportEmail()).toBe("public@example.org");
  });

  it("reaches an email written before anything else read the settings", async () => {
    table.rows = [{ key: "SUPPORT_EMAIL", value: SAVED }];
    const { invalidateSettingsCache } = await load();
    invalidateSettingsCache();
    const { contactConfirmationEmail, twoFactorRecoveryCodeEmail } =
      await import("@/lib/email/email");

    const reply = await contactConfirmationEmail("en", {
      category: "Bug Report",
    });
    expect(reply.replyTo).toBe(SAVED);
    const code = await twoFactorRecoveryCodeEmail("en", "123456");
    expect(code.html).toContain(SAVED);
  });

  it("reaches a client page through <html data-support-email>", async () => {
    vi.stubGlobal("document", {
      documentElement: {
        getAttribute: (name: string) =>
          name === "data-support-email" ? SAVED : null,
      },
    });
    const { ContactQuickLinks } =
      await import("@/components/contact/contact-quick-links");

    expect(renderToStaticMarkup(createElement(ContactQuickLinks))).toContain(
      SAVED,
    );
  });

  it("is written on <html> by the layout, maintenance screen included", () => {
    const layout = readFileSync("app/layout.tsx", "utf8");

    expect(
      layout.match(/data-support-email=\{supportEmail\(\)\}/g),
    ).toHaveLength(2);
  });
});
