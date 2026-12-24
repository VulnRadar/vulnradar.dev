/**
 * resolveSharePubliclyListed: a new share is listed in /public-scans only
 * when the request explicitly says so. The account column
 * users.share_publicly_listed_by_default is never consulted, so accounts that
 * still store the old default of true do not list anything by accident.
 */
import { describe, it, expect } from "vitest";
import { resolveSharePubliclyListed } from "@/lib/scanner/share-privacy";

describe("resolveSharePubliclyListed", () => {
  it("lists only on an explicit true", () => {
    expect(resolveSharePubliclyListed(true)).toBe(true);
  });

  it("does not list on an explicit false", () => {
    expect(resolveSharePubliclyListed(false)).toBe(false);
  });

  it("does not list when the request says nothing", () => {
    expect(resolveSharePubliclyListed(undefined)).toBe(false);
  });
});
