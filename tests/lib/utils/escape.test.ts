import { describe, it, expect } from "vitest";
import { escapeLikePattern, escapeRegExp } from "@/lib/utils/escape";

describe("escapeLikePattern", () => {
  it("escapes %, _ and the escape character itself", () => {
    expect(escapeLikePattern("100%")).toBe("100\\%");
    expect(escapeLikePattern("a_b")).toBe("a\\_b");
    expect(escapeLikePattern("C:\\path")).toBe("C:\\\\path");
  });

  it("leaves ordinary text alone", () => {
    expect(escapeLikePattern("shop.example.test/cart")).toBe(
      "shop.example.test/cart",
    );
  });
});

describe("escapeRegExp", () => {
  const SPECIALS = ".*+?^${}()|[]\\";

  it("makes every metacharacter match itself", () => {
    const re = new RegExp(`^${escapeRegExp(SPECIALS)}$`);
    expect(re.test(SPECIALS)).toBe(true);
  });

  it("stops a dot in a domain from matching any character", () => {
    const re = new RegExp(`^${escapeRegExp("example.com")}$`);
    expect(re.test("example.com")).toBe(true);
    expect(re.test("exampleXcom")).toBe(false);
  });
});
