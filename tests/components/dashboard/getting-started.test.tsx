// @vitest-environment jsdom
/**
 * The getting-started checklist (components/dashboard/getting-started.tsx):
 * which steps it lists and in what order, the progress text, and that
 * dismissing it is one PATCH of the account's ui_state with no confirmation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { type ComponentProps } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";
import { getMessages } from "@/lib/i18n/messages";
import {
  CHECKLIST_ORDER,
  GettingStarted,
  GettingStartedSwitch,
  orderChecklist,
} from "@/components/dashboard/getting-started";

const env = vi.hoisted(() => ({
  me: null as {
    userId: number;
    uiState: { checklistDismissed: boolean };
  } | null,
  refresh: vi.fn(),
}));

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: env.me, isLoading: false }),
  refreshAuthCache: env.refresh,
}));

const SERVER_ORDER = [
  "firstScan",
  "verifiedDomain",
  "watching",
  "alertChannel",
  "twoFactor",
  "apiOrCi",
] as const;

let doneIds: string[] = [];
let leftOut: string[] = [];
let patchOk = true;
let fetchMock: ReturnType<typeof vi.fn>;

async function view(ui: React.ReactElement = <GettingStarted />) {
  const props = {
    locale: "en",
    messages: await getMessages("en"),
    timeZone: "UTC",
  } as unknown as ComponentProps<typeof NextIntlClientProvider>;
  return render(
    <NextIntlClientProvider {...props}>{ui}</NextIntlClientProvider>,
  );
}

function patches() {
  return fetchMock.mock.calls.filter(
    ([, init]) => (init as RequestInit | undefined)?.method === "PATCH",
  );
}

beforeEach(() => {
  env.me = { userId: 7, uiState: { checklistDismissed: false } };
  env.refresh.mockClear();
  doneIds = ["firstScan", "watching", "alertChannel"];
  leftOut = [];
  patchOk = true;
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH")
      return { ok: patchOk, json: async () => ({}) };
    return {
      ok: true,
      json: async () => ({
        items: SERVER_ORDER.filter((id) => !leftOut.includes(id)).map((id) => ({
          id,
          done: doneIds.includes(id),
        })),
      }),
    };
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("orderChecklist", () => {
  it("puts the server's items in the walk-through order and drops unknown ones", () => {
    const ordered = orderChecklist([
      { id: "apiOrCi", done: false },
      { id: "somethingNew", done: true },
      { id: "firstScan", done: true },
      { id: "twoFactor", done: false },
    ]);
    expect(ordered).toEqual([
      { id: "firstScan", done: true },
      { id: "twoFactor", done: false },
      { id: "apiOrCi", done: false },
    ]);
    expect(CHECKLIST_ORDER).toEqual([
      "firstScan",
      "watching",
      "alertChannel",
      "twoFactor",
      "verifiedDomain",
      "apiOrCi",
    ]);
  });

  it("treats anything that is not a list as empty", () => {
    expect(orderChecklist(undefined)).toEqual([]);
    expect(orderChecklist({ id: "firstScan" })).toEqual([]);
  });
});

describe("the checklist", () => {
  it("lists the undone steps in order, numbered, with progress as text", async () => {
    await view();
    expect(await screen.findByText("3 of 6 done")).toBeTruthy();
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.textContent?.slice(0, 2))).toEqual([
      "01",
      "02",
      "03",
    ]);
    expect(items[0].textContent).toContain("Turn on two-factor");
    expect(items[1].textContent).toContain("Verify a domain");
    expect(items[2].textContent).toContain("Use the API or CI");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "3",
    );
  });

  it("links each undone step to the control that does it", async () => {
    await view();
    await screen.findByText("3 of 6 done");
    const href = (name: string) =>
      screen.getByRole("link", { name }).getAttribute("href");
    expect(href("Open security")).toBe("/profile?tab=security");
    expect(href("Verify a domain")).toBe("/attack-surface");
    expect(href("Read the CI guide")).toBe("/docs/ci");
  });

  it("leaves out a step the server does not offer", async () => {
    leftOut = ["verifiedDomain"];
    await view();
    expect(await screen.findByText("3 of 5 done")).toBeTruthy();
    expect(screen.queryByText(/Verify a domain/)).toBeNull();
  });

  it("collapses to one dismissable line when everything is done", async () => {
    doneIds = [...SERVER_ORDER];
    await view();
    expect(
      await screen.findByText(
        "Everything on the getting-started list is done.",
      ),
    ).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  });

  it("stays hidden, and asks for nothing, once the account dismissed it", async () => {
    env.me = { userId: 7, uiState: { checklistDismissed: true } };
    const { container } = await view();
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is not shown to a signed-out visitor", async () => {
    env.me = null;
    const { container } = await view();
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hides at once on Dismiss with one PATCH and no confirmation", async () => {
    await view();
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("3 of 6 done")).toBeNull();
    await waitFor(() => expect(env.refresh).toHaveBeenCalledTimes(1));
    const sent = patches();
    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(API.ACCOUNT_UI_STATE);
    expect(JSON.parse((sent[0][1] as RequestInit).body as string)).toEqual({
      checklistDismissed: true,
    });
  });

  it("comes back when the dismissal could not be saved", async () => {
    patchOk = false;
    await view();
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(await screen.findByText("3 of 6 done")).toBeTruthy();
    expect(env.refresh).not.toHaveBeenCalled();
  });
});

describe("the Profile switch", () => {
  it("shows the list again after Dismiss with one PATCH", async () => {
    env.me = { userId: 7, uiState: { checklistDismissed: true } };
    await view(<GettingStartedSwitch />);
    const toggle = screen.getByRole("switch", {
      name: "Show the getting-started list on the dashboard",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() => expect(env.refresh).toHaveBeenCalledTimes(1));
    const sent = patches();
    expect(sent).toHaveLength(1);
    expect(JSON.parse((sent[0][1] as RequestInit).body as string)).toEqual({
      checklistDismissed: false,
    });
  });

  it("says so when the change could not be saved", async () => {
    patchOk = false;
    await view(<GettingStartedSwitch />);
    fireEvent.click(screen.getByRole("switch"));
    expect(
      await screen.findByText("That did not save. Try again in a moment."),
    ).toBeTruthy();
    expect(env.refresh).not.toHaveBeenCalled();
  });
});
