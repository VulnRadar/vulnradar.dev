// @vitest-environment jsdom
/**
 * bug-ui-user-14: the portfolio page owns the error and success banners and
 * DomainsSection raises them. The add path never cleared either one and the
 * page never timed them out (the profile page does), so a failed add followed
 * by a good one left a red and a green banner stacked, permanently.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";

// The section words a refused add from the status, never the server's English
// sentence, so the banner carries the catalog's reason for a 400.
const REFUSED = CATALOG.en.profileDeveloper.reason.invalid;

vi.mock("@/components/scanner/header", () => ({ Header: () => null }));
vi.mock("@/components/scanner/footer", () => ({ AppFooter: () => null }));
vi.mock("@/components/history/history-view-tabs", () => ({
  HistoryViewTabs: () => null,
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 7 } }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({
    loaded: true,
    featureDomainVerification: true,
    featureTeams: false,
  }),
}));

import AttackSurfacePage from "@/app/attack-surface/page";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  // Only the timers the banners use. Faking the rest would stall the DOM
  // helpers, so this suite flushes by advancing the clock instead of waitFor.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("attack surface banners", () => {
  it("a failed add then a success leaves only the success banner, and it times out", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return json(200, { domains: [] });
      return fetchMock.mock.calls.filter(([, i]) => i?.method === "POST")
        .length === 1
        ? json(400, { error: "That is not a domain." })
        : json(201, {
            id: 1,
            domain: "example.com",
            user_id: 7,
            status: "pending",
            verificationRecordName: "_vulnradar.example.com",
            verificationRecordValue: "token",
          });
    });
    render(
      <Intl>
        <AttackSurfacePage />
      </Intl>,
    );
    await flush();

    fireEvent.change(screen.getByLabelText("Domain"), {
      target: { value: "nope" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add domain/ }));
    await flush();
    expect(document.body.textContent).toContain(REFUSED);

    fireEvent.change(screen.getByLabelText("Domain"), {
      target: { value: "example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add domain/ }));
    await flush();

    expect(document.body.textContent).toContain("Domain added.");
    expect(document.body.textContent).not.toContain(REFUSED);

    await flush(5000);
    expect(document.body.textContent).not.toContain("Domain added.");
  });

  it("an error banner clears itself after eight seconds", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? json(400, { error: "That is not a domain." })
        : json(200, { domains: [] }),
    );
    render(
      <Intl>
        <AttackSurfacePage />
      </Intl>,
    );
    await flush();

    fireEvent.change(screen.getByLabelText("Domain"), {
      target: { value: "nope" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add domain/ }));
    await flush();
    expect(document.body.textContent).toContain(REFUSED);

    await flush(7999);
    expect(document.body.textContent).toContain(REFUSED);
    await flush(1);
    expect(document.body.textContent).not.toContain(REFUSED);
  });
});
