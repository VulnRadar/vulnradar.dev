import { expect, it } from "vitest";
import { shortUrl } from "@/lib/ui/parse-url";

it.each([
  ["https://example.com/", "example.com"],
  ["http://example.com:8080/", "example.com:8080"],
  ["https://example.com/docs/", "example.com/docs"],
  ["https://example.com/?a=1", "example.com/?a=1"],
  ["owner/repo", "owner/repo"],
])("shows %s as %s", (url, shown) => {
  expect(shortUrl(url)).toBe(shown);
});
