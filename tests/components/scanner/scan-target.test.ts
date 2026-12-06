import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  CHECK_FAMILIES,
  autoDisableFamilies,
  buildScanSelection,
  discoverUrl,
  looksLikeDomain,
  looksLikeIp,
  normalizeTarget,
} from "@/components/scanner/scan-target";
import type { Category } from "@/lib/scanner/types";

const ALL = new Set<Category>(CHECK_FAMILIES.map((f) => f.id));
const NO_PROBES = new Set<never>();

function select(rawUrl: string, enabled: ReadonlySet<Category> = ALL) {
  return buildScanSelection({
    rawUrl,
    enabledFamilies: enabled,
    selectedActiveProbes: NO_PROBES,
  });
}

describe("what the scan form sends for the target", () => {
  it("keeps an explicit http:// and leaves ssl and tls out of the run", () => {
    const { url, scanners } = select("http://example.com");
    expect(url).toBe("http://example.com");
    expect(scanners).toBeDefined();
    expect(scanners).not.toContain("ssl");
    expect(scanners).not.toContain("tls");
    expect(scanners).toContain("headers");
  });

  it("keeps an explicit https:// and every family on, so scanners stays omitted", () => {
    const { url, scanners } = select("https://example.com");
    expect(url).toBe("https://example.com");
    expect(scanners).toBeUndefined();
  });

  it("sends a bare domain as typed and treats it as https", () => {
    const { url, scanners } = select("example.com");
    expect(url).toBe("example.com");
    expect(scanners).toBeUndefined();
  });

  it("matches the scheme case-insensitively and drops a trailing slash", () => {
    const { url, scanners } = select("  HTTP://Example.com/ ");
    expect(url).toBe("HTTP://Example.com");
    expect(scanners).not.toContain("ssl");
  });

  it("drops only the schemes the scanner does not speak", () => {
    expect(normalizeTarget("wss://example.com/")).toBe("example.com");
    expect(normalizeTarget("ftp://example.com")).toBe("example.com");
    expect(normalizeTarget("sftp://example.com")).toBe("example.com");
    expect(normalizeTarget("https://example.com")).toBe("https://example.com");
    expect(normalizeTarget("http://example.com")).toBe("http://example.com");
  });

  it("still validates a target that carries a scheme", () => {
    expect(looksLikeDomain("http://example.com")).toBe(true);
    expect(looksLikeDomain("https://example.com/path")).toBe(true);
    expect(looksLikeIp("http://203.0.113.10")).toBe(true);
    expect(looksLikeDomain("http://")).toBe(false);
  });

  it("only switches ssl and tls off for http, not for https or no scheme", () => {
    expect(autoDisableFamilies("http://example.com").has("ssl")).toBe(true);
    expect(autoDisableFamilies("http://example.com").has("tls")).toBe(true);
    expect(autoDisableFamilies("https://example.com").size).toBe(0);
    expect(autoDisableFamilies("example.com").size).toBe(0);
  });

  it("keeps a family the person switched off off, on either scheme", () => {
    const withoutDns = new Set(ALL);
    withoutDns.delete("dns");
    expect(select("https://example.com", withoutDns).scanners).not.toContain(
      "dns",
    );
    expect(select("http://example.com", withoutDns).scanners).not.toContain(
      "dns",
    );
  });
});

describe("the crawl discovery start URL", () => {
  it("uses the scheme the person typed instead of prefixing it again", () => {
    expect(discoverUrl("http://example.com")).toBe("http://example.com");
    expect(discoverUrl("https://example.com")).toBe("https://example.com");
    expect(discoverUrl("http://example.com")).not.toContain("https://http");
  });

  it("assumes https for a bare domain", () => {
    expect(discoverUrl("example.com")).toBe("https://example.com");
  });

  it("follows the payload: what a submit sends is what discovery starts from", () => {
    const sent = select("http://example.com").url;
    expect(discoverUrl(sent)).toBe("http://example.com");
    expect(discoverUrl(select("https://example.com").url)).toBe(
      "https://example.com",
    );
  });
});

describe("the dashboard's discovery call", () => {
  it("builds its body with discoverUrl, not a hand-written https:// prefix", () => {
    const page = readFileSync("app/dashboard/page.tsx", "utf8");
    expect(page).toContain("url: discoverUrl(url),");
    expect(page).not.toContain("url: `https://${url}`");
  });
});
