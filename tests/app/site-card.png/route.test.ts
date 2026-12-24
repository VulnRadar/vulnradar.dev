/**
 * public/og-image.png has the hosted service's address drawn on it, so a
 * self-hosted instance's links unfurled with somebody else's domain in the
 * picture. Such an instance links a card with its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const file = vi.hoisted(() => ({ bytes: null as Buffer | null }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const readFile = async (path: string) => file.bytes ?? actual.readFile(path);
  return { ...actual, readFile, default: { ...actual, readFile } };
});

const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 8);

async function bytesOfCard() {
  const { GET } = await import("@/app/site-card.png/route");
  const res = await GET();
  return { res, bytes: new Uint8Array(await res.arrayBuffer()) };
}

beforeEach(() => {
  file.bytes = null;
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("APP_URL", "https://scanner.example.org");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("which card the pages link", () => {
  it("is the drawn file on the instance whose address is on it", async () => {
    vi.stubEnv("APP_URL", "https://vulnradar.dev");
    const { SEO_OG_IMAGE } = await import("@/lib/config/constants");
    expect(SEO_OG_IMAGE).toMatch(/^\/og-image\.png\?v=[0-9a-f]{8}$/);
  });

  it("is the route anywhere else, with the same version", async () => {
    const { SEO_OG_IMAGE } = await import("@/lib/config/constants");
    expect(SEO_OG_IMAGE).toMatch(/^\/site-card\.png\?v=[0-9a-f]{8}$/);
  });
});

describe("GET /site-card.png", () => {
  it("draws a 1200x630 card that is not the shipped one", async () => {
    const { OG_IMAGE_HASH } = await import("@/lib/config/og-image.generated");
    const { OG_APP_HOST } = await import("@/app/_og/card");
    expect(OG_APP_HOST).toBe("scanner.example.org");

    const { res, bytes } = await bytesOfCard();
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
    const png = Buffer.from(bytes);
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    expect(sha(bytes)).not.toBe(OG_IMAGE_HASH);
  });

  it("serves the operator's own picture when they replaced the file", async () => {
    file.bytes = Buffer.from("an operator's own card");
    const { bytes } = await bytesOfCard();
    expect(Buffer.from(bytes)).toEqual(file.bytes);
  });
});
