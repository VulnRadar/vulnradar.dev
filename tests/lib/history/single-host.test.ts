import { describe, expect, it } from "vitest";
import { singleHostOfList } from "@/lib/history/single-host";

const scans = (...urls: string[]) => urls.map((url) => ({ url }));

describe("singleHostOfList", () => {
  it("names the host when the search is a host and every row is on it", () => {
    expect(
      singleHostOfList(
        "example.com",
        scans("https://example.com/", "https://www.example.com/a"),
      ),
    ).toBe("example.com");
  });

  it("accepts a pasted URL and ignores case and a leading www", () => {
    expect(
      singleHostOfList(
        "https://WWW.Example.com/x",
        scans("https://example.com"),
      ),
    ).toBe("example.com");
  });

  it("is null when the substring also matched another host", () => {
    expect(
      singleHostOfList(
        "example.com",
        scans("https://example.com/", "https://example.com.attacker.test/"),
      ),
    ).toBeNull();
    expect(
      singleHostOfList(
        "example.com",
        scans("https://example.com/", "https://sub.example.com/"),
      ),
    ).toBeNull();
  });

  it("is null for free text, a bare word, an IP, or nothing loaded", () => {
    const rows = scans("https://example.com/");
    expect(singleHostOfList("", rows)).toBeNull();
    expect(singleHostOfList("example", rows)).toBeNull();
    expect(singleHostOfList("two words.com", rows)).toBeNull();
    expect(singleHostOfList("10.0.0.1", scans("http://10.0.0.1/"))).toBeNull();
    expect(singleHostOfList("example.com", [])).toBeNull();
  });
});
