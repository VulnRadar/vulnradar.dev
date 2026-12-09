import { describe, it, expect } from "vitest";
import { imageInfo } from "../../../../scripts/ci/site-checks/check-site.mjs";
import {
  SITE,
  good,
  has,
  jpeg,
  page,
  png,
  run,
  type Tags,
} from "./fixtures/site";

/**
 * A correct card on every page, and the Twitter card: og:*, twitter:*, and the
 * image each of them names, read from the bytes the server sends.
 */

const cardOf = async (tags: Tags, files = {}, extra = {}) => {
  const pages = { ...good(), "/c": page("/c", { tags, ...extra }) };
  const { result } = await run(pages, { files });
  return result.findings;
};

const image = (body: Buffer, type = "image/png") => ({
  "/og.png": { headers: { "content-type": type }, body },
});

describe("imageInfo", () => {
  it("reads a PNG's IHDR and a JPEG's start-of-frame", () => {
    expect(imageInfo(png(1200, 630))).toEqual({
      format: "png",
      width: 1200,
      height: 630,
    });
    expect(imageInfo(jpeg(800, 400))).toEqual({
      format: "jpeg",
      width: 800,
      height: 400,
    });
    expect(imageInfo(Buffer.from("not an image"))).toEqual({
      format: "unknown",
      width: 0,
      height: 0,
    });
  });

  it("skips a JPEG's earlier segments to find the frame", () => {
    const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46]);
    const b = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      app0,
      jpeg(1200, 630).subarray(2),
    ]);
    expect(imageInfo(b)).toEqual({ format: "jpeg", width: 1200, height: 630 });
  });
});

describe("og", () => {
  it("is clean for a complete card", async () => {
    const findings = await cardOf({});
    expect(findings.filter((f) => f.page === "/c")).toEqual([]);
  });

  it.each<[string, Tags]>([
    ["og:title that differs from the title", { "og:title": "Something else" }],
    [
      "og:description that differs from the meta description",
      { "og:description": "Other words" },
    ],
    [
      "og:url that differs from the canonical",
      { "og:url": `${SITE}/elsewhere` },
    ],
    ["og:type that is neither website nor article", { "og:type": "product" }],
    ["no og:site_name", { "og:site_name": null }],
    ["no og:image", { "og:image": null }],
    ["no og:image:width", { "og:image:width": null }],
    ["no og:image:height", { "og:image:height": null }],
    ["no og:image:type", { "og:image:type": null }],
    ["no og:image:alt", { "og:image:alt": null }],
    ["an og:locale that is not en_US", { "og:locale": "es_ES" }],
    ["no og:locale", { "og:locale": null }],
    ["an og:locale:alternate", { "og:locale:alternate": "es_ES" }],
  ])("reports %s", async (_name, tags) => {
    expect(has(await cardOf(tags), "/c", "og")).toBe(true);
  });

  it("accepts article as a type", async () => {
    expect(has(await cardOf({ "og:type": "article" }), "/c", "og")).toBe(false);
  });

  it("reports an og:site_name that differs between pages, on the later path", async () => {
    const pages = {
      ...good(),
      "/a": page("/a"),
      "/b": page("/b", { tags: { "og:site_name": "Other Name" } }),
    };
    const { result } = await run(pages);
    expect(has(result.findings, "/b", "og")).toBe(true);
    expect(has(result.findings, "/a", "og")).toBe(false);
  });
});

