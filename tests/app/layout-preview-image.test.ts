/**
 * The preview image a shared link shows is printed as a path and made absolute
 * against metadataBase, so its scheme is the one the configured site URL has.
 * vulnradar.dev has to keep https links whatever a self-hosted install does.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG_APP_URL } from "@/lib/config/config-values";

// The layout reads the database when it renders; only its metadata is read here.
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

// The first import loads the whole layout, which outlasts the 5s CI default.
vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("APP_URL", undefined);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function previewImages(appUrl?: string): Promise<string[]> {
  if (appUrl) vi.stubEnv("APP_URL", appUrl);
  const { generateMetadata } = await import("@/app/layout");
  const { metadataBase, openGraph, twitter } = generateMetadata();
  const images = [openGraph?.images, twitter?.images].flat() as {
    url: string;
  }[];
  expect(images).toHaveLength(2);
  return images.map(({ url }) => new URL(url, metadataBase!).href);
}

describe("the preview image link", () => {
  it.each([
    ["the shipped site URL", undefined],
    ["https://vulnradar.dev as APP_URL", "https://vulnradar.dev"],
  ])("is https on vulnradar.dev, with %s", async (_, appUrl) => {
    expect(CONFIG_APP_URL).toBe("https://vulnradar.dev");
    for (const image of await previewImages(appUrl)) {
      expect(image).toMatch(/^https:\/\/vulnradar\.dev\//);
    }
  });

  it.each(["http://localhost:3000", "https://scanner.example"])(
    "has the scheme and host of %s",
    async (appUrl) => {
      for (const image of await previewImages(appUrl)) {
        expect(new URL(image).origin).toBe(appUrl);
      }
    },
  );
});
