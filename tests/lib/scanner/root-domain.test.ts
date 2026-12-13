import { describe, it, expect } from "vitest";
import {
  extractRootDomain,
  registrableDomain,
} from "@/lib/scanner/root-domain";

describe("extractRootDomain", () => {
  it.each([
    ["sandbox.vulnradar.dev", "vulnradar.dev"],
    ["www.example.com", "example.com"],
    ["example.com", "example.com"],
    ["shop.example.co.uk", "example.co.uk"],
    ["anpe.nat.tn", "anpe.nat.tn"],
    ["shop.example.org.in", "example.org.in"],
    ["x.example.com.tr", "example.com.tr"],
    ["a.example.com.sg", "example.com.sg"],
    ["mail.shop.co.id", "shop.co.id"],
  ])("%s -> %s", (host, root) => {
    expect(extractRootDomain(host)).toBe(root);
    expect(registrableDomain(host)).toBe(root);
  });

  it("treats a private-section suffix as an ordinary one", () => {
    expect(extractRootDomain("tenant.github.io")).toBe("github.io");
  });

  // The per-site scan limit keys on this, so a name tldts would refuse
  // (underscore label, trailing dot) must not get a bucket of its own.
  it("gives underscore and trailing-dot hosts the same key as the site", () => {
    for (const host of ["a_1.x.test", "a_2.x.test", "x.test.", "shop.x.test"]) {
      expect(extractRootDomain(host)).toBe("x.test");
    }
  });

  it("returns what the list cannot place unchanged", () => {
    expect(extractRootDomain("co.uk")).toBe("co.uk");
    expect(extractRootDomain("localhost")).toBe("localhost");
    expect(extractRootDomain("203.0.113.7")).toBe("203.0.113.7");
  });
});
