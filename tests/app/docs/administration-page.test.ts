import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Cloudflare rewrites anything shaped like an email address on a proxied page
 * into a protected-email link, which turns a copied SQL sample into nonsense.
 * Samples on this page use a placeholder with no @ in it.
 */
describe("/docs/administration SQL samples", () => {
  it("never write out an email address", () => {
    const page = readFileSync("app/docs/administration/page.tsx", "utf8");
    expect(page).not.toMatch(/WHERE\s+email\s*=\s*(?:'|&apos;)[^'&]*@/i);
  });
});

describe("/docs/administration staff two-factor", () => {
  const page = readFileSync("app/docs/administration/page.tsx", "utf8")
    .replace(/\{" "\}/g, " ")
    .replace(/<\/?InlineCode>/g, "")
    .replace(/\s+/g, " ");

  it("says ENFORCE_STAFF_2FA is on for new installs, as the shipped default is", async () => {
    const { CONFIG_ENFORCE_STAFF_2FA } =
      await import("@/lib/config/config-values");
    expect(CONFIG_ENFORCE_STAFF_2FA).toBe(true);
    expect(page).toContain(
      "ENFORCE_STAFF_2FA is on by default for new installs",
    );
    expect(page).not.toMatch(/ENFORCE_STAFF_2FA is off by default/);
  });

  it("says an upgrade with staff lacking two-factor keeps it off", () => {
    expect(page).toContain("An upgrade from before 4.0.0 is not switched on");
    expect(page).toContain("the server saves the setting as off");
    // decideStaffTwoFactorDefault writes no row over an environment pin.
    expect(page).toContain(
      "ENFORCE_STAFF_2FA environment variable, if you set one, is left to decide instead",
    );
  });

  it("describes the step-up in front of updates and impersonation", () => {
    expect(page).toContain("applying an update");
    expect(page).toContain("starting an impersonation");
    expect(page).toContain("backup codes are not accepted here");
    expect(page).toContain(
      "An account with no password needs an authenticator app",
    );
  });
});

describe("/docs/administration backup sidecar", () => {
  // /docs/config says the IV and tag travel inside the file. A callout here
  // telling operators every backup dies without its .json contradicted it.
  it("limits the sidecar warning to the files that still need one", () => {
    const page = readFileSync("app/docs/administration/page.tsx", "utf8")
      .replace(/\{" "\}/g, " ")
      .replace(/<\/?InlineCode>/g, "")
      .replace(/\s+/g, " ");
    expect(page).not.toContain("Keep the sidecar file");
    expect(page).toContain("in a header at the start of the file");
    expect(page).toContain("written before the header existed");
  });
});

describe("/docs/administration boot super admin promotion", () => {
  it("says the promotion row is a system event that is not archived", () => {
    const page = readFileSync(
      "app/docs/administration/page.tsx",
      "utf8",
    ).replace(/\s+/g, " ");
    expect(page).toContain("as a critical system event");
    expect(page).toContain("is not archived, so it is not a permanent record");
  });
});
