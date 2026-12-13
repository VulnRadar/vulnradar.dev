// @vitest-environment jsdom
/**
 * bug-ui-user-13: the bell loads the broadcast list and the signed-in user's
 * own notifications (team invites) in two requests that shared one loadError
 * flag. Whichever resolved last decided it, so a good poll cleared the failure
 * of an invite load that had already failed and the panel said "All caught
 * up" about an inbox it had not read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import {
  APP_VERSION,
  VERSION_COOKIE_NAME,
} from "@/lib/config/client-constants";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 7, role: "user" } }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({
    notificationPollIntervalMs: 300_000,
    notificationDefaultDismissMaxAgeSeconds: 86_400,
    versionCookieMaxAgeSeconds: 86_400,
  }),
}));
vi.mock("@/lib/hooks/use-online", () => ({ useOnline: () => true }));

import { NotificationBell } from "@/components/shared/notification-center";
import { clearActiveNotificationsCache } from "@/components/shared/active-notifications";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A request the test settles itself, so it picks which one lands last. */
function deferred() {
  let settle!: (r: Response) => void;
  const promise = new Promise<Response>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

const fetchMock = vi.fn();
let active: ReturnType<typeof deferred>;
let invites: ReturnType<typeof deferred>;

beforeEach(() => {
  clearActiveNotificationsCache();
  // The "what's new" row counts as a notification and would hide the error
  // state, which only shows on an empty panel.
  document.cookie = `${VERSION_COOKIE_NAME}=${APP_VERSION}`;
  active = deferred();
  invites = deferred();
  fetchMock.mockReset();
  fetchMock.mockImplementation((url: string) =>
    String(url).includes("/notifications/active")
      ? active.promise
      : invites.promise,
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openBell() {
  render(
    <Intl>
      <NotificationBell />
    </Intl>,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
}

describe("the bell when only the invite load fails", () => {
  it("shows the error when the broadcast poll resolves after the invite failure", async () => {
    await openBell();
    invites.settle(json(500, { error: "boom" }));
    await new Promise((r) => setTimeout(r, 20));
    active.settle(json(200, { notifications: [] }));

    expect(await screen.findByText("Couldn't load notifications")).toBeTruthy();
    expect(document.body.textContent).not.toContain("All caught up");
  });

  it("shows the error when the broadcast poll resolves before the invite failure", async () => {
    await openBell();
    active.settle(json(200, { notifications: [] }));
    await new Promise((r) => setTimeout(r, 20));
    invites.settle(json(500, { error: "boom" }));

    expect(await screen.findByText("Couldn't load notifications")).toBeTruthy();
    expect(document.body.textContent).not.toContain("All caught up");
  });

  it("shows the error when only the broadcast load fails", async () => {
    await openBell();
    invites.settle(json(200, { notifications: [] }));
    active.settle(json(500, { error: "boom" }));

    expect(await screen.findByText("Couldn't load notifications")).toBeTruthy();
  });

  it("says nothing is waiting only when both loads worked", async () => {
    await openBell();
    invites.settle(json(200, { notifications: [] }));
    active.settle(json(200, { notifications: [] }));

    expect(await screen.findByText("All caught up")).toBeTruthy();
  });
});
