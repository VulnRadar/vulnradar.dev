import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { scanFormPrivacy } from "@/lib/scanner/scan-form-privacy";

describe("scanFormPrivacy", () => {
  it("sends isPublic false for a signed-in scan on an untouched public-default account", () => {
    expect(
      scanFormPrivacy({ hasLogin: true, chosen: false, keepPrivate: false }),
    ).toEqual({ keepPrivate: true, isPublic: false, forcedByLogin: true });
  });

  it("sends isPublic false for a signed-in scan whose account default is still unknown", () => {
    expect(
      scanFormPrivacy({ hasLogin: true, chosen: false, keepPrivate: null }),
    ).toEqual({ keepPrivate: true, isPublic: false, forcedByLogin: true });
  });

  it("publishes a signed-in scan when the person turned the switch off themselves", () => {
    expect(
      scanFormPrivacy({ hasLogin: true, chosen: true, keepPrivate: false }),
    ).toEqual({ keepPrivate: false, isPublic: true, forcedByLogin: false });
  });

  it("keeps a signed-in scan private when the person left the switch on", () => {
    expect(
      scanFormPrivacy({ hasLogin: true, chosen: true, keepPrivate: true }),
    ).toEqual({ keepPrivate: true, isPublic: false, forcedByLogin: false });
  });

  it("follows the account default on a scan with no login", () => {
    expect(
      scanFormPrivacy({ hasLogin: false, chosen: false, keepPrivate: false }),
    ).toEqual({ keepPrivate: false, isPublic: true, forcedByLogin: false });
    expect(
      scanFormPrivacy({ hasLogin: false, chosen: false, keepPrivate: true }),
    ).toEqual({ keepPrivate: true, isPublic: false, forcedByLogin: false });
  });

  it("omits the field while the account default is unknown", () => {
    expect(
      scanFormPrivacy({ hasLogin: false, chosen: false, keepPrivate: null }),
    ).toEqual({ keepPrivate: null, isPublic: undefined, forcedByLogin: false });
  });

  it("is what the form sends and shows", () => {
    const form = readFileSync("components/scanner/scan-form.tsx", "utf8");
    expect(form).toContain("isPublic: privacy.isPublic,");
    expect(form).toContain("keepPrivate={privacy.keepPrivate ?? false}");
    expect(form).toContain("privacy.forcedByLogin");
  });
});
