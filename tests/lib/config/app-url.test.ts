import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicAppUrl } from "@/lib/config/app-url";
import { CONFIG_APP_URL } from "@/lib/config/config-values";

const SHIPPED = "https://shipped.example";
const BUILT = "https://built.example";

/** `document` as the browser has it once <html data-app-url="..."> is parsed. */
function browser(attribute: string | null) {
  vi.stubGlobal("document", {
    documentElement: {
      getAttribute: (name: string) =>
        name === "data-app-url" ? attribute : null,
    },
  });
}

beforeEach(() => {
  vi.stubEnv("APP_URL", undefined);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("publicAppUrl on the server", () => {
  it("takes APP_URL, then NEXT_PUBLIC_APP_URL, over the value the build had", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://public.example");
    expect(publicAppUrl(BUILT, SHIPPED)).toBe("https://public.example");
    vi.stubEnv("APP_URL", "https://scanner.example");
    expect(publicAppUrl(BUILT, SHIPPED)).toBe("https://scanner.example");
  });

  it("falls back to the build value, then to the shipped one", () => {
    expect(publicAppUrl(BUILT, SHIPPED)).toBe(BUILT);
    expect(publicAppUrl("", SHIPPED)).toBe(SHIPPED);
    expect(publicAppUrl(undefined, SHIPPED)).toBe(SHIPPED);
  });

  it.each([
    "",
    "   ",
    "scanner.example",
    "localhost:3000",
    "javascript:alert(1)",
    "ftp://scanner.example",
    "https://",
  ])("passes over %j", (value) => {
    vi.stubEnv("APP_URL", value);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://public.example");
    expect(publicAppUrl(BUILT, SHIPPED)).toBe("https://public.example");
  });

  it.each([
    ["https://scanner.example/", "https://scanner.example"],
    ["https://scanner.example///", "https://scanner.example"],
    [" https://Scanner.Example:443 ", "https://scanner.example"],
    ["http://localhost:3000", "http://localhost:3000"],
    ["https://example.com/scanner/", "https://example.com/scanner"],
    ["https://user:pw@scanner.example/?a=1#b", "https://scanner.example"],
  ])("reads %j as %s", (value, expected) => {
    vi.stubEnv("APP_URL", value);
    expect(publicAppUrl(BUILT, SHIPPED)).toBe(expected);
  });

  it("cannot carry markup or a second line into what prints it", () => {
    vi.stubEnv("APP_URL", 'https://scanner.example/"><script>\nDisallow: /');
    expect(publicAppUrl(BUILT, SHIPPED)).not.toMatch(/["<>\s]/);
  });
});

describe("publicAppUrl in the browser", () => {
  it("takes what the server wrote on <html>, over the build value", () => {
    browser("https://scanner.example");
    expect(publicAppUrl(BUILT, SHIPPED)).toBe("https://scanner.example");
  });

  it("falls back to the build value, then to the shipped one", () => {
    browser(null);
    expect(publicAppUrl(BUILT, SHIPPED)).toBe(BUILT);
    expect(publicAppUrl("", SHIPPED)).toBe(SHIPPED);
    browser("not a url");
    expect(publicAppUrl(BUILT, SHIPPED)).toBe(BUILT);
  });

  it("never reads the environment there, so both sides agree on the attribute", () => {
    vi.stubEnv("APP_URL", "https://elsewhere.example");
    browser("https://scanner.example");
    expect(publicAppUrl(BUILT, SHIPPED)).toBe("https://scanner.example");
  });
});

describe("the APP_URL constant", () => {
  async function constants() {
    vi.resetModules();
    const [client, server] = await Promise.all([
      import("@/lib/config/client-constants"),
      import("@/lib/config/constants"),
    ]);
    expect(server.APP_URL).toBe(client.APP_URL);
    return client;
  }

  it("is the running server's URL, and so is everything derived from it", async () => {
    vi.stubEnv("APP_URL", "https://scanner.example/");
    const { APP_URL, LOGO_URL } = await constants();
    expect(APP_URL).toBe("https://scanner.example");
    expect(LOGO_URL).toMatch(/^https:\/\/scanner\.example\//);
  });

  it("gives the browser the same string from the server's attribute", async () => {
    vi.stubEnv("APP_URL", "https://Scanner.example/");
    const onServer = (await constants()).APP_URL;
    vi.stubEnv("APP_URL", undefined);
    browser(onServer);
    expect((await constants()).APP_URL).toBe(onServer);
  });

  it("is CONFIG_APP_URL when nothing is set", async () => {
    expect((await constants()).APP_URL).toBe(CONFIG_APP_URL);
  });
});
