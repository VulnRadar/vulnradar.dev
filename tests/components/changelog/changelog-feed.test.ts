import { describe, it, expect } from "vitest";
import { CHANGELOG, type Release } from "@/lib/changelog/data";
import {
  FEED_ENTRY_LIMIT,
  buildChangelogFeed,
  escapeXml,
} from "@/components/changelog/changelog-feed";
import { GET } from "@/app/changelog/feed.xml/route";

const icon = CHANGELOG[0].changes[0].icon;

function release(
  version: string,
  date: string,
  extra: Partial<Release> = {},
): Release {
  return {
    version,
    date,
    title: "Fish & <chips>",
    highlights: false,
    changes: [{ icon, label: "a", desc: "b" }],
    ...extra,
  };
}

describe("buildChangelogFeed", () => {
  const xml = buildChangelogFeed(
    [
      release("2.0.0", "Unreleased"),
      release("1.1.0", "March 2, 2026", { summary: "It <works>." }),
      release("1.0.0", "March 1, 2026"),
    ],
    "https://example.test",
    "Acme",
  );

  it("is an Atom feed that points at itself and at the page", () => {
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="utf-8"\?>/);
    expect(xml).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
    expect(xml).toContain(
      'rel="self" type="application/atom+xml" href="https://example.test/changelog/feed.xml"',
    );
    expect(xml).toContain(
      '<link rel="alternate" type="text/html" href="https://example.test/changelog"/>',
    );
  });

  it("names an author, which Atom requires when entries carry none", () => {
    expect(xml).toContain("<author><name>Acme</name></author>");
  });

  it("leaves out a release that has not shipped", () => {
    expect(xml).not.toContain("2.0.0");
    expect(xml.match(/<entry>/g)).toHaveLength(2);
  });

  it("gives each entry a permalink id, a dated updated and a heading with the product and version", () => {
    expect(xml).toContain("<id>https://example.test/changelog/1.1.0</id>");
    expect(xml).toContain("<updated>2026-03-02T00:00:00Z</updated>");
    expect(xml).toContain(
      "<title>Acme 1.1.0: Fish &amp; &lt;chips&gt;</title>",
    );
  });

  it("escapes what it embeds and uses a count when there is no summary", () => {
    expect(xml).toContain("<summary>It &lt;works&gt;.</summary>");
    expect(xml).toContain("<summary>1 change.</summary>");
    expect(xml).not.toContain("<chips>");
  });

  it("takes the feed date from the newest dated release", () => {
    expect(xml).toContain(
      "<updated>2026-03-02T00:00:00Z</updated>\n  <author>",
    );
  });

  it("is capped", () => {
    const many = Array.from({ length: FEED_ENTRY_LIMIT + 5 }, (_, i) =>
      release(`1.0.${i}`, "March 1, 2026"),
    );
    const feed = buildChangelogFeed(many, "https://example.test", "Acme");
    expect(feed.match(/<entry>/g)).toHaveLength(FEED_ENTRY_LIMIT);
  });

  it("escapes the five XML specials", () => {
    expect(escapeXml(`<a href="x">&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;",
    );
  });
});

describe("GET /changelog/feed.xml", () => {
  it("serves the real history as Atom", async () => {
    const res = GET();
    expect(res.headers.get("content-type")).toBe(
      "application/atom+xml; charset=utf-8",
    );
    const body = await res.text();
    const dated = CHANGELOG.filter(
      (r) => !Number.isNaN(Date.parse(`${r.date} UTC`)),
    );
    expect(body.match(/<entry>/g)?.length).toBe(
      Math.min(dated.length, FEED_ENTRY_LIMIT),
    );
    expect(body).toContain(`/changelog/${dated[0].version}</id>`);
  });
});
