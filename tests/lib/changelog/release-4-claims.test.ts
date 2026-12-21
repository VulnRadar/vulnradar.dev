import { describe, it, expect } from "vitest";
import { CHANGELOG } from "@/lib/changelog/data";

/**
 * The 4.0.0 block is written from what each piece of the release reported, and
 * nothing checks that the sentences stay true of the whole release. These are
 * the ones that claimed more than the code does.
 *
 * The block was condensed from 1,320 running entries into grouped items, so a
 * claim is found by the sentence that carries it, not by the label it used to
 * sit under.
 */
const release = CHANGELOG.find((r) => r.version === "4.0.0");

/** The one item whose text contains `phrase`. */
function itemWith(phrase: string | RegExp) {
  const hits = (release?.changes ?? []).filter((c) =>
    typeof phrase === "string" ? c.desc.includes(phrase) : phrase.test(c.desc),
  );
  if (hits.length !== 1) {
    throw new Error(
      `expected one 4.0.0 item containing ${String(phrase)}, found ${hits.length}`,
    );
  }
  return hits[0];
}

function desc(phrase: string | RegExp): string {
  return itemWith(phrase).desc;
}

describe("4.0.0 error code claims", () => {
  // `code` is added by ApiResponse.* and ApiResponse.fail. POST /scan and the
  // verify, bulk, crawl, status and single-history routes build their errors
  // with NextResponse.json and send none, so a line about every API error
  // promises a field those endpoints do not have.
  it("scopes the code to the errors the shared helpers send", () => {
    expect(
      desc("Errors sent through the shared API helpers now carry"),
    ).toContain("v3 fields are unchanged");
  });

  it("no longer reads as universal", () => {
    for (const change of release?.changes ?? []) {
      expect(change.desc).not.toMatch(/(^|\. )API errors now/);
      expect(change.desc).not.toContain("v3 error bodies");
    }
  });
});

describe("4.0.0 sign-in destination", () => {
  // The client half and the server half of one feature were written as two
  // entries, and both told the reader the same three buttons keep the page.
  it("is one entry", () => {
    const about = (release?.changes ?? []).filter(
      (c) =>
        /destination|page you were heading to/i.test(c.desc) &&
        /GitHub (and|or) Discord/.test(c.desc),
    );
    expect(about.map((c) => c.label)).toEqual([
      "Safer GitHub and Discord Sign-In and Redirects",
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
    expect(desc("member_count")).toContain(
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
    ).toEqual(["Contact Form, Request Bodies and Outside Calls Bounded"]);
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
    ).toEqual(["Email Changes and Verification Links Tightened"]);
  });

  it("tells the past gift expiry refusal once", () => {
    expect(
      labelsWhere((d) => /gift/i.test(d) && /in the past/i.test(d)),
    ).toEqual(["Checkout, Refunds and Subscription Handling"]);
  });

  it("tells Force Logout's API key message once", () => {
    expect(
      labelsWhere((d) => /Force Logout/.test(d) && /API keys/.test(d)),
    ).toEqual(["Admin User, Staff and Security Controls"]);
  });

  // Crawls adopt the owner's verdicts in their own wave; until then the
  // entry must not promise every later scan.
  it("scopes dismissed false positives to the scans that honour them", () => {
    expect(desc("False-positive marks no longer expire")).toContain(
      "every later single-page or signed-in scan of the same site",
    );
  });
});

describe("4.0.0 exact-version CVE lookup", () => {
  it("is stated by one entry, not two", () => {
    const entries = (release?.changes ?? []).filter((c) =>
      /matched against CVEs/.test(c.desc),
    );
    expect(entries.map((c) => c.label)).toEqual([
      "Library and Software Version Detection Fixes",
    ]);
  });
});

describe("4.0.0 super admin bootstrap row", () => {
  // The row is a system event, so owner decision D4 keeps it for the critical
  // window and never archives it. The old row was a staff action and was.
  it("says it is kept for the critical window and not archived", () => {
    const text = desc("super admin bootstrap");
    expect(text).toContain("365 days");
    expect(text).toContain("not archived");
  });
});

describe("4.0.0 boot audit rows", () => {
  // recordBoot reads the previous version from the newest boot.started row, so
  // an upgrade from a database that has none writes no version change.
  it("scopes the version change to the previous recorded start", () => {
    const text = desc("since the previous recorded start");
    expect(text).toContain("since the previous recorded start");
    expect(text).not.toContain("and any version change");
  });
});

describe("4.0.0 API playground entries", () => {
  // The playground defaults to the v4 document, which has no session-only
  // operations, so the earlier entry cannot promise them.
  it("does not promise session operations the v4 document does not have", () => {
    const text = desc("The playground defaults to v4");
    expect(text).not.toMatch(/playground[^.]*session/i);
    expect(text).toContain("sends public operations without a key");
  });
});

describe("4.0.0 certificate end date", () => {
  it("lists the v3 shape change as an api change, not inside the product bullet", () => {
    const entry = release?.changes.find((c) => c.desc.includes("tlsNotAfter"));
    expect(entry?.category).toBe("api");
    expect(desc("before their TLS certificate expires")).not.toContain(
      "tlsNotAfter",
    );
  });
});
