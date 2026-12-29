// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import React, { type ComponentProps } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";
import { getMessages } from "@/lib/i18n/messages";
import {
  SCAN_PRIVACY_NOTICE,
  ScanPrivacyNotice,
} from "@/components/dashboard/scan-privacy-notice";

const env = vi.hoisted(() => ({ me: null as unknown, refresh: vi.fn() }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: env.me }),
  refreshAuthCache: env.refresh,
}));

const TITLE = "Your new scans are public";
let ok = true;
const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok }));

function account(scansPrivateByDefault: boolean, seen = false) {
  return {
    userId: 1,
    scansPrivateByDefault,
    uiState: { tourHints: seen ? { [SCAN_PRIVACY_NOTICE]: true } : {} },
  };
}

async function view() {
  const props = {
    locale: "en",
    messages: await getMessages("en"),
    timeZone: "UTC",
  } as unknown as ComponentProps<typeof NextIntlClientProvider>;
  return render(
    <NextIntlClientProvider {...props}>
      <ScanPrivacyNotice />
    </NextIntlClientProvider>,
  );
}

const sent = () =>
  fetchMock.mock.calls.map(([url, init]) => [
    init.method,
    url,
    JSON.parse(String(init.body)),
  ]);
const SEEN = ["PATCH", API.ACCOUNT_UI_STATE, { tourHint: SCAN_PRIVACY_NOTICE }];

describe("the scan privacy notice", () => {
  beforeEach(() => {
    ok = true;
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    env.me = account(false);
  });

  it("is not shown to an account that is private or has seen it", async () => {
    env.me = account(true);
    const first = await view();
    expect(screen.queryByText(TITLE)).toBeNull();
    first.unmount();
    env.me = account(false, true);
    await view();
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it("makes new scans private and does not come back", async () => {
    await view();
    fireEvent.click(
      screen.getByRole("button", { name: "Keep new scans private" }),
    );
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()).toEqual([
      ["PUT", API.ACCOUNT_PRIVACY, { scansPrivateByDefault: true }],
      SEEN,
    ]);
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it("changes nothing but the seen mark when it is dismissed", async () => {
    await view();
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    await waitFor(() => expect(sent()).toEqual([SEEN]));
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it("stays and says so when the change did not save", async () => {
    ok = false;
    await view();
    fireEvent.click(
      screen.getByRole("button", { name: "Keep new scans private" }),
    );
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(sent()).toHaveLength(1);
  });
});
