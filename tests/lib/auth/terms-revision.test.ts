import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  needsTermsReaccept,
  showTermsRevisionNotice,
  termsRevisionStorageKey,
  termsShownDate,
} from "@/lib/auth/terms-revision";
import {
  CONFIG_TERMS_REVISED_AT,
  CONFIG_TERMS_UPDATED_AT,
} from "@/lib/config/config-values";

const ACCEPTED = "2026-09-01T12:00:00.000Z";

describe("terms revision vs re-acceptance", () => {
  it("ships a revision date later than the re-accept date", () => {
    expect(CONFIG_TERMS_UPDATED_AT).toBe("2026-08-14");
    expect(CONFIG_TERMS_REVISED_AT).toBe("2026-12-23");
  });

  it("does not ask a user who accepted on 2026-09-01 to re-accept", () => {
    expect(needsTermsReaccept(ACCEPTED, CONFIG_TERMS_UPDATED_AT)).toBe(false);
  });

  it("still asks for re-acceptance when the re-accept date moves past it", () => {
    expect(needsTermsReaccept(ACCEPTED, "2026-12-06")).toBe(true);
  });

  it("never blocks on a missing or unparseable re-accept date", () => {
    expect(needsTermsReaccept(ACCEPTED, null)).toBe(false);
    expect(needsTermsReaccept(ACCEPTED, "not-a-date")).toBe(false);
  });

  it("keeps the gate on the re-accept date, not the revision date", () => {
    const gate = readFileSync(
      path.resolve(__dirname, "../../../components/auth/tos-gate.tsx"),
      "utf8",
    );
    expect(gate).toContain(
      "needsTermsReaccept(me.tosAcceptedAt, me.termsUpdatedAt)",
    );
    expect(gate).not.toContain("termsRevisedAt");
  });
});

describe("terms revision notice", () => {
  it("shows for a user who accepted before the revision", () => {
    expect(
      showTermsRevisionNotice(ACCEPTED, CONFIG_TERMS_REVISED_AT, false),
    ).toBe(true);
  });

  it("does not show once dismissed", () => {
    expect(
      showTermsRevisionNotice(ACCEPTED, CONFIG_TERMS_REVISED_AT, true),
    ).toBe(false);
  });

  it("does not show for a user who accepted after the revision", () => {
    expect(
      showTermsRevisionNotice(
        "2027-01-05T09:00:00.000Z",
        CONFIG_TERMS_REVISED_AT,
        false,
      ),
    ).toBe(false);
  });

  it("does not show without an acceptance or a revision date", () => {
    expect(showTermsRevisionNotice(null, CONFIG_TERMS_REVISED_AT, false)).toBe(
      false,
    );
    expect(showTermsRevisionNotice(ACCEPTED, null, false)).toBe(false);
  });

  it("remembers dismissal per revision date", () => {
    expect(termsRevisionStorageKey("2026-12-06")).not.toBe(
      termsRevisionStorageKey("2027-01-10"),
    );
    expect(termsRevisionStorageKey("2026-12-06")).toContain("2026-12-06");
  });
});

describe("termsShownDate", () => {
  it("shows the revision date when it is later", () => {
    expect(termsShownDate("2026-08-14", "2026-12-06")).toBe("2026-12-06");
  });

  it("shows the re-accept date if someone sets it later", () => {
    expect(termsShownDate("2027-02-01", "2026-12-06")).toBe("2027-02-01");
  });
});
