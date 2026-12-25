// @vitest-environment jsdom
/**
 * Admin > Referrals, rendered: the totals with a hint on each, the list and
 * its URL filters, the drawer's history, and actions that ask first and are
 * off without GRANT_CREDITS.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../../shared/_intl")).englishIntl(await importOriginal()),
);

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type {
  ReferralRow,
  ReferralsResponse,
  ReferralTotalsWindow,
  ReferralMember,
} from "@/lib/admin/referrals-shared";

const { ReferralsManager, referralsQuery } =
  await import("@/components/admin/features/referrals/referrals-manager");

const totalsWindow = (over: Partial<ReferralTotalsWindow> = {}) => ({
  signups: 12,
  notQualified: [{ reason: "same_card", count: 2 }],
  conversions: 5,
  onHold: 1,
  discountCents: 2500,
  pendingCents: 1000,
  paidCents: 1500,
  clawedBackCents: 250,
  expiredCents: 0,
  ...over,
});

const paidRow: ReferralRow = {
  id: 9,
  code: "ABCD2345",
  state: "paid",
  onHold: false,
  holdReason: null,
  rejectReason: null,
  source: "link",
  referrer: { id: 3, email: "referrer@example.test" },
  referee: { id: 4, email: "referee@example.test" },
  codeDisabled: false,
  plan: "pro",
  billingInterval: "month",
  discountCents: 500,
  firstPaidCents: 500,
  rewardCents: 500,
  clawbackCents: 0,
  expiredCents: 0,
  createdAt: "2026-11-01T00:00:00.000Z",
  convertedAt: "2026-11-02T00:00:00.000Z",
  payoutDueAt: null,
  paidAt: "2026-12-02T00:00:00.000Z",
  creditExpiresAt: "2027-12-02T00:00:00.000Z",
  reversedAt: null,
  events: [
    {
      id: 1,
      fromState: "pending_payout",
      toState: "paid",
      actorKind: "system",
      actor: null,
      reason: null,
      amountCents: 500,
      at: "2026-12-02T00:00:00.000Z",
    },
  ],
};

const response = (
  over: Partial<ReferralsResponse> = {},
): ReferralsResponse => ({
  totals: { allTime: totalsWindow(), last30Days: totalsWindow({ signups: 4 }) },
  rows: [paidRow],
  page: 1,
  limit: 25,
  total: 1,
  canAct: true,
  programOn: true,
  ...over,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Joined, and nobody has signed up with the code yet. */
const member: ReferralMember = {
  userId: 21,
  email: "partner@example.com",
  name: null,
  code: "MEMB2345",
  status: "active",
  joinedAt: "2026-12-01T00:00:00.000Z",
  signups: 0,
  conversions: 0,
  earnedCents: 0,
};
let memberSave: () => Response;

let fetchMock: ReturnType<typeof vi.fn>;
function stubFetch(body: ReferralsResponse) {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("/members")) {
      return init?.method === "POST"
        ? memberSave()
        : json({
            rows: [member],
            page: 1,
            limit: 10,
            total: 1,
            canAct: body.canAct,
          });
    }
    return init?.method === "POST"
      ? json({ success: true, message: "Referral #9 is reversed." })
      : json(body);
  });
  vi.stubGlobal("fetch", fetchMock);
}

