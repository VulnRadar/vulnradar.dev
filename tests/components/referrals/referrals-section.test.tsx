// @vitest-environment jsdom
/**
 * The Referrals section in account settings, one test per state: what it
 * says, what it sends, and what it refuses to send.
 */
import "../../_helpers/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";
import { ReferralsSection } from "@/components/referrals/referrals-section";
import type {
  ReferralData,
  ReferralStatus,
} from "@/components/referrals/referral-status";
import { API, ROUTES } from "@/lib/config/client-constants";

const stats = {
  linkOpens: 30,
  signUps: 4,
  paidConversions: 2,
  pendingCents: 500,
  earnedCents: 750,
  notQualified: 1,
};

function data(over: Partial<ReferralData> = {}): ReferralData {
  return {
    eligible: true,
    joined: false,
    termsVersion: "1.0",
    stats: {
      ...stats,
      linkOpens: 0,
      signUps: 0,
      paidConversions: 0,
      pendingCents: 0,
      earnedCents: 0,
      notQualified: 0,
    },
    program: { discountPercent: 50, rewardPercent: 50 },
    ...over,
  };
}

const joined = (over: Partial<ReferralData> = {}) =>
  data({
    joined: true,
    code: "ABCD2345",
    link: "https://vulnradar.dev/r/ABCD2345",
    stats,
    ...over,
  });

const fetchMock = vi.fn();

function ok(body: unknown = {}) {
  return new Response(JSON.stringify(body), { status: 200 });
}

function mount(
  status: ReferralStatus,
  extra: { reload?: () => void; onGoToGeneral?: () => void } = {},
) {
  const reload = extra.reload ?? vi.fn();
  render(
    <Intl>
      <ReferralsSection
        status={status}
        reload={reload}
        onGoToGeneral={extra.onGoToGeneral ?? vi.fn()}
      />
    </Intl>,
  );
  return reload;
}

