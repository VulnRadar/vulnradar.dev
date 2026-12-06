/**
 * The per-request config next-intl is pointed at (lib/i18n/request.ts).
 *
 * It names a time zone. The server renders in UTC and a client component is
 * rendered once there before it hydrates, so without one a date argument in a
 * message can differ between the HTML and the hydrated page, and next-intl
 * logs its ENVIRONMENT_FALLBACK line once per process.
 */
import { describe, it, expect, vi } from "vitest";

const incoming = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  acceptLanguage: null as string | null,
}));

vi.mock("next-intl/server", () => ({
  // The real one wraps the function for Next to find; the function is the
  // thing under test.
  getRequestConfig: (fn: unknown) => fn,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (incoming.cookie ? { value: incoming.cookie } : undefined),
  }),
  headers: async () => ({ get: () => incoming.acceptLanguage }),
}));

interface Config {
  locale: string;
  timeZone?: string;
}

async function load(): Promise<Config> {
  const mod = await import("@/lib/i18n/request");
  return (mod.default as unknown as () => Promise<Config>)();
}

describe("the request config", () => {
  it("formats in UTC", async () => {
    expect((await load()).timeZone).toBe("UTC");
  });

  it("takes the language from the cookie before the browser's header", async () => {
    incoming.cookie = "ja";
    incoming.acceptLanguage = "de";
    expect((await load()).locale).toBe("ja");
  });

  it("falls back to the header, then English", async () => {
    incoming.cookie = undefined;
    incoming.acceptLanguage = "de-AT,de;q=0.9";
    expect((await load()).locale).toBe("de");
    incoming.acceptLanguage = null;
    expect((await load()).locale).toBe("en");
  });
});
