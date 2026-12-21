// @vitest-environment jsdom
/**
 * The "Watch this site" card under a finished scan (components/scanner/
 * watch-site-card.tsx). It shows only when watching is possible and wanted,
 * creates nothing before the click, and remembers "Not now" per host.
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
  MAX_DISMISSED_HOSTS,
  WatchSiteCard,
  atScheduleLimit,
  readDismissedHosts,
  rememberDismissedHost,
} from "@/components/scanner/watch-site-card";

const env = vi.hoisted(() => ({
  me: { userId: 7, plan: "free" } as { userId: number; plan: string } | null,
  isStaff: false,
  schedulesOn: true,
  billing: true,
}));

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: env.me, isLoading: false, isStaff: env.isStaff }),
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
vi.mock("@/lib/config/client-constants", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/config/client-constants")>();
  return {
    ...actual,
    get BILLING_ENABLED() {
      return env.billing;
    },
  };
});

interface Row {
  id: number;
  url: string;
  user_id: number;
  active?: boolean;
}

const NEXT_RUN = "2026-12-16T09:00:00.000Z";
let schedules: Row[] = [];
let postStatus = 201;
let postBody: Record<string, unknown> = { id: 1, next_run_at: NEXT_RUN };
let fetchMock: ReturnType<typeof vi.fn>;

async function renderCard(url = "https://www.example.com/") {
  const props = {
    locale: "en",
    messages: await getMessages("en"),
    timeZone: "UTC",
  } as unknown as ComponentProps<typeof NextIntlClientProvider>;
  return render(
    <NextIntlClientProvider {...props}>
      <WatchSiteCard url={url} />
    </NextIntlClientProvider>,
  );
}

function posts() {
  return fetchMock.mock.calls.filter(
    ([, init]) => (init as RequestInit | undefined)?.method === "POST",
  );
}

beforeEach(() => {
  env.me = { userId: 7, plan: "free" };
  env.isStaff = false;
  env.schedulesOn = true;
  env.billing = true;
  schedules = [];
  postStatus = 201;
  postBody = { id: 1, next_run_at: NEXT_RUN };
  localStorage.clear();
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return {
        ok: postStatus < 400,
        status: postStatus,
        json: async () => postBody,
      };
    }
    return {
      ok: url === API.SCHEDULES,
      status: 200,
      json: async () => ({ schedules }),
    };
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("when the card shows", () => {
  it("offers a weekly watch for the host, with a Not now beside it", async () => {
    await renderCard();
    expect(
      await screen.findByRole("button", { name: "Watch weekly" }),
    ).toBeTruthy();
    expect(screen.getByText("Watch example.com.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it("keeps both buttons 44px tall on a phone", async () => {
    await renderCard();
    for (const name of ["Watch weekly", "Not now"]) {
      const button = await screen.findByRole("button", { name });
      expect(button.className).toContain("h-11");
      expect(button.hasAttribute("data-primary-action")).toBe(true);
    }
  });

  it("stays away when nobody is signed in", async () => {
    env.me = null;
    await renderCard();
    expect(screen.queryByRole("button", { name: "Watch weekly" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays away when the schedules surface is off", async () => {
    env.schedulesOn = false;
    await renderCard();
    expect(screen.queryByRole("button", { name: "Watch weekly" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays away for a site the account already has a schedule for", async () => {
    schedules = [{ id: 3, url: "https://example.com/", user_id: 7 }];
    await renderCard();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Watch weekly" })).toBeNull();
  });

  it("does not count another account's schedule for the same site", async () => {
    schedules = [{ id: 3, url: "https://example.com/", user_id: 99 }];
    await renderCard();
    expect(
      await screen.findByRole("button", { name: "Watch weekly" }),
    ).toBeTruthy();
  });

  it("says so in one line at the plan limit, with the plan link while billing is on", async () => {
    schedules = [1, 2, 3].map((id) => ({
      id,
      url: `https://other${id}.test/`,
      user_id: 7,
    }));
    await renderCard();
    expect(
      await screen.findByText(/as many sites as your plan allows/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Watch weekly" })).toBeNull();
    expect(screen.getByRole("link", { name: "See plans" })).toBeTruthy();
  });

  it("leaves the plan link out when billing is off", () => {
    env.billing = false;
    expect(atScheduleLimit("free", false, 99)).toBe(false);
    env.billing = true;
    expect(atScheduleLimit("free", false, 2)).toBe(true);
    expect(atScheduleLimit("free", false, 1)).toBe(false);
    expect(atScheduleLimit("free", true, 3)).toBe(false);
    expect(atScheduleLimit("business", false, 99)).toBe(false);
    expect(atScheduleLimit("business", false, 100)).toBe(true);
  });
});

describe("watching", () => {
  it("posts { url, watch: true } once and turns into a confirmation with the next scan", async () => {
    await renderCard("https://www.example.com/");
    fireEvent.click(
      await screen.findByRole("button", { name: "Watch weekly" }),
    );

    expect(
      await screen.findByText(
        `Watching example.com. Next scan ${formatDate(NEXT_RUN)}.`,
      ),
    ).toBeTruthy();
    const sent = posts();
    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(API.SCHEDULES);
    expect(JSON.parse((sent[0][1] as RequestInit).body as string)).toEqual({
      url: "https://www.example.com/",
      watch: true,
    });
    expect(
      screen
        .getByRole("link", {
          name: "Also send alerts to Slack, Discord or Teams",
        })
        .getAttribute("href"),
    ).toBe("/alerts");
    expect(
      screen.getByRole("link", { name: "Manage" }).getAttribute("href"),
    ).toBe("/schedules");
  });

  it("reads the next run from the existing schedule an idempotent repeat answers with", async () => {
    postStatus = 200;
    postBody = { schedule: { id: 1, next_run_at: NEXT_RUN }, existing: true };
    await renderCard();
    fireEvent.click(
      await screen.findByRole("button", { name: "Watch weekly" }),
    );
    expect(await screen.findByText(/Next scan/)).toBeTruthy();
  });

  it("shows the server's refusal and keeps the offer", async () => {
    postStatus = 400;
    postBody = {
      error: "Your plan allows up to 3 Scheduled scans. Upgrade for more.",
    };
    await renderCard();
    fireEvent.click(
      await screen.findByRole("button", { name: "Watch weekly" }),
    );
    expect(
      await screen.findByText(/Your plan allows up to 3 Scheduled scans/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Watch weekly" })).toBeTruthy();
  });
});

describe("Not now", () => {
  it("hides the card for that host only", async () => {
    const first = await renderCard("https://example.com/");
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("button", { name: "Watch weekly" })).toBeNull();
    expect(readDismissedHosts()).toEqual(["example.com"]);
    expect(posts()).toHaveLength(0);
    first.unmount();

    await renderCard("https://example.com/other-page");
    await waitFor(() => expect(readDismissedHosts()).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Watch weekly" })).toBeNull();

    // A different site is still offered.
    await renderCard("https://another.test/");
    expect(await screen.findByText("Watch another.test.")).toBeTruthy();
  });

  it("keeps at most the newest 50 hosts", () => {
    for (let i = 0; i < MAX_DISMISSED_HOSTS + 10; i++) {
      rememberDismissedHost(`site${i}.test`);
    }
    const kept = readDismissedHosts();
    expect(kept).toHaveLength(MAX_DISMISSED_HOSTS);
    expect(kept.at(-1)).toBe(`site${MAX_DISMISSED_HOSTS + 9}.test`);
    expect(kept).not.toContain("site0.test");
  });

  it("survives storage holding something else", () => {
    localStorage.setItem("vulnradar_watch_dismissed", "{not json");
    expect(readDismissedHosts()).toEqual([]);
    localStorage.setItem("vulnradar_watch_dismissed", '{"a":1}');
    expect(readDismissedHosts()).toEqual([]);
  });
});
