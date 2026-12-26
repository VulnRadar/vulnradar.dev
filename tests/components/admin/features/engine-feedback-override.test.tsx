// @vitest-environment jsdom
/**
 * The per-check override controls on the Engine Feedback panel.
 *
 * An override hides a check, or shows it as info, for every user of the
 * instance, so nothing may be sent before the admin has read what it does and
 * confirmed: the confirm opens first, and a cancelled one sends nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "../../../_helpers/dom";

const { CheckOverrideControls, CheckOverrideBadge } =
  await import("@/components/admin/features/check-override-controls");
const { describeOverride: describeWith } =
  await import("@/components/admin/features/engine-feedback-utils");
const { VERDICT_LABEL } =
  await import("@/components/admin/features/engine-feedback-manager");
const { CATALOG } = await import("@/lib/i18n/messages/catalog");
const { createTranslator } = await import("next-intl");
const { createFormatters } = await import("@/lib/i18n/format");

const feedback = createTranslator({
  locale: "en",
  messages: CATALOG.en,
  namespace: "adminContent.feedback",
});
const describeOverride = (override: Parameters<typeof describeWith>[0]) =>
  describeWith(override, feedback as never, createFormatters("en"));

const fetchMock = vi.fn();

const ACTIVE = {
  action: "suppress" as const,
  reason: "Fires on every CDN-fronted site.",
  expiresAt: "2027-01-07T12:00:00.000Z",
  setBy: "Ada",
};

function renderControls(
  override: Parameters<typeof CheckOverrideControls>[0]["override"] = null,
  canEdit = true,
) {
  const onChanged = vi.fn();
  render(
    <CheckOverrideControls
      checkId="cors-wildcard"
      title="CORS Wildcard"
      override={override}
      canEdit={canEdit}
      onChanged={onChanged}
    />,
  );
  return onChanged;
}

function dialog() {
  return within(screen.getByRole("alertdialog"));
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CheckOverrideControls", () => {
  it("opens a confirm before any request, and says who it affects", () => {
    renderControls();
    fireEvent.click(screen.getByRole("button", { name: "Hide check" }));

    expect(fetchMock).not.toHaveBeenCalled();
    const text = screen.getByRole("alertdialog").textContent ?? "";
    expect(text).toContain("every user of this instance");
    expect(text).toContain("until the date below");
  });

  it("warns, before hiding or clearing, how scan comparisons and alerts treat the change", () => {
    renderControls(ACTIVE);
    fireEvent.click(screen.getByRole("button", { name: "Replace with hide" }));
    expect(screen.getByRole("alertdialog").textContent).toContain(
      "nothing is emailed when the override starts or ends",
    );
    fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Clear override" }));
    expect(screen.getByRole("alertdialog").textContent).toContain(
      "no regression email or webhook is sent",
    );
  });

  it("sends nothing when the confirm is cancelled", () => {
    renderControls();
    fireEvent.click(screen.getByRole("button", { name: "Show as info" }));
    fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps the dialog open and sends nothing when no reason was given", async () => {
    renderControls();
    fireEvent.click(screen.getByRole("button", { name: "Hide check" }));
    fireEvent.click(dialog().getByRole("button", { name: "Hide check" }));

    await waitFor(() =>
      expect(screen.getByRole("alertdialog").textContent).toContain(
        "Give a reason",
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the PUT only after the confirm, with the reason and days typed", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    const onChanged = renderControls();
    fireEvent.click(screen.getByRole("button", { name: "Hide check" }));
    fireEvent.change(dialog().getByLabelText("Reason"), {
      target: { value: "Fires on every CDN-fronted site." },
    });
    fireEvent.change(dialog().getByLabelText(/^Days/), {
      target: { value: "14" },
    });
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(dialog().getByRole("button", { name: "Hide check" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/engine-feedback/checks");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({
      checkId: "cors-wildcard",
      action: "suppress",
      reason: "Fires on every CDN-fronted site.",
      expiresInDays: 14,
    });
  });

  it("refuses 91 days inside the dialog", async () => {
    renderControls();
    fireEvent.click(screen.getByRole("button", { name: "Show as info" }));
    fireEvent.change(dialog().getByLabelText("Reason"), {
      target: { value: "Too noisy." },
    });
    fireEvent.change(dialog().getByLabelText(/^Days/), {
      target: { value: "91" },
    });
    fireEvent.click(dialog().getByRole("button", { name: "Show as info" }));

    await waitFor(() =>
      expect(screen.getByRole("alertdialog").textContent).toContain(
        "whole number from 1 to 90",
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the server's refusal and stays open", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Admin access required." }), {
        status: 403,
      }),
    );
    const onChanged = renderControls();
    fireEvent.click(screen.getByRole("button", { name: "Hide check" }));
    fireEvent.change(dialog().getByLabelText("Reason"), {
      target: { value: "Noisy." },
    });
    fireEvent.click(dialog().getByRole("button", { name: "Hide check" }));

    await waitFor(() =>
      expect(screen.getByRole("alertdialog").textContent).toContain(
        "Admin access required.",
      ),
    );
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("describes the active override and clears it only after a confirm", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    const onChanged = renderControls(ACTIVE);
    expect(screen.getByText("Hidden until Jan 7, 2027")).toBeTruthy();
    expect(screen.getByText(ACTIVE.reason)).toBeTruthy();
    expect(screen.getByText("Set by Ada")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear override" }));
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(dialog().getByRole("button", { name: "Clear override" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(init.body)).toEqual({ checkId: "cors-wildcard" });
  });

  it("shows the override but offers no button to change it without the permission", () => {
    renderControls(ACTIVE, false);

    expect(screen.getByText("Fires on every CDN-fronted site.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers no clear button when there is no override", () => {
    renderControls();
    expect(screen.queryByRole("button", { name: "Clear override" })).toBeNull();
  });
});

describe("verdict words", () => {
  it("has an English message for every verdict, matching the CSV's", () => {
    for (const [id, label] of Object.entries(VERDICT_LABEL)) {
      expect(feedback(`verdict.${id}` as never)).toBe(label);
    }
  });
});

describe("CheckOverrideBadge and describeOverride", () => {
  it("renders nothing without an override", () => {
    const { container } = render(<CheckOverrideBadge override={null} />);
    expect(container.textContent).toBe("");
  });

  it("says what each action does to the findings", () => {
    expect(describeOverride(ACTIVE)).toBe("Hidden until Jan 7, 2027");
    expect(describeOverride({ ...ACTIVE, action: "info" })).toBe(
      "Shown as info until Jan 7, 2027",
    );
  });
});
