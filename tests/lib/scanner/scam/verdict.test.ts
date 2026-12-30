import { describe, expect, it, vi } from "vitest";
import { HONEST_PAGES, SUSPECT_PAGES } from "@/tests/fixtures/scam/pages";
import type { ScamPage } from "@/tests/fixtures/scam/pages";
import { claimedBrand, lookalikeOf } from "@/lib/scanner/scam/brands";
import { readPage } from "@/lib/scanner/scam/check";
import { readPageSigns, type PageSigns } from "@/lib/scanner/scam/page-signs";
import { isSharedHost } from "@/lib/scanner/scam/shared-hosts";
import {
  CLEARED_DAYS,
  judge,
  type ScamFacts,
} from "@/lib/scanner/scam/verdict";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const NOW = Date.UTC(2026, 11, 29);
const HTML = new Headers({ "content-type": "text/html" });

const ago = (days: number) => ({
  registeredAt: new Date(NOW - days * 86_400_000).toISOString(),
});

function check(p: ScamPage) {
  return judge(
    {
      listings: [],
      listsReached: true,
      age: p.days === null ? { notChecked: "ageFailed" } : ago(p.days),
      lookalike: lookalikeOf(new URL(p.url).hostname),
      sites: 1,
      ...readPage(p.url, 200, HTML, p.html),
    },
    NOW,
  );
}

const QUIET: PageSigns = {
  asksSeedPhrase: false,
  giftCardPayment: false,
  cardFields: false,
  knownProcessor: false,
  personalPayment: null,
  passwordField: false,
  claimsBrand: null,
  hasIdentity: true,
  genericPayment: null,
  cut: false,
};

/** An old, readable, quiet site with one thing changed. */
const verdict = (over: Partial<ScamFacts>, page: Partial<PageSigns> = {}) =>
  judge(
    {
      listings: [],
      listsReached: true,
      age: ago(3000),
      lookalike: null,
      sites: 1,
      page: { ...QUIET, ...page },
      unread: null,
      ...over,
    },
    NOW,
  ).verdict;

describe("honest pages", () => {
  it.each(HONEST_PAGES)("$name: $verdict", (p) => {
    const got = check(p);
    expect(got).toMatchObject({ verdict: p.verdict });
    expect(got.verdict).not.toBe("high-risk");
    expect(got.reasons.map((r) => r.id)).toEqual(
      expect.arrayContaining(p.reasons ?? []),
    );
  });
});

describe("pages that ask for something harmful", () => {
  it.each(SUSPECT_PAGES)("$name: $verdict", (p) => {
    const got = check(p);
    expect(got).toMatchObject({ verdict: p.verdict });
    expect(got.reasons.map((r) => r.id)).toEqual(
      expect.arrayContaining(p.reasons ?? []),
    );
  });
});

