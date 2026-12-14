import { describe, it, expect, vi } from "vitest";
import { PREF_GROUPS } from "@/components/auth/unsubscribe-prefs";
import {
  PREFERENCE_COPY,
  UNSUBSCRIBABLE_COLUMNS,
  isSecurityColumn,
} from "@/lib/notifications/columns";

/**
 * /unsubscribe is reached with a token from an email footer, and the token can
 * only change UNSUBSCRIBABLE_COLUMNS. A row outside that list would be a switch
 * that moves, says "Saved." and changes nothing; a column missing from the
 * rows is mail the recipient has no way to stop from the link they were sent.
 */
describe("PREF_GROUPS", () => {
  const rows = PREF_GROUPS.flatMap((group) => group.rows);

  it("lists exactly the columns the token can change", () => {
    expect(rows.map((row) => row.key).sort()).toEqual(
      [...UNSUBSCRIBABLE_COLUMNS].sort(),
    );
  });

  it("has no security group and no security row", () => {
    expect(PREF_GROUPS.map((group) => group.label)).not.toContain("Security");
    for (const { key } of rows) {
      expect(isSecurityColumn(key), key).toBe(false);
    }
  });

  it("takes every label and description from the shared table", () => {
    for (const { key, label, description } of rows) {
      expect(label, key).toBe(PREFERENCE_COPY[key].label);
      expect(description, key).toBe(PREFERENCE_COPY[key].description);
    }
  });

  it("lists each column exactly once", () => {
    const keys = rows.map((row) => row.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("puts certificate expiry with the scan mail, and reminders and referral sign-ups with product mail", () => {
    const groupOf = (key: string) =>
      PREF_GROUPS.find((group) => group.rows.some((row) => row.key === key))
        ?.label;
    expect(groupOf("email_cert_expiry")).toBe("Scanning");
    expect(groupOf("email_reminders")).toBe("Product");
    expect(groupOf("email_referrals")).toBe("Product");
  });

  it("keeps the Critical findings switch", () => {
    expect(rows.map((row) => row.key)).toContain("email_critical_findings");
  });
});

describe("PREF_GROUPS on a build with billing compiled out", () => {
  it("leaves out the referral sign-ups row, since there is no program to send it", async () => {
    vi.resetModules();
    vi.doMock("@/lib/config/client-constants", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      BILLING_ENABLED: false,
    }));
    try {
      const { PREF_GROUPS: groups } =
        await import("@/components/auth/unsubscribe-prefs");
      const keys = groups.flatMap((group) => group.rows.map((row) => row.key));
      expect(keys).not.toContain("email_referrals");
      expect(keys).toContain("email_reminders");
    } finally {
      vi.doUnmock("@/lib/config/client-constants");
      vi.resetModules();
    }
  });
});
