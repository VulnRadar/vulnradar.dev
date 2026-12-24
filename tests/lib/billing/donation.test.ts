import { describe, expect, it } from "vitest";
import { parseDonationAmount, takesDonations } from "@/lib/billing/donation";

describe("parseDonationAmount", () => {
  it.each([
    ["12", 1200],
    ["12.5", 1250],
    ["12,50", 1250],
    [" 5.05 ", 505],
  ])("reads %s", (text, cents) => {
    expect(parseDonationAmount(text)).toBe(cents);
  });

  it.each(["", "abc", "-5", "1,000", "5.555", "1e3", "$5"])(
    "does not guess at %s",
    (text) => {
      expect(parseDonationAmount(text)).toBeNull();
    },
  );
});

describe("takesDonations", () => {
  it.each([
    ["https://vulnradar.dev", true],
    ["https://staging.vulnradar.dev", true],
    ["http://localhost:3000", true],
    ["https://scanner.example.org", false],
    ["https://evilvulnradar.dev", false],
    ["", false],
  ])("%s: %s", (url, expected) => {
    expect(takesDonations(url)).toBe(expected);
  });
});
