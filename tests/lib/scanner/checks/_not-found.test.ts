import { describe, expect, it } from "vitest";
import {
  looksLikeErrorAnswer,
  looksLikeNotFoundPage,
} from "@/lib/scanner/checks/_not-found";

describe("looksLikeNotFoundPage", () => {
  it.each([
    "<title>Page not found</title>",
    "<title>404</title>",
    "<h1>We could not find that page</h1>",
    "<h1 class='x'>The page you asked for doesn't exist</h1>",
  ])("reads %s as a not-found page", (html) => {
    expect(looksLikeNotFoundPage(html)).toBe(true);
  });

  it("reads the words only where a page names itself", () => {
    expect(
      looksLikeNotFoundPage(
        "<title>Site settings</title><p>A page not found error means</p>",
      ),
    ).toBe(false);
  });

  it("does not match a title that merely contains digits", () => {
    expect(looksLikeNotFoundPage("<title>Top 4040 tips</title>")).toBe(false);
  });
});

describe("looksLikeErrorAnswer", () => {
  it("reads a JSON error document and a 4xx problem document", () => {
    expect(looksLikeErrorAnswer('{"error":{"code":"not_found"}}')).toBe(true);
    expect(looksLikeErrorAnswer('{"title":"Forbidden","status":403}')).toBe(
      true,
    );
  });

  it("does not read a resource", () => {
    expect(looksLikeErrorAnswer('{"id":7,"status":"active"}')).toBe(false);
    expect(looksLikeErrorAnswer('{"id":7,"status":200}')).toBe(false);
    expect(
      looksLikeErrorAnswer('{"error":false,"data":{"id":7,"name":"Ada"}}'),
    ).toBe(false);
    expect(looksLikeErrorAnswer('{"errors":[],"data":{"id":7}}')).toBe(false);
    expect(looksLikeErrorAnswer('{"error":null,"user":{"id":7}}')).toBe(false);
  });
});
