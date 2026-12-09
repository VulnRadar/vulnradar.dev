// @vitest-environment jsdom
/**
 * The watched-sites panel (components/dashboard/watched-sites-panel.tsx): the
 * schedules the account holds with their state, and an empty state that offers
 * the same one-click watch for the most recent scan.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { type ComponentProps } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";
import { formatDate } from "@/lib/ui/format-date";
import { getMessages } from "@/lib/i18n/messages";
import {
  WATCHED_ROWS,
  WatchedSitesPanel,
} from "@/components/dashboard/watched-sites-panel";

const env = vi.hoisted(() => ({
  me: { userId: 7 } as { userId: number } | null,
  schedulesOn: true,
}));

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: env.me, isLoading: false }),
}));
vi.mock("@/lib/hooks/use-client-config", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/hooks/use-client-config")>();
  return {
    ...actual,
    useClientConfig: () => ({
      ...actual.DEFAULT_CLIENT_CONFIG,
      featureScheduledScans: env.schedulesOn,
      loaded: true,
    }),
  };
});

const NEXT_RUN = "2026-12-16T09:00:00.000Z";

function row(id: number, over: Record<string, unknown> = {}) {
  return {
    id,
    url: `https://site${id}.example.test/`,
    frequency: "weekly",
    active: true,
    user_id: 7,
    last_run_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    next_run_at: NEXT_RUN,
    ...over,
  };
}

let schedules: ReturnType<typeof row>[] = [];
let listOk = true;
let fetchMock: ReturnType<typeof vi.fn>;

async function view(latestUrl: string | null = "https://latest.example.test/") {
  const props = {
    locale: "en",
    messages: await getMessages("en"),
    timeZone: "UTC",
  } as unknown as ComponentProps<typeof NextIntlClientProvider>;
  return render(
    <NextIntlClientProvider {...props}>
      <WatchedSitesPanel latestUrl={latestUrl} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  env.me = { userId: 7 };
  env.schedulesOn = true;
  schedules = [];
  listOk = true;
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      schedules = [row(1, { url: "https://latest.example.test/" })];
      return { ok: true, status: 201, json: async () => schedules[0] };
    }
    return {
      ok: listOk,
      status: listOk ? 200 : 500,
      json: async () => ({ schedules }),
    };
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the list", () => {
  it("shows host, frequency, next run and last scan for each schedule", async () => {
    schedules = [row(1), row(2, { frequency: "daily", last_run_at: null })];
    await view();
    expect(await screen.findByText("site1.example.test")).toBeTruthy();
    const first = screen.getByText("site1.example.test").closest("li");
    expect(first?.textContent).toContain("Weekly");
    expect(first?.textContent).toContain(`Next scan ${formatDate(NEXT_RUN)}`);
    expect(first?.textContent).toContain("Last scan");
    const second = screen.getByText("site2.example.test").closest("li");
    expect(second?.textContent).toContain("Daily");
    expect(second?.textContent).toContain("Not scanned yet");
    expect(
      screen.getByRole("link", { name: "Manage" }).getAttribute("href"),
    ).toBe("/profile?tab=developer&dtab=schedules");
  });

  it("shows a grade chip only when the row carries one", async () => {
    schedules = [row(1, { last_grade: "B" }), row(2)];
    await view();
    await screen.findByText("site1.example.test");
    expect(screen.getByText("Last grade B")).toBeTruthy();
    expect(screen.getAllByText(/Last grade/)).toHaveLength(1);
  });

  it("says a paused schedule is paused and why a run did not happen", async () => {
    schedules = [
      row(1, { active: false }),
      row(2, {
        last_outcome: "failed",
        last_outcome_reason: "the host stopped answering",
        consecutive_failures: 2,
      }),
    ];
    await view();
    await screen.findByText("site1.example.test");
    expect(
      screen.getByText("site1.example.test").closest("li")?.textContent,
    ).toContain("Paused");
    expect(
      screen.getByText(
        /Last run failed: the host stopped answering, 2 in a row/,
      ),
    ).toBeTruthy();
  });

  it("sums up the rows past the limit instead of dropping them silently", async () => {
    schedules = Array.from({ length: WATCHED_ROWS + 3 }, (_, i) => row(i + 1));
    await view();
    await screen.findByText("site1.example.test");
    expect(screen.getAllByRole("listitem")).toHaveLength(WATCHED_ROWS);
    expect(screen.getByText("and 3 more")).toBeTruthy();
  });
});

describe("the empty state", () => {
  it("keeps the Watch button 44px tall on a phone", async () => {
    await view();
    const button = await screen.findByRole("button", {
      name: "Watch latest.example.test",
    });
    expect(button.className).toContain("h-11");
  });

  it("offers the same Watch action for the most recent scan and then lists it", async () => {
    await view();
    fireEvent.click(
      await screen.findByRole("button", { name: "Watch latest.example.test" }),
    );
    expect(await screen.findByText("latest.example.test")).toBeTruthy();
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === "POST",
    );
    expect(post).toBeDefined();
    const [postedUrl, postedInit] = post as [string, RequestInit];
    expect(postedUrl).toBe(API.SCHEDULES);
    expect(JSON.parse(postedInit.body as string)).toEqual({
      url: "https://latest.example.test/",
      watch: true,
    });
  });

  it("is one sentence when there is no scanned site to offer", async () => {
    await view(null);
    expect(
      await screen.findByText(/Nothing is being watched yet/),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("when it does not show", () => {
  it("is absent for a signed-out visitor and when schedules are off", async () => {
    env.me = null;
    const a = await view();
    expect(a.container.textContent).toBe("");
    a.unmount();
    env.me = { userId: 7 };
    env.schedulesOn = false;
    const b = await view();
    expect(b.container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says the list could not be loaded when the request fails", async () => {
    listOk = false;
    await view();
    await waitFor(() =>
      expect(
        screen.getByText("Could not load your watched sites."),
      ).toBeTruthy(),
    );
  });
});
