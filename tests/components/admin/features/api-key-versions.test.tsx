// @vitest-environment jsdom
/**
 * Admin > API Versions: the key list, and the v3 sunset notice that only an
 * admin's confirmed click sends.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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
import { V3_SUNSET_STAGES } from "@/lib/email/campaigns";

const { ApiKeyVersionsManager } =
  await import("@/components/admin/features/api-key-versions");

const overview = (over: Record<string, unknown> = {}) => ({
  keys: [
    {
      keyId: 1,
      keyPrefix: "vr_old",
      keyName: "nightly",
      userId: 3,
      ownerEmail: "owner@example.test",
      lastUsedApiVersion: "v3",
      lastUsedClient: null,
      lastUsedAt: new Date().toISOString(),
    },
    {
      keyId: 2,
      keyPrefix: "vr_new",
      keyName: "ci",
      userId: 4,
      ownerEmail: "dev@example.test",
      lastUsedApiVersion: "v4",
      lastUsedClient: "vulnradar-cli/0.3.0",
      lastUsedAt: null,
    },
  ],
  page: 1,
  hasMore: false,
  sunset: "2027-06-01T00:00:00Z",
  emailConfigured: true,
  stages: V3_SUNSET_STAGES.map((s) => ({
    ...s,
    owners: s.audience === "recent" ? 2 : 1,
    lastSentAt: null,
  })),
  ...over,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

let fetchMock: ReturnType<typeof vi.fn>;
function stubFetch(body: unknown) {
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === "POST" ? json({ queued: 2 }) : json(body),
  );
  vi.stubGlobal("fetch", fetchMock);
}

beforeEach(() => stubFetch(overview()));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the key list", () => {
  it("shows each key's version, client and owner", async () => {
    render(<ApiKeyVersionsManager />);
    const old = (await screen.findByText("nightly")).closest("li")!;
    expect(within(old).getByText("v3")).toBeTruthy();
    expect(within(old).getByText("No client name")).toBeTruthy();
    expect(within(old).getByText("owner@example.test")).toBeTruthy();

    const fresh = screen.getByText("ci").closest("li")!;
    expect(within(fresh).getByText("v4")).toBeTruthy();
    expect(within(fresh).getByText("vulnradar-cli/0.3.0")).toBeTruthy();
    expect(within(fresh).getByText("Never used")).toBeTruthy();
  });

  it("asks the server for the filtered list", async () => {
    render(<ApiKeyVersionsManager />);
    await screen.findByText("nightly");
    fireEvent.click(screen.getByRole("button", { name: "No client name" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes("only=no-client"),
        ),
      ).toBe(true),
    );
  });

  it("explains the two columns in a hint, not a paragraph", async () => {
    render(<ApiKeyVersionsManager />);
    await screen.findByText("nightly");
    expect(
      screen.getByRole("button", { name: "About API versions and clients" }),
    ).toBeTruthy();
  });

  it("says when the list could not load", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "nope" }, 500)),
    );
    render(<ApiKeyVersionsManager />);
    expect(
      await screen.findByText(/Couldn.t load API key versions/),
    ).toBeTruthy();
  });
});

describe("the v3 sunset notice", () => {
  const sendButtons = () => screen.getAllByRole("button", { name: /^Send$/ });

  it("sends nothing until the admin confirms", async () => {
    render(<ApiKeyVersionsManager />);
    await screen.findByText("Release notice");
    fireEvent.click(sendButtons()[0]);

    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText(/2 owners of keys used in the last 90 days/),
    ).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === "POST"),
    ).toBe(false);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send notice" }),
    );
    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([, init]) => init?.method === "POST",
      );
      expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({ stage: "t0" });
    });
    expect(await screen.findByText(/going out to 2 key owners/)).toBeTruthy();
  });

  it("keeps the dialog open with the server's reason when a send is refused", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json(
            { error: "This notice already went out in the last 7 days." },
            409,
          )
        : json(overview()),
    );
    render(<ApiKeyVersionsManager />);
    await screen.findByText("Release notice");
    fireEvent.click(sendButtons()[0]);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send notice" }),
    );
    expect(await within(dialog).findByText(/already went out/)).toBeTruthy();
  });

  it("offers no send before the release sets a sunset date", async () => {
    stubFetch(overview({ sunset: null }));
    render(<ApiKeyVersionsManager />);
    expect(await screen.findByText(/No sunset date yet/)).toBeTruthy();
    for (const button of sendButtons()) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("offers no send on a deployment that cannot email", async () => {
    stubFetch(overview({ emailConfigured: false }));
    render(<ApiKeyVersionsManager />);
    expect(await screen.findByText(/no mail server configured/)).toBeTruthy();
    for (const button of sendButtons()) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("shows when a stage last went out", async () => {
    stubFetch(
      overview({
        stages: V3_SUNSET_STAGES.map((s) => ({
          ...s,
          owners: 1,
          lastSentAt: s.id === "t0" ? "2027-01-02T10:00:00.000Z" : null,
        })),
      }),
    );
    render(<ApiKeyVersionsManager />);
    expect(await screen.findByText(/Last sent Jan/)).toBeTruthy();
    expect(screen.getAllByText(/Not sent yet/)).toHaveLength(3);
  });
});
