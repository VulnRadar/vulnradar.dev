// @vitest-environment jsdom
/** The switch that shows badges as roles in the Discord server. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../../_helpers/dom";
import { Intl } from "@/tests/_helpers/intl";

vi.mock("@/lib/hooks/use-oauth-providers", () => ({
  useOAuthProviders: () => ({}),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
}));

import { ProfileSocialTab } from "@/components/profile/tabs/profile-social-tab";
import type { ProfileTabProps } from "@/components/profile/types";

const LABEL = "Show my badges as roles in the Discord server";
let details: Record<string, unknown>;
const sent: [string, unknown][] = [];
const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  if (method === "GET") return Response.json(details);
  sent.push([method, init?.body ? JSON.parse(String(init.body)) : null]);
  return Response.json(
    method === "POST" ? { guildJoined: true } : { success: true },
  );
});

function show() {
  const props = {
    user: { discordId: "555", discordUsername: "sam" },
    setError: vi.fn(),
    setSuccess: vi.fn(),
  } as unknown as ProfileTabProps;
  render(
    <Intl>
      <ProfileSocialTab {...props} />
    </Intl>,
  );
}

beforeEach(() => {
  sent.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  details = {
    connected: true,
    guildJoined: true,
    canJoin: true,
    connectedAt: "2027-01-01T00:00:00Z",
    roleSync: { on: false, badges: ["Premium", "Beta Tester"] },
  };
});

describe("the role switch", () => {
  it("names the badges that have a role, and saves at once", async () => {
    show();
    const toggle = await screen.findByRole("switch", { name: LABEL });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/Premium and Beta Tester/)).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true"),
    );
    expect(sent).toEqual([["PATCH", { roleSync: true }]]);
  });

  it("asks before adding somebody to the server, and does nothing until they agree", async () => {
    details.guildJoined = false;
    show();
    fireEvent.click(await screen.findByRole("switch", { name: LABEL }));
    expect(await screen.findByText("Join our Discord server?")).toBeTruthy();
    expect(sent).toEqual([]);
    fireEvent.click(
      screen.getByRole("button", { name: "Join and show roles" }),
    );
    await waitFor(() =>
      expect(sent).toEqual([
        ["POST", null],
        ["PATCH", { roleSync: true }],
      ]),
    );
  });

  it("is hidden where there is no bot or no matching role", async () => {
    delete details.roleSync;
    show();
    await screen.findByText(/^Connected /);
    expect(screen.queryByRole("switch", { name: LABEL })).toBeNull();
  });
});
