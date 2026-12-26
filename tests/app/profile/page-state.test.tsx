// @vitest-environment jsdom
/**
 * /profile's own state, with every tab stubbed so only the page is under test:
 *
 * - bug-ui-user-4: a saved notification switch flipped back after leaving the
 *   Notifications tab and returning, because the tab reseeds from the page's
 *   notifPrefs, which the save never updated.
 * - bug-ui-user-5: a failed API keys request was announced
 *   for 8 seconds and then the list looked empty with creation enabled.
 * - ?github_error= was looked up on a plain object, so `constructor` handed
 *   setError a function.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import React from "react";
import { renderToString } from "react-dom/server";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "@/tests/_helpers/intl";
import {
  AccountShapeProvider,
  type AccountShape,
} from "@/components/profile/account-shape";

// One router for the whole run, as Next hands out: fetchData depends on it,
// so a fresh object per render would refetch the page on every render.
const router = vi.hoisted(() => ({ push: () => {}, replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

// next/dynamic as React.lazy, so the page's real chunk map still decides
// which module each tab comes from.
vi.mock("next/dynamic", async () => {
  const R = await import("react");
  return {
    default: (
      loader: () => Promise<{ default: React.ComponentType<object> }>,
    ) => {
      const Lazy = R.lazy(loader);
      return function Dynamic(props: object) {
        return (
          <R.Suspense fallback={null}>
            <Lazy {...props} />
          </R.Suspense>
        );
      };
    },
  };
});

vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
  useAuth: () => ({ me: null, isLoading: false }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({}),
}));
vi.mock("@/lib/config/feature-surfaces", () => ({
  isSurfaceEnabled: () => true,
  profileTabEnabled: () => true,
}));
vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/modals/image-crop-dialog", () => ({
  ImageCropDialog: () => null,
}));

type StubProps = Record<string, unknown> & {
  setPendingChanges: (next: unknown) => void;
};

const Plain = () => <div>other tab</div>;
vi.mock("@/components/profile/tabs/profile-general-tab", () => ({
  ProfileGeneralTab: Plain,
}));
vi.mock("@/components/profile/tabs/profile-security-tab", () => ({
  ProfileSecurityTab: Plain,
}));
vi.mock("@/components/profile/tabs/profile-social-tab", () => ({
  ProfileSocialTab: Plain,
}));
vi.mock("@/components/profile/tabs/profile-billing-tab", () => ({
  ProfileBillingTab: Plain,
}));
vi.mock("@/components/profile/tabs/profile-privacy-tab", () => ({
  ProfilePrivacyTab: Plain,
}));
vi.mock("@/components/profile/tabs/profile-ai-settings-tab", () => ({
  ProfileAiSettingsTab: Plain,
}));
vi.mock("@/components/profile/tabs/profile-data-tab", () => ({
  ProfileDataTab: () => <div>data tab</div>,
}));
vi.mock("@/components/profile/tabs/profile-notifications-tab", () => ({
  ProfileNotificationsTab: (props: StubProps) => {
    // Seeded once, the way the real tab seeds its switches on mount.
    const [seed] = React.useState(props.preloadedNotifPrefs as object | null);
    return (
      <div>
        <p data-testid="notif-seed">{JSON.stringify(seed)}</p>
        <button
          type="button"
          onClick={() =>
            props.setPendingChanges({
              notifications: {
                email_posture_digest: false,
                email_scan_complete: false,
              },
            })
          }
        >
          Turn off two
        </button>
      </div>
    );
  },
}));
vi.mock("@/components/profile/tabs/profile-developer-tab", () => ({
  ProfileDeveloperTab: (props: StubProps) => (
    <div>
      <p data-testid="dev-failed">
        {JSON.stringify({ apiKeys: props.apiKeysLoadFailed })}
      </p>
      <p data-testid="dev-keys">{(props.preloadedApiKeys as []).length}</p>
      <button
        type="button"
        onClick={() => (props.onRetryApiKeys as () => void)()}
      >
        Retry keys
      </button>
    </div>
  ),
}));

const { API } = await import("@/lib/config/client-constants");
const { default: ProfilePage } = await import("@/app/profile/page");

const NOTIFS = { email_scan_complete: true, email_posture_digest: true };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const fetchMock = vi.fn();
let failKeys = false;

function answer(url: string, init?: RequestInit): Response {
  if (init?.method === "PUT") return json({ success: true });
  if (url === API.AUTH.ME) {
    return json({ userId: 7, email: "me@example.com", name: "Me" });
  }
  if (url === API.KEYS) {
    return failKeys
      ? json({ error: "boom" }, 500)
      : json({ keys: [{ id: 1 }] });
  }
  if (url === API.ACCOUNT_NOTIFICATIONS) return json(NOTIFS);
  return json({});
}

function at(search: string) {
  window.history.replaceState(null, "", `/profile${search}`);
}

function tabButton(name: string) {
  return screen.getAllByRole("button", { name })[0];
}

function getCalls(url: string) {
  return fetchMock.mock.calls.filter(
    ([u, init]) => u === url && (!init || !init.method),
  );
}

beforeEach(() => {
  router.replace.mockClear();
  // jsdom lays nothing out, so it has no scrollIntoView to call.
  Element.prototype.scrollIntoView = vi.fn();
  failKeys = false;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
    answer(url, init),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("saved notification preferences", () => {
  it("keep the saved value after leaving the tab and coming back, with no refetch", async () => {
    at("?tab=notifications");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );

    expect((await screen.findByTestId("notif-seed")).textContent).toBe(
      JSON.stringify(NOTIFS),
    );
    fireEvent.click(screen.getByRole("button", { name: "Turn off two" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Changes saved successfully.");

    fireEvent.click(tabButton("General"));
    await screen.findByText("other tab");
    fireEvent.click(tabButton("Notifications"));

    expect(
      JSON.parse((await screen.findByTestId("notif-seed")).textContent ?? ""),
    ).toEqual({ email_scan_complete: false, email_posture_digest: false });
    expect(getCalls(API.ACCOUNT_NOTIFICATIONS)).toHaveLength(1);
  });
});

describe("a Developer list that failed to load", () => {
  it("is still marked failed after the banner has cleared itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    failKeys = true;
    at("?tab=developer");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );

    await screen.findByText(/Could not load your API keys/);
    // Let the effect that arms the banner's 8-second timeout run first.
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    await waitFor(() =>
      expect(screen.queryByText(/Could not load your API keys/)).toBeNull(),
    );

    expect(
      JSON.parse(screen.getByTestId("dev-failed").textContent ?? ""),
    ).toEqual({ apiKeys: true });
  });

  // Webhooks and schedules moved to /alerts and /schedules, which load their
  // own lists. A failure of either used to put a banner on /profile about
  // sections the page no longer has.
  it("does not request the webhooks or schedules the page no longer shows", async () => {
    at("?tab=developer");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    await screen.findByTestId("dev-keys");
    const requested = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requested).toContain(API.KEYS);
    expect(requested).not.toContain(API.WEBHOOKS);
    expect(requested).not.toContain(API.SCHEDULES);
  });

  it("clears on a retry that works, and loads the list", async () => {
    failKeys = true;
    at("?tab=developer");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    await screen.findByText(/Could not load your API keys/);

    failKeys = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry keys" }));

    await waitFor(() =>
      expect(
        JSON.parse(screen.getByTestId("dev-failed").textContent ?? "").apiKeys,
      ).toBe(false),
    );
    expect(screen.getByTestId("dev-keys").textContent).toBe("1");
  });

  it("stays failed and says so when the retry fails too", async () => {
    failKeys = true;
    at("?tab=developer");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    await screen.findByText(/Could not load your API keys/);

    fireEvent.click(screen.getByRole("button", { name: "Retry keys" }));

    expect(
      await screen.findByText(
        "Still could not load your API keys. Try again in a moment.",
      ),
    ).toBeTruthy();
    expect(
      JSON.parse(screen.getByTestId("dev-failed").textContent ?? "").apiKeys,
    ).toBe(true);
  });
});

describe("?github_error= from the repo access callback", () => {
  it.each(["constructor", "__proto__", "toString", "no_such_code"])(
    "shows the generic sentence for %s",
    async (code) => {
      at(`?tab=developer&dtab=github&github_error=${code}`);
      render(
        <Intl>
          <ProfilePage />
        </Intl>,
      );
      expect(
        await screen.findByText("Could not grant repo access."),
      ).toBeTruthy();
    },
  );

  it("shows the specific sentence for a known code", async () => {
    at("?tab=developer&dtab=github&github_error=denied");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    expect(
      await screen.findByText("Granting repo access was cancelled."),
    ).toBeTruthy();
  });
});

describe("the section frame (ledger 6k13)", () => {
  it("draws one section nav, not a second row of tabs", async () => {
    at("?tab=notifications");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    await screen.findByTestId("notif-seed");
    expect(screen.getAllByRole("navigation")).toHaveLength(1);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "Account settings" }),
    ).toBeTruthy();
  });

  it("selects the asked-for section in the server's own HTML", () => {
    at("?tab=billing");
    // No effects run here, so this is what the browser paints first.
    const first = document.createElement("div");
    first.innerHTML = renderToString(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    const selected = [...first.querySelectorAll('[aria-current="true"]')];
    expect(selected.map((el) => el.textContent)).toEqual(["Billing"]);
  });

  it.each([
    ["on", { discountPercent: 10 }, true],
    ["off", null, false],
  ])(
    "knows whether Referrals is listed in the server's own HTML: program %s",
    (_name, referral, listed) => {
      window.history.replaceState(null, "", "/profile?tab=security");
      const html = renderToString(
        <Intl>
          <AccountShapeProvider value={{ referral } as AccountShape}>
            <ProfilePage />
          </AccountShapeProvider>
        </Intl>,
      );
      expect(html.includes("Referrals")).toBe(listed);
    },
  );

  it("lands an old ?tab= alias on the section that holds it now", async () => {
    at("?tab=delete");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    expect(await screen.findByText("data tab")).toBeTruthy();
  });

  it.each([
    ["?tab=webhooks", "/alerts"],
    ["?tab=schedules", "/schedules"],
    ["?tab=domains", "/attack-surface"],
    ["?tab=developer&dtab=webhooks&preset=slack", "/alerts?preset=slack"],
    [
      "?tab=developer&dtab=schedules&schedule=https%3A%2F%2Fa.test%2F&schedulePorts=1",
      "/schedules?schedule=https%3A%2F%2Fa.test%2F&schedulePorts=1",
    ],
  ])("sends %s on to %s, keeping what else it carried", async (query, to) => {
    at(query);
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(to));
  });

  it("does not redirect a visit to a section", async () => {
    at("?tab=developer");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    await screen.findByTestId("dev-keys");
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("the floating save bar (ledger 6k12)", () => {
  it("is not there until something changes, then counts it once", async () => {
    at("?tab=notifications");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    await screen.findByTestId("notif-seed");
    expect(
      screen.queryByRole("region", { name: "Unsaved changes" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Turn off two" }));

    const bar = screen.getByRole("region", { name: "Unsaved changes" });
    // The posture digest writes two columns; it is still one change.
    expect(bar.textContent).toContain("1 unsaved change");
    expect(bar.textContent).not.toContain("2 unsaved changes");
  });

  it("asks before Discard throws the changes away", async () => {
    at("?tab=notifications");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    await screen.findByTestId("notif-seed");
    fireEvent.click(screen.getByRole("button", { name: "Turn off two" }));

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Discard 1 unsaved change?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Unsaved changes" }),
      ).toBeNull(),
    );
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT"),
    ).toHaveLength(0);
  });

  it("keeps the bar and says why when the save is refused", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === "PUT" ? json({ error: "no" }, 500) : answer(url, init),
    );
    at("?tab=notifications");
    render(
      <Intl>
        <ProfilePage />
      </Intl>,
    );
    await screen.findByTestId("notif-seed");
    fireEvent.click(screen.getByRole("button", { name: "Turn off two" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText("Failed to update notification preferences."),
    ).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Unsaved changes" }),
    ).toBeTruthy();
  });
});
