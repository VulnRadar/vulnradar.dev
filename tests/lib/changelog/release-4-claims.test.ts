import { describe, it, expect } from "vitest";
import { CHANGELOG } from "@/lib/changelog/data";

/**
 * The 4.0.0 block is written from what each piece of the release reported, and
 * nothing checks that the sentences stay true of the whole release. These are
 * the ones that claimed more than the code does.
 */
const release = CHANGELOG.find((r) => r.version === "4.0.0");

function desc(label: string): string {
  const entry = release?.changes.find((c) => c.label === label);
  if (!entry) throw new Error(`no 4.0.0 entry labelled ${label}`);
  return entry.desc;
}

describe("4.0.0 error code claims", () => {
  // `code` is added by ApiResponse.* and ApiResponse.fail. POST /scan and the
  // verify, bulk, crawl, status and single-history routes build their errors
  // with NextResponse.json and send none, so a line about every API error
  // promises a field those endpoints do not have.
  it("scopes the code to the errors the shared helpers send", () => {
    expect(desc("Error Codes on API Errors")).toMatch(
      /^Errors sent through the shared API helpers now include/,
    );
    expect(desc("Shared Error Codes for API v4")).toContain(
      "v3 errors sent through the shared API helpers keep every field",
    );
  });

  it("no longer reads as universal", () => {
    expect(desc("Error Codes on API Errors")).not.toMatch(/^API errors/);
    expect(desc("Shared Error Codes for API v4")).not.toContain(
      "v3 error bodies",
    );
  });
});

describe("4.0.0 sign-in destination", () => {
  // The client half and the server half of one feature were written as two
  // entries, and both told the reader the same three buttons keep the page.
  it("is one entry", () => {
    const about = (release?.changes ?? []).filter(
      (c) =>
        /destination|page you were heading to/i.test(c.desc) &&
        /Google, GitHub (and|or) Discord/.test(c.desc),
    );
    expect(about.map((c) => c.label)).toEqual([
      "Your Destination Survives Sign-Up and Provider Sign-In",
    ]);
  });
});

describe("4.0.0 team entries", () => {
  // Owner decision D7 builds team ownership transfer in this same release, so
  // an entry saying it cannot be done would ship contradicting another one.
  it("does not say ownership cannot be transferred", () => {
    for (const change of release?.changes ?? []) {
      expect(change.desc).not.toMatch(/ownership cannot be transferred/i);
    }
  });

  it("keeps the member_count change", () => {
    expect(desc("Team List Member Count")).toContain(
      "member_count as a number instead of a numeric string",
    );
  });
});

describe("4.0.0 wave 3b entries", () => {
  const changes = () => release?.changes ?? [];
  const labelsWhere = (match: (desc: string) => boolean) =>
    changes()
      .filter((c) => match(c.desc))
      .map((c) => c.label);

  // Each of these was told twice, by two pieces of the release that both
  // touched it, and the two tellings had already started to differ.
  it("tells the sign-up captcha timeout once", () => {
    expect(
      labelsWhere(
        (d) => /captcha/i.test(d) && /10 seconds|ten seconds/i.test(d),
      ),
    ).toEqual(["Third-Party Calls Give Up After Ten Seconds"]);
  });

  it("tells an admin's correction cancelling a waiting email change once", () => {
    expect(
      labelsWhere(
        (d) =>
          /\badmin\b/i.test(d) &&
          /(waiting|pending) (email )?(change|address)|change the account had waiting/i.test(
            d,
          ),
      ),
    ).toEqual(["Email Changes Wait for Confirmation"]);
  });

  it("tells the past gift expiry refusal once", () => {
    expect(
      labelsWhere((d) => /gift/i.test(d) && /in the past/i.test(d)),
    ).toEqual(["Gift Expiry Uses Your Local Time"]);
  });

  it("tells Force Logout's API key message once", () => {
    expect(
      labelsWhere((d) => /Force Logout/.test(d) && /API keys/.test(d)),
    ).toEqual(["Admin Actions on Protected Accounts Are Disabled Up Front"]);
  });

  // Crawls adopt the owner's verdicts in their own wave; until then the
  // entry must not promise every later scan.
  it("scopes dismissed false positives to the scans that honour them", () => {
    expect(desc("False Positives Stay Dismissed on Every Rescan")).toContain(
      "every later single-page or signed-in scan of the same site",
    );
  });
});

describe("4.0.0 exact-version CVE lookup", () => {
  it("is stated by one entry, not two", () => {
    const entries = (release?.changes ?? []).filter((c) =>
      /Drupal 10/.test(c.desc),
    );
    expect(entries.map((c) => c.label)).toEqual([
      "Fewer False CVE Matches From Software Versions",
    ]);
  });
});

describe("4.0.0 super admin bootstrap row", () => {
  // The row is a system event, so owner decision D4 keeps it for the critical
  // window and never archives it. The old row was a staff action and was.
  it("says it is kept for the critical window and not archived", () => {
    const text = desc("Super Admin Bootstrap Shown as a System Action");
    expect(text).toContain("365 days");
    expect(text).toContain("not archived");
  });
});

describe("4.0.0 boot audit rows", () => {
  // recordBoot reads the previous version from the newest boot.started row, so
  // an upgrade from a database that has none writes no version change.
  it("scopes the version change to the previous recorded start", () => {
    const text = desc("Boots, Backups and Updates in the Audit Log");
    expect(text).toContain("since the previous recorded start");
    expect(text).not.toContain("and any version change");
  });
});

describe("4.0.0 API playground entries", () => {
  // The playground defaults to the v4 document, which has no session-only
  // operations, so the earlier entry cannot promise them.
  it("does not promise session operations the v4 document does not have", () => {
    const text = desc("API Playground Fixes");
    expect(text).not.toMatch(/session/i);
    expect(text).toContain("public operations are sent without a key");
  });
});

describe("4.0.0 certificate end date", () => {
  it("lists the v3 shape change as an api change, not inside the product bullet", () => {
    const entry = release?.changes.find((c) => c.desc.includes("tlsNotAfter"));
    expect(entry?.category).toBe("api");
    expect(desc("Certificate Expiry Warnings")).not.toContain("tlsNotAfter");
  });
});