describe("where the verdicts change", () => {
  it("says known only for the exact link, or a host that is one site", () => {
    const listed = (names: "link" | "host" | "files", shared: boolean) =>
      verdict({ listings: [{ source: "A list", names, shared }] });
    expect(listed("link", false)).toBe("known-scam");
    expect(listed("link", true)).toBe("known-scam");
    expect(listed("host", false)).toBe("known-scam");
    expect(listed("host", true)).toBe("no-signs");
    expect(listed("files", false)).toBe("be-careful");
    expect(listed("files", true)).toBe("no-signs");
  });

  it("keeps a listing when the page cannot be read", () => {
    expect(
      verdict({
        listings: [{ source: "A list", names: "host", shared: false }],
        page: null,
        unread: "pageUnreachable",
      }),
    ).toBe("known-scam");
  });

  it("counts a domain as young for 30 days and not on the 30th", () => {
    const at = (days: number) =>
      verdict({ age: ago(days) }, { giftCardPayment: true });
    expect(at(29)).toBe("high-risk");
    expect(at(30)).toBe("be-careful");
  });

  it("never passes be-careful on age, address and route alone", () => {
    const everything = verdict({
      age: ago(0),
      lookalike: "PayPal",
      sites: 9,
      page: { ...QUIET, genericPayment: "Payment", hasIdentity: false },
    });
    expect(everything).toBe("be-careful");
  });

  it("does not call one weak sign, or two about one thing, a warning", () => {
    expect(verdict({ age: ago(1) })).toBe("no-signs");
    expect(verdict({ sites: 4 })).toBe("no-signs");
    expect(verdict({}, { hasIdentity: false, genericPayment: "Pay" })).toBe(
      "no-signs",
    );
    expect(verdict({ age: ago(1) }, { genericPayment: "Checkout" })).toBe(
      "no-signs",
    );
    expect(verdict({ age: ago(1), sites: 3 })).toBe("no-signs");
    expect(verdict({ age: ago(1), sites: 4 })).toBe("be-careful");
  });

  it("does not count an unnamed owner as the request and the proof", () => {
    const card = { cardFields: true, hasIdentity: false };
    const cash = { personalPayment: "Zelle", hasIdentity: false };
    expect(verdict({}, card)).toBe("be-careful");
    expect(verdict({}, cash)).toBe("be-careful");
    expect(verdict({ age: ago(5) }, card)).toBe("high-risk");
    expect(verdict({ age: ago(5) }, cash)).toBe("high-risk");
    expect(verdict({ age: ago(5) }, { ...card, knownProcessor: true })).toBe(
      "be-careful",
    );
    expect(verdict({ age: ago(5) }, { ...card, hasIdentity: true })).toBe(
      "no-signs",
    );
  });

  it("does not count a look-alike address twice on a password form", () => {
    const form = { passwordField: true };
    expect(verdict({ lookalike: "PayPal" }, form)).toBe("be-careful");
    expect(verdict({ lookalike: "PayPal", age: ago(5) }, form)).toBe(
      "high-risk",
    );
    expect(verdict({}, { ...form, claimsBrand: "PayPal" })).toBe("be-careful");
    expect(
      verdict({ lookalike: "PayPal" }, { ...form, claimsBrand: "PayPal" }),
    ).toBe("high-risk");
  });

  it("never clears a page it could not read", () => {
    const got = judge(
      {
        listings: [],
        listsReached: false,
        age: { notChecked: "ageNoRegistry" },
        lookalike: null,
        sites: 1,
        page: null,
        unread: "pageBlocked",
      },
      NOW,
    );
    expect(got).toEqual({
      verdict: "could-not-check",
      reasons: [],
      notChecked: ["ageNoRegistry", "pageBlocked", "lists"],
    });
    expect(verdict({ unread: "pageNeedsScript" })).toBe("could-not-check");
  });

  it("does not hold a missing contact link against a page it cut short", () => {
    const half = { cut: true, hasIdentity: false, cardFields: true };
    expect(verdict({ age: ago(5) }, half)).toBe("no-signs");
  });
});

describe("what staff decided", () => {
  const at = (days: number) => ago(days).registeredAt;
  /** Everything our own rules can hold against a site. */
  const ugly = (over: Partial<ScamFacts> = {}) =>
    judge(
      {
        listings: [],
        listsReached: true,
        age: ago(2),
        lookalike: "PayPal",
        sites: 5,
        page: { ...QUIET, asksSeedPhrase: true, hasIdentity: false },
        unread: null,
        ...over,
      },
      NOW,
    );
  const clear = (days: number) => ({
    staff: { verdict: "clear" as const, at: at(days) },
  });

  it("is a known scam once confirmed, whatever the page shows", () => {
    const got = judge(
      {
        staff: { verdict: "scam", at: at(400) },
        listings: [],
        listsReached: true,
        age: ago(3000),
        lookalike: null,
        sites: 1,
        page: QUIET,
        unread: null,
      },
      NOW,
    );
    expect(got.verdict).toBe("known-scam");
    expect(got.reasons[0]).toEqual({
      id: "staffConfirmed",
      values: { at: at(400) },
    });
  });

  it("leaves our own rules out once cleared, and never calls it safe", () => {
    expect(ugly().verdict).toBe("high-risk");
    const got = ugly(clear(3));
    expect(got.verdict).toBe("no-signs");
    expect(got.reasons.map((r) => r.id)).toEqual([
      "staffCleared",
      "manyRedirects",
    ]);
  });

  it("never beats a warning list", () => {
    const listed = (names: "host" | "files") =>
      ugly({
        ...clear(3),
        listings: [{ source: "A list", names, shared: false }],
      }).verdict;
    expect(listed("host")).toBe("known-scam");
    expect(listed("files")).toBe("be-careful");
  });

  it("runs out after 180 days", () => {
    expect(CLEARED_DAYS).toBe(180);
    expect(ugly(clear(179)).verdict).toBe("no-signs");
    const over = ugly(clear(180));
    expect(over).toEqual(ugly());
    expect(over.verdict).toBe("high-risk");
  });

  it("still says when the page could not be read", () => {
    const got = ugly({ ...clear(3), page: null, unread: "pageBlocked" });
    expect(got.verdict).toBe("could-not-check");
    expect(got.notChecked).toEqual(["pageBlocked"]);
  });
});

