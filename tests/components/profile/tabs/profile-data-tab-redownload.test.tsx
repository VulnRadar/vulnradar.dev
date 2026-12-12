// @vitest-environment jsdom
/**
 * Re-downloading the last data export. GET /data-request returns the stored
 * file as the string that was saved, and the tab used to run JSON.stringify
 * over it again, so the file it saved was one quoted string literal holding
 * the export rather than the export.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";

vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
  clearAuthCache: vi.fn(),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ emailConfigured: true }),
}));
const downloads = vi.hoisted(() => ({ blobs: [] as Blob[] }));
vi.mock("@/lib/ui/download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ui/download")>()),
  downloadBlob: (blob: Blob) => {
    downloads.blobs.push(blob);
  },
}));

const { API } = await import("@/lib/config/client-constants");
const { ProfileDataTab } =
  await import("@/components/profile/tabs/profile-data-tab");

const mockFetch = vi.fn();

function renderTab() {
  render(
    <Intl>
      <ProfileDataTab
        user={{
          userId: 7,
          email: "a@example.com",
          name: null,
          hasPassword: true,
        }}
        loading={false}
        error={null}
        success={null}
        setError={() => undefined}
        setSuccess={() => undefined}
        onTabChange={() => undefined}
        pendingChanges={{}}
        setPendingChanges={() => undefined}
        preloadedDataReqInfo={{
          hasData: true,
          canDownloadNew: true,
          lastDownloadAt: "2026-11-01T00:00:00.000Z",
        }}
      />
    </Intl>,
  );
}

beforeEach(() => {
  downloads.blobs = [];
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("re-downloading the stored export", () => {
  it("saves the stored file exactly as the route returned it", async () => {
    const stored = JSON.stringify({ user: { id: 7 }, scans: [] }, null, 2);
    mockFetch.mockImplementation(async (url: string) => {
      if (url === API.DATA_REQUEST) {
        return new Response(JSON.stringify({ hasData: true, data: stored }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 404 });
    });
    renderTab();

    fireEvent.click(screen.getByRole("button", { name: /Re-download/ }));
    await waitFor(() => expect(downloads.blobs).toHaveLength(1));

    const saved = await downloads.blobs[0].text();
    expect(saved).toBe(stored);
    expect(JSON.parse(saved)).toEqual({ user: { id: 7 }, scans: [] });
  });
});