beforeEach(() => {
  window.history.replaceState(null, "", "/admin?tab=referrals");
  memberSave = () =>
    json({ success: true, message: "The code is now VIP2026." });
  stubFetch(response());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openRow() {
  render(<ReferralsManager />);
  fireEvent.click(await screen.findByRole("button", { name: /ABCD2345/ }));
  return screen.findByRole("dialog");
}

describe("the totals", () => {
  it("shows both windows with a hint on every line", async () => {
    render(<ReferralsManager />);
    const table = await screen.findByRole("table", {
      name: "Referral program totals",
    });
    const signups = within(table).getByText("Sign-ups").closest("tr")!;
    expect(within(signups).getByText("12")).toBeTruthy();
    expect(within(signups).getByText("4")).toBeTruthy();
    for (const label of [
      "Sign-ups",
      "Did not qualify",
      "Paid conversions",
      "On hold",
      "Discount given",
      "Credit pending",
      "Credit paid",
      "Clawed back",
      "Expired",
    ]) {
      expect(
        within(table).getByRole("button", {
          name: `About ${label.toLowerCase()}`,
        }),
      ).toBeTruthy();
    }
    expect(
      within(table).getByText(
        "The first payment used a card the referrer has also used.",
      ),
    ).toBeTruthy();
  });
});

describe("the members", () => {
  const openDialog = async () => {
    render(<ReferralsManager />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Change the code of partner@example.com",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    return { dialog, input: within(dialog).getByLabelText("New code") };
  };

  it("lists who joined and saves a code staff chose", async () => {
    const { dialog, input } = await openDialog();
    const save = within(dialog).getByRole("button", { name: "Change code" });
    fireEvent.change(input, { target: { value: "vip" } });
    expect(save).toHaveProperty("disabled", true);
    fireEvent.change(input, { target: { value: "vip2026" } });
    fireEvent.click(save);
    expect(await screen.findByText("The code is now VIP2026.")).toBeTruthy();
    const sent = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith("/members") && init?.method === "POST",
    )!;
    expect(JSON.parse(sent[1].body)).toEqual({ userId: 21, code: "VIP2026" });
  });

  it("stays open with the reason when the code is taken", async () => {
    memberSave = () => json({ error: "That code is taken." }, 409);
    const { dialog, input } = await openDialog();
    fireEvent.change(input, { target: { value: "VIP2026" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Change code" }),
    );
    expect(await within(dialog).findByText(/That code is taken/)).toBeTruthy();
    expect(input).toHaveProperty("value", "VIP2026");
  });
});

describe("the list", () => {
  it("puts the filters in the URL and asks for the filtered list", async () => {
    render(<ReferralsManager />);
    await screen.findByRole("button", { name: /ABCD2345/ });
    fireEvent.click(screen.getByRole("button", { name: "Pending payout" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith("?state=pending_payout"),
        ),
      ).toBe(true),
    );
    expect(window.location.search).toContain("rstate=pending_payout");
  });

  it("builds the query from the filters only", () => {
    expect(
      referralsQuery({ state: "all", hold: "any", code: "", page: 1 }),
    ).toBe("");
    expect(
      referralsQuery({
        state: "paid",
        hold: "held",
        code: "ABCD2345",
        page: 3,
      }),
    ).toBe("?state=paid&hold=1&code=ABCD2345&page=3");
  });

  it("says when nothing has been referred yet", async () => {
    stubFetch(response({ rows: [], total: 0 }));
    render(<ReferralsManager />);
    expect(await screen.findByText("No referrals yet")).toBeTruthy();
  });

  it("says when the list could not load, instead of showing zeros", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "nope" }, 500)),
    );
    render(<ReferralsManager />);
    expect(await screen.findByText("Couldn't load referrals")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("the drawer", () => {
  it("shows both people and the history in words", async () => {
    const dialog = await openRow();
    expect(within(dialog).getByText("referrer@example.test")).toBeTruthy();
    expect(within(dialog).getByText("referee@example.test")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "$5.00 of credit paid to the referrer. By VulnRadar.",
      ),
    ).toBeTruthy();
  });

  it("reverses only after the confirm, which says whose money moves", async () => {
    const dialog = await openRow();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reverse" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(
      within(confirm).getByText(
        /\$5\.00 of credit comes off the referrer's balance/,
      ),
    ).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === "POST"),
    ).toBe(false);
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Reverse referral" }),
    );
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([, init]) => init?.method === "POST",
      );
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        action: "reverse",
        referralId: 9,
      });
    });
    expect(await screen.findByText("Referral #9 is reversed.")).toBeTruthy();
  });

  it("keeps the confirm open with the server's reason when it refuses", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json({ error: "This referral changed since the page loaded." }, 409)
        : json(response()),
    );
    const dialog = await openRow();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reverse" }));
    const confirm = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Reverse referral" }),
    );
    expect(
      await within(confirm).findByText(/changed since the page loaded/),
    ).toBeTruthy();
  });

  it("offers only the actions the row's state allows", async () => {
    const dialog = await openRow();
    const names = within(dialog)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names).toContain("Reverse");
    expect(names).toContain("Disable code");
    expect(names).not.toContain("Hold");
    expect(names).not.toContain("Reject");
  });

  it("disables every action without GRANT_CREDITS", async () => {
    stubFetch(response({ canAct: false }));
    const dialog = await openRow();
    for (const name of ["Reverse", "Disable code"]) {
      expect(
        (within(dialog).getByRole("button", { name }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
    }
  });
});