const ready = (d: ReferralData): ReferralStatus => ({ kind: "ready", data: d });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("loading and failure", () => {
  it("announces the load and draws no controls", () => {
    mount({ kind: "loading" });
    expect(screen.getByRole("status").textContent).toContain(
      "Loading referrals",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says it could not load and retries on request", () => {
    const reload = mount({ kind: "error" });
    expect(screen.getByText("Could not load your referrals")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("not eligible", () => {
  it("tells an unverified member what to do and takes them to General", () => {
    const onGoToGeneral = vi.fn();
    mount(ready(data({ eligible: false, reason: "unverified" })), {
      onGoToGeneral,
    });
    expect(
      screen.getByText("Verify your email to join the referral program."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Go to General" }));
    expect(onGoToGeneral).toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Join the referral program" }),
    ).toBeNull();
  });

  it("gives a disabled account its reason and no way in", () => {
    mount(ready(data({ eligible: false, reason: "disabled" })));
    expect(screen.getByText(/This account is disabled/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("not joined", () => {
  it("explains the program with the amounts the route reported", () => {
    mount(ready(data()));
    expect(
      screen.getByText(/They get 50% off their first payment/),
    ).toBeTruthy();
    expect(
      screen.getByText(/worth 50% of their plan's monthly price/),
    ).toBeTruthy();
  });

  it("states no amount when the route reported none", () => {
    mount(ready(data({ program: undefined })));
    expect(screen.queryByText(/% off/)).toBeNull();
    expect(screen.getByText(/You get a link and a code to share/)).toBeTruthy();
  });

  it("holds Join until the terms are agreed, then sends the terms version", async () => {
    const reload = mount(ready(data({ termsVersion: "1.0" })));
    fetchMock.mockResolvedValue(ok({ joined: true }));
    fireEvent.click(
      screen.getByRole("button", { name: "Join the referral program" }),
    );
    const dialog = await screen.findByRole("dialog");
    const join = within(dialog).getByRole("button", {
      name: "Join",
    }) as HTMLButtonElement;
    expect(join.disabled).toBe(true);
    const terms = within(dialog).getByRole("link", {
      name: "Referral program terms",
    });
    expect(terms.getAttribute("href")).toBe(ROUTES.REFERRAL_TERMS);

    fireEvent.click(within(dialog).getByRole("checkbox"));
    expect(join.disabled).toBe(false);
    fireEvent.click(join);

    await waitFor(() => expect(reload).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API.REFERRALS);
    expect(JSON.parse(init.body)).toEqual({
      action: "join",
      termsVersion: "1.0",
    });
  });

  it("sends nothing when Join is pressed without the box ticked", async () => {
    mount(ready(data()));
    fireEvent.click(
      screen.getByRole("button", { name: "Join the referral program" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Join" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the dialog open with the server's message when joining is refused", async () => {
    const reload = mount(ready(data()));
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "The terms changed. Reload." }), {
        status: 409,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Join the referral program" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Join" }));
    expect(await within(dialog).findByText(/The terms changed/)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("joined", () => {
  it("shows the link and the code with copy buttons", () => {
    mount(ready(joined()));
    expect(screen.getByText("https://vulnradar.dev/r/ABCD2345")).toBeTruthy();
    expect(screen.getByText("ABCD2345")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
  });

  it("copies and announces it to a screen reader", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    mount(ready(joined()));
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("ABCD2345"));
    expect(await screen.findByText("Code copied")).toBeTruthy();
  });

  it("offers the system share only where the browser has it", () => {
    mount(ready(joined()));
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    vi.stubGlobal("navigator", {
      ...navigator,
      share: vi.fn(async () => undefined),
    });
    render(
      <Intl>
        <ReferralsSection
          status={ready(joined())}
          reload={vi.fn()}
          onGoToGeneral={vi.fn()}
        />
      </Intl>,
    );
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
  });

  it("prints the stats with formatted amounts and the not-qualified count", () => {
    mount(ready(joined()));
    expect(screen.getByText("Link opens")).toBeTruthy();
    expect(screen.getByText("Sign-ups")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("$7.50")).toBeTruthy();
    expect(screen.getByText("$5.00")).toBeTruthy();
    expect(screen.getByText("Did not qualify")).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "About referrals that did not qualify",
      }),
    ).toBeTruthy();
  });

  it("names the next expiry with its amount", () => {
    mount(
      ready(
        joined({
          nextExpiry: "2028-01-03T12:00:00.000Z",
          nextExpiryCents: 500,
        }),
      ),
    );
    expect(
      screen.getByText(
        "$5.00 of credit expires on Jan 3, 2028 if you do not subscribe before then.",
      ),
    ).toBeTruthy();
  });

  it("leaves nothing in the expiry line out when the route gives no amount", () => {
    mount(ready(joined({ nextExpiry: "2028-01-03T12:00:00.000Z" })));
    expect(
      screen.getByText(/Some of your credit expires on Jan 3, 2028/),
    ).toBeTruthy();
  });

  it("confirms before leaving, and calls the route only after the yes", async () => {
    const reload = mount(ready(joined()));
    fetchMock.mockResolvedValue(ok({ joined: false }));
    fireEvent.click(screen.getByRole("button", { name: "Leave the program" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText(/Credit already pending still pays out/),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Leave the program" }),
    );
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      action: "leave",
    });
  });

  it("calls nothing when the confirm is cancelled", async () => {
    mount(ready(joined()));
    fireEvent.click(screen.getByRole("button", { name: "Leave the program" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("left", () => {
  it("says when, keeps the numbers and offers a way back instead of a link", () => {
    mount(
      ready(data({ joined: false, leftAt: "2026-12-01T12:00:00.000Z", stats })),
    );
    expect(
      screen.getByText(/You left the referral program on Dec 1, 2026/),
    ).toBeTruthy();
    expect(screen.getByText("$7.50")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Join again" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("says why somebody who may not join cannot come back", () => {
    mount(
      ready(
        data({
          joined: false,
          eligible: false,
          reason: "staff",
          leftAt: "2026-12-01T12:00:00.000Z",
          stats,
        }),
      ),
    );
    expect(
      screen.getByText("Staff accounts cannot join the referral program."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Join again" })).toBeNull();
  });
});

describe("code disabled by staff", () => {
  it("says the link is off, keeps the numbers and offers no link to copy", () => {
    mount(
      ready(
        data({
          joined: true,
          codeDisabledAt: "2026-12-02T12:00:00.000Z",
          stats,
        }),
      ),
    );
    expect(
      screen.getByText(/Staff turned off your referral link on Dec 2, 2026/),
    ).toBeTruthy();
    expect(screen.getByText("$7.50")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
  });
});