describe("og-image", () => {
  it("reports an image that is relative or on another site, without fetching it", async () => {
    const { result, site } = await run({
      ...good(),
      "/rel": page("/rel", {
        tags: { "og:image": "/og.png", "twitter:image": "/og.png" },
      }),
      "/far": page("/far", {
        tags: { "og:image": "https://cdn.invalid/og.png" },
      }),
    });
    expect(has(result.findings, "/rel", "og-image")).toBe(true);
    expect(has(result.findings, "/far", "og-image")).toBe(true);
    expect(site.hits.every((h) => !h.url.includes("cdn.invalid"))).toBe(true);
  });

  it("reports an image that does not answer 200", async () => {
    const findings = await cardOf({
      "og:image": `${SITE}/gone.png`,
      "twitter:image": `${SITE}/gone.png`,
    });
    expect(has(findings, "/c", "og-image")).toBe(true);
  });

  it("reports an image whose Content-Type is not the one og:image:type names", async () => {
    const findings = await cardOf({}, image(png(1200, 630), "image/jpeg"));
    expect(has(findings, "/c", "og-image")).toBe(true);
  });

  it("reports an image over 5 MB", async () => {
    const big = Buffer.concat([png(1200, 630), Buffer.alloc(5 * 1024 * 1024)]);
    expect(has(await cardOf({}, image(big)), "/c", "og-image")).toBe(true);
  });

  it("fetches each distinct image once", async () => {
    const pages = { ...good(), "/c": page("/c"), "/d": page("/d") };
    const { site } = await run(pages);
    expect(site.hits.filter((h) => h.url === "/og.png")).toHaveLength(1);
  });
});

describe("og-image-size", () => {
  it("reports a 1200 by 600 PNG, even when the tags say so", async () => {
    const findings = await cardOf(
      { "og:image:height": "600" },
      image(png(1200, 600)),
    );
    expect(has(findings, "/c", "og-image-size")).toBe(true);
  });

  it("reports a PNG whose size is not the one the tags state", async () => {
    expect(
      has(await cardOf({}, image(png(1200, 628))), "/c", "og-image-size"),
    ).toBe(true);
  });

  it("reports a JPEG served as image/png", async () => {
    const findings = await cardOf({}, image(jpeg(1200, 630)));
    expect(has(findings, "/c", "og-image-size")).toBe(true);
    expect(has(findings, "/c", "og-image")).toBe(false);
  });

  it("accepts a 1200 by 630 JPEG that says it is one", async () => {
    const findings = await cardOf(
      { "og:image:type": "image/jpeg" },
      image(jpeg(1200, 630), "image/jpeg"),
    );
    expect(findings.filter((f) => f.page === "/c")).toEqual([]);
  });

  it("reports bytes that are neither", async () => {
    expect(
      has(
        await cardOf({}, image(Buffer.from("<html>"))),
        "/c",
        "og-image-size",
      ),
    ).toBe(true);
  });
});

describe("twitter", () => {
  it.each<[string, Tags]>([
    ["a card that is not summary_large_image", { "twitter:card": "summary" }],
    ["no card", { "twitter:card": null }],
    ["a title that differs from og:title", { "twitter:title": "Else" }],
    [
      "a description that differs from og:description",
      { "twitter:description": "Else" },
    ],
    [
      "an image that differs from og:image",
      { "twitter:image": `${SITE}/logo.png` },
    ],
    [
      "an image alt that differs from og:image:alt",
      { "twitter:image:alt": "Different" },
    ],
    ["no twitter:site", { "twitter:site": null }],
    ["a twitter:site that is not a handle", { "twitter:site": "vulnradardev" }],
    [
      "an image alt over 420 characters",
      { "twitter:image:alt": "a".repeat(421), "og:image:alt": "a".repeat(421) },
    ],
  ])("reports %s", async (_name, tags) => {
    expect(has(await cardOf(tags), "/c", "twitter")).toBe(true);
  });

  it("reports a twitter:site that is not the same handle on every page", async () => {
    const pages = {
      ...good(),
      "/a": page("/a"),
      "/b": page("/b", { tags: { "twitter:site": "@someoneelse" } }),
    };
    const { result } = await run(pages);
    expect(has(result.findings, "/b", "twitter")).toBe(true);
    expect(has(result.findings, "/a", "twitter")).toBe(false);
  });
});
