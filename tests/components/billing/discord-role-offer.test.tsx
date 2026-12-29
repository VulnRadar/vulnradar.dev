// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "@/tests/_helpers/intl";
import { API } from "@/lib/config/client-constants";

const env = vi.hoisted(() => ({ me: null as unknown, refresh: vi.fn() }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: env.me }),
  refreshAuthCache: env.refresh,
}));

const { DISCORD_ROLE_OFFER, DiscordRoleOffer } =
  await import("@/components/billing/discord-role-offer");

const QUESTION =
  "Do you want your badges to show as roles in our Discord server?";
let answer: unknown;
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
  Response.json(answer),
);
const account = (seen = false) => ({
  userId: 1,
  uiState: { tourHints: seen ? { [DISCORD_ROLE_OFFER]: true } : {} },
});
const show = () =>
  render(
    <Intl>
      <DiscordRoleOffer />
    </Intl>,
  );
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  env.me = account();
  env.refresh.mockClear();
  answer = { connected: false, roleSync: { on: false, badges: ["Premium"] } };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

describe("the question after a purchase or a donation", () => {
  it("asks once there is a role to give, and points at the setting", async () => {
    show();
    expect(await screen.findByText(QUESTION)).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "/profile?tab=social",
    );
  });

  it.each([
    ["is syncing already", { roleSync: { on: true, badges: [] } }],
    ["is on a server with no bot or no roles", { connected: true }],
  ])("does not ask somebody who %s", async (_name, reply) => {
    answer = reply;
    show();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await settled();
    expect(screen.queryByText(QUESTION)).toBeNull();
  });

  it("never asks a donor without an account, or after Don't ask again", async () => {
    env.me = null;
    show();
    env.me = account(true);
    show();
    await settled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText(QUESTION)).toBeNull();
  });

  it("stores Don't ask again on the account and goes away", async () => {
    show();
    fireEvent.click(
      await screen.findByRole("button", { name: "Don't ask again" }),
    );
    expect(screen.queryByText(QUESTION)).toBeNull();
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe(API.ACCOUNT_UI_STATE);
    expect(JSON.parse(String(init!.body))).toEqual({
      tourHint: DISCORD_ROLE_OFFER,
    });
    await waitFor(() => expect(env.refresh).toHaveBeenCalled());
  });
});
