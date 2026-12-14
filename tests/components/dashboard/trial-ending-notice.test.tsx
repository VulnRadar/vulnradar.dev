// @vitest-environment jsdom
/**
 * The dashboard's trial-ending notice. Whether to show it is the server's call
 * (inside TRIAL_REMINDER_HOURS of the end, still going to charge), so the
 * component renders what it is given and says nothing when it gets null.
 */
import "../../_helpers/dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const getTrialNotice = vi.fn();
vi.mock("@/app/actions/trial", () => ({
  getTrialNotice: () => getTrialNotice(),
  getTrialOffer: vi.fn(),
}));
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";

const { TrialEndingNotice, TRIAL_CANCEL_HREF } =
  await import("@/components/dashboard/trial-ending-notice");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const HOUR = 3_600_000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

function show() {
  return render(
    <Intl>
      <TrialEndingNotice />
    </Intl>,
  );
}

describe("the trial-ending notice", () => {
  it("says the trial ends in days, with the charge date and amount", async () => {
    getTrialNotice.mockResolvedValue({
      planName: "Pro",
      endsAt: inHours(47),
      amountCents: 1000,
      interval: "month",
    });
    show();
    expect(
      await screen.findByText("Your Pro trial ends in 2 days."),
    ).toBeTruthy();
    const body = screen.getByText(
      /your card is charged \$10\.00 for Pro, monthly/,
    );
    expect(body.textContent).toContain(
      "Cancel before then and you are not charged.",
    );
  });

  it("counts hours inside the last day", async () => {
    getTrialNotice.mockResolvedValue({
      planName: "Pro",
      endsAt: inHours(5),
      amountCents: 1000,
      interval: "month",
    });
    show();
    expect(
      await screen.findByText("Your Pro trial ends in 5 hours."),
    ).toBeTruthy();
  });

  it("says yearly for a yearly trial", async () => {
    getTrialNotice.mockResolvedValue({
      planName: "Core",
      endsAt: inHours(30),
      amountCents: 4800,
      interval: "year",
    });
    show();
    expect(await screen.findByText(/\$48\.00 for Core, yearly/)).toBeTruthy();
  });

  it("sends 'Review or cancel' to the signed-in billing section with the confirm open", async () => {
    getTrialNotice.mockResolvedValue({
      planName: "Pro",
      endsAt: inHours(47),
      amountCents: 1000,
      interval: "month",
    });
    show();
    const link = await screen.findByRole("link", { name: "Review or cancel" });
    expect(link.getAttribute("href")).toBe("/profile?tab=billing&cancel=1");
    expect(TRIAL_CANCEL_HREF).toBe("/profile?tab=billing&cancel=1");
  });

  it("renders nothing when the server has no notice", async () => {
    getTrialNotice.mockResolvedValue(null);
    const { container } = show();
    await waitFor(() => expect(getTrialNotice).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("renders nothing when the lookup fails", async () => {
    getTrialNotice.mockRejectedValue(new Error("nope"));
    const { container } = show();
    await waitFor(() => expect(getTrialNotice).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("renders nothing for a trial whose end has already passed", async () => {
    getTrialNotice.mockResolvedValue({
      planName: "Pro",
      endsAt: inHours(-1),
      amountCents: 1000,
      interval: "month",
    });
    const { container } = show();
    await waitFor(() => expect(getTrialNotice).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