describe("reading a page", () => {
  const read = (body: string, type = "text/html", status = 200) =>
    readPage(
      "https://site.example/",
      status,
      new Headers({ "content-type": type }),
      body,
    );

  it("says when there was no page to read", () => {
    expect(read("%PDF", "application/pdf").unread).toBe("pageNotHtml");
    expect(read("<p>Not found</p>", "text/html", 404).unread).toBe(
      "pageBlocked",
    );
    expect(
      read('<div id="root"></div><script src="/app.js"></script>').unread,
    ).toBe("pageNeedsScript");
    expect(
      read(
        '<meta http-equiv="refresh" content="0; url=https://elsewhere.example/">',
      ).unread,
    ).toBe("pageForwards");
  });

  it("shows a payment title only when nothing else is written in it", () => {
    const shown = (title: string) =>
      readPageSigns(
        "https://a.example/pay/sam",
        new Headers({ "content-type": "text/html" }),
        `<title>${title}</title><p>Hello</p>`,
      ).page?.genericPayment;
    expect(shown("Secure Payment")).toBe("Secure Payment");
    expect(shown("Pay now 1-800-555-0100")).toBeNull();
    expect(shown("Pay now \u202e")).toBeNull();
    expect(shown("Pay now 今すぐ電話")).toBeNull();
    expect(shown(`Pay now${" pay".repeat(30)} call me`)).toBeNull();
  });

  it.each(["#", "javascript:void(0)", "data:text/html,contact", "vbscript:x"])(
    "does not take a link to %s for a contact page",
    (href) => {
      const { page } = read(
        `<a href="${href}">Contact</a><a href="/x">More</a>`,
      );
      expect(page?.hasIdentity).toBe(false);
    },
  );

  it("stays quick on a page built to be slow", () => {
    const started = performance.now();
    for (const piece of [
      "<a href=x>",
      "<label>x",
      "gift card pay with ",
      "zelle send money ",
      "$a cash app ",
      `0x${"a".repeat(40)} `,
      "<input name=",
      "((((((",
    ]) {
      read(piece.repeat(Math.ceil(600_000 / piece.length)));
    }
    // Generous: a quadratic pass over half a megabyte takes minutes.
    expect(performance.now() - started).toBeLessThan(30_000);
  }, 60_000);
});

describe("brand addresses", () => {
  it.each([
    ["paypa1.example", "PayPal"],
    ["xn--pypal-4ve.example", "PayPal"],
    ["paypal-login.example", "PayPal"],
    ["paypal.com.secure.example", "PayPal"],
    ["paypal-verify.vercel.app", "PayPal"],
    ["www.paypal.com", null],
    ["paypal.me", null],
    ["www.amazon.co.uk", null],
    ["paypal-tips.example", null],
    ["paypalfans.example", null],
    ["login.example", null],
  ])("%s: %s", (host, brand) => {
    expect(lookalikeOf(host)).toBe(brand);
  });

  it.each([
    ["Bank of America | Online Banking | Log In", "Bank of America"],
    ["Sign in to your Microsoft account", "Microsoft"],
    ["PayPal Tips: Log in", null],
    ["Sign in", null],
  ])("%s claims %s", (heading, brand) => {
    expect(claimedBrand(heading, "site.example")).toBe(brand);
  });

  it("knows a shared host from one tenant's own site", () => {
    expect(isSharedHost("bit.ly")).toBe(true);
    expect(isSharedHost("sites.google.com")).toBe(true);
    expect(isSharedHost("vercel.app")).toBe(true);
    expect(isSharedHost("one-shop.vercel.app")).toBe(false);
    expect(isSharedHost("shop.example")).toBe(false);
  });
});
