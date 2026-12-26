// @vitest-environment jsdom
/**
 * The plan buttons in the first HTML of /pricing, rendered through the real
 * layout and page. A signed-in member used to get a signed-out visitor's
 * buttons until /auth/me answered, so a Pro member read "Start 7-day trial" on
 * the plan they were already paying for.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Intl } from "../../_helpers/intl";

const getSession = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => vi.fn());
const getTrialOffer = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ getSession }));
vi.mock("@/lib/database/db", () => ({ default: { query } }));
// An async component, which renderToStaticMarkup cannot wait for.
vi.mock("@/components/providers/section-words", () => ({
  SectionWords: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/app/actions/trial", () => ({ getTrialOffer }));
vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: React.ReactNode }) => children,
}));

import Layout from "@/app/pricing/layout";
import Loading from "@/app/pricing/loading";
import PricingPage from "@/app/pricing/page";
import { AuthProvider } from "@/components/providers/auth-provider";

type Row = Partial<{
  plan: string;
  role: string;
  gifted_plan: string;
  gift_expires_at: Date;
  billing_interval: string;
}>;

function signIn(row: Row | null) {
  getSession.mockResolvedValue(row && { userId: 7, role: row.role ?? "user" });
  query.mockResolvedValue({ rows: row ? [row] : [] });
}
const trials = (offer: { days: number; eligible: boolean } | null) =>
  getTrialOffer.mockResolvedValue(offer);
const ON = { days: 7, eligible: true };
const USED = { days: 7, eligible: false };

async function firstHtml(page = <PricingPage />) {
  return renderToStaticMarkup(
    <Intl>
      <AuthProvider>{await Layout({ children: page })}</AuthProvider>
    </Intl>,
  );
}

const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");

/** What each plan's card offers: the label of its one button or link. */
function buttons(html: string): Record<string, string> {
  return Object.fromEntries(
    [...parse(html).querySelectorAll('h3[id^="plan-"]')].map((name) => {
      const card = name.parentElement!.parentElement!;
      const button = [...card.querySelectorAll("a, button")].find(
        (el) => !el.closest("dl"),
      );
      return [name.id.slice("plan-".length), button?.textContent ?? ""];
    }),
  );
}

const TRIAL = "Start 7-day trial";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  getSession.mockReset();
  query.mockReset();
  signIn(null);
  trials(ON);
});

describe("the plan buttons in the first HTML", () => {
  it("a Pro member's own plan says Current Plan, never the trial", async () => {
    signIn({ plan: "pro" });
    expect(buttons(await firstHtml())).toEqual({
      free: "Go to Scanner",
      pro: "Current Plan",
      team: TRIAL,
      business: TRIAL,
    });
  });

  it.each([
    ["free", ["Current Plan", TRIAL, TRIAL, TRIAL]],
    ["team", ["Go to Scanner", TRIAL, "Current Plan", TRIAL]],
    ["business", ["Go to Scanner", TRIAL, TRIAL, "Current Plan"]],
  ])("a %s member, trials on", async (plan, labels) => {
    signIn({ plan });
    expect(Object.values(buttons(await firstHtml()))).toEqual(labels);
  });

  it("a member whose trial is used gets the ordinary buttons", async () => {
    signIn({ plan: "free" });
    trials(USED);
    expect(Object.values(buttons(await firstHtml()))).toEqual([
      "Current Plan",
      "Upgrade to Pro",
      "Upgrade to Team",
      "Upgrade to Business",
    ]);
  });

  it("a signed-out visitor, trials on and off", async () => {
    expect(Object.values(buttons(await firstHtml()))).toEqual([
      "Start Free",
      TRIAL,
      TRIAL,
      TRIAL,
    ]);
    trials(null);
    expect(Object.values(buttons(await firstHtml()))).toEqual([
      "Start Free",
      "Start free, upgrade later",
      "Start free, upgrade later",
      "Start free, upgrade later",
    ]);
  });

  it.each([
    ["free", ["Current Plan", "Upgrade to Pro", "Upgrade to Team"]],
    ["pro", ["Go to Scanner", "Current Plan", "Upgrade to Team"]],
    ["team", ["Go to Scanner", "Downgrade to Pro", "Current Plan"]],
    ["business", ["Go to Scanner", "Downgrade to Pro", "Downgrade to Team"]],
  ])("a %s member with trials off, as 4.0 ships", async (plan, labels) => {
    signIn({ plan });
    trials(null);
    const html = await firstHtml();
    expect(Object.values(buttons(html)).slice(0, 3)).toEqual(labels);
    expect(html).not.toContain("trial, card required");
  });

  it("staff and a gifted plan read as they do once /auth/me answers", async () => {
    signIn({ plan: "team", role: "admin" });
    expect(buttons(await firstHtml()).pro).toBe("Included in staff access");
    signIn({
      plan: "free",
      gifted_plan: "pro",
      gift_expires_at: new Date("2030-01-01"),
    });
    expect(buttons(await firstHtml()).pro).toBe("Gifted Plan");
  });

  it("a yearly subscriber is offered the switch, not told monthly is theirs", async () => {
    signIn({ plan: "pro", billing_interval: "year" });
    trials(USED);
    expect(buttons(await firstHtml()).pro).toBe("Switch to monthly billing");
  });

  it("the route's loading picture carries the same buttons", async () => {
    signIn({ plan: "pro" });
    expect(buttons(await firstHtml(<Loading />)).pro).toBe("Current Plan");
  });
});

// The loading picture and the page are both in the HTML a crawler gets, so the
// title is a heading in one of them only.
it("the page has one h1 and its loading picture none", async () => {
  const titles = async (page?: React.ReactElement) =>
    parse(await firstHtml(page)).querySelectorAll("h1").length;
  expect(await titles()).toBe(1);
  expect(await titles(<Loading />)).toBe(0);
});

describe("when the server cannot tell who is looking", () => {
  const SIGNED_OUT = /Start Free|Start \d+-day trial|upgrade later|\/signup/;

  it("a failed read leaves every button waiting", async () => {
    getSession.mockRejectedValue(new Error("connection refused"));
    const html = await firstHtml();
    expect(html).not.toMatch(SIGNED_OUT);
    expect(html).toContain('aria-busy="true"');
  });

  it("so does a read that takes too long", async () => {
    signIn({ plan: "pro" });
    query.mockReturnValue(new Promise(() => {}));
    expect(await firstHtml()).not.toMatch(SIGNED_OUT);
  });
});
