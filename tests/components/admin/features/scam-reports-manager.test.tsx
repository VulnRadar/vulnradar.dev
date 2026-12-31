// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "../../../_helpers/dom";
import { In } from "../../shared/_intl";
import { ScamReportsManager } from "@/components/admin/features/scam-reports-manager";
import { LOCALES } from "@/lib/i18n/config";
import type {
  ScamDecisionRow,
  ScamReportRow,
} from "@/lib/scanner/scam/reports";

const NOW = Date.now();
const days = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const REPORT: ScamReportRow = {
  id: 5,
  kind: "scam",
  link: "https://shop.example/a",
  site: "shop.example",
  type: "fake-shop",
  note: "<img src=x onerror=alert(1)> https://evil.example",
  fromOwner: true,
  count: 3,
  createdAt: days(2),
  target: { scope: "site", target: "shop.example" },
};
const DECISION: ScamDecisionRow = {
  id: 9,
  scope: "site",
  target: "old.example",
  verdict: "clear",
  reason: "Known shop.",
  decidedAt: days(181),
  decidedBy: null,
};
let reports: ScamReportRow[];
let decisions: ScamDecisionRow[];
let answer: () => Response;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method === "POST") return answer();
  const rows = url.includes("view=decisions") ? decisions : reports;
  return Response.json({ rows, total: rows.length, page: 1, limit: 25 });
});
const posts = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([url, init]) => [url, JSON.parse(String(init!.body))]);

const show = (locale: (typeof LOCALES)[number] = "en") =>
  render(
    <In locale={locale}>
      <ScamReportsManager />
    </In>,
  );
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const confirmIn = async (name: string) =>
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name,
    }),
  );

beforeEach(() => {
  reports = [REPORT];
  decisions = [DECISION];
  answer = () => Response.json({ success: true });
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("ScamReportsManager", () => {
  it("shows the link and the note as text, never as a link", async () => {
    const { container } = show();
    await screen.findByText(REPORT.link);
    screen.getByText(REPORT.note!);
    screen.getByText("From the site's owner");
    screen.getByText("3 reports");
    screen.getByText("Fake shop");
    screen.getByText("All of shop.example");
    expect(container.querySelector("a, img")).toBeNull();
  });

  it("asks before it confirms, with an optional reason", async () => {
    show();
    await screen.findByText(REPORT.link);
    click("Confirm as a scam");
    expect(posts()).toEqual([]);
    fireEvent.change(await screen.findByLabelText(/^Internal reason/), {
      target: { value: "Three victims." },
    });
    await confirmIn("Confirm as a scam");
    await screen.findByText("Confirmed as a scam.");
    expect(posts()).toEqual([
      [
        "/api/internal/admin/scam-reports",
        { action: "confirm", id: 5, reason: "Three victims." },
      ],
    ]);
  });

  it.each([
    ["Clear the site", { action: "clear", id: 5 }],
    ["Dismiss", { action: "dismiss", id: 5 }],
    ["Withdraw", { action: "withdraw", id: 9 }],
  ])("%s asks first too", async (name, sent) => {
    show();
    await screen.findByText(REPORT.link);
    await screen.findByText("All of old.example");
    click(name);
    expect(posts()).toEqual([]);
    await confirmIn(name);
    await waitFor(() => expect(posts().map(([, b]) => b)).toEqual([sent]));
  });

  it("says why when somebody else was first, and reads the list again", async () => {
    answer = () =>
      Response.json({ error: "x", refusal: "alreadyDecided" }, { status: 409 });
    show();
    await screen.findByText(REPORT.link);
    const before = fetchMock.mock.calls.length;
    click("Dismiss");
    await confirmIn("Dismiss");
    await screen.findByText(
      "Somebody else already decided this report. Nothing was changed.",
    );
    expect(fetchMock.mock.calls.length).toBe(before + 3);
  });

  it("only offers to dismiss where a decision would cover others", async () => {
    reports = [{ ...REPORT, target: "notOnePage" }];
    show();
    await screen.findByText(/It can only be dismissed\.$/);
    expect(screen.queryByRole("button", { name: /Confirm|Clear/ })).toBeNull();
    screen.getByRole("button", { name: "Dismiss" });
  });

  it("runs our check on the server and shows where the link goes", async () => {
    answer = () =>
      Response.json({
        verdict: "be-careful",
        reasons: [{ id: "noContact" }],
        notChecked: [],
        domain: "shop.example",
        chain: [{ address: "https://shop.example/a", status: 200 }],
        stopped: null,
        end: "https://shop.example/a",
      });
    show();
    await screen.findByText(REPORT.link);
    click("Check this link");
    await screen.findByText("Be careful with this link");
    screen.getByText("Where the link goes");
    expect(posts()).toEqual([
      ["/api/internal/admin/scam-reports/check", { id: 5 }],
    ]);
  });

  it("marks a clearing that ran out", async () => {
    show();
    await screen.findByText("Ran out");
    screen.getByText(/former staff$/);
  });

  it("says so when a list cannot be read, instead of calling it empty", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    show();
    await screen.findByText("Couldn't load this list");
    expect(screen.queryByText("No open reports")).toBeNull();
  });

  it("has words in every language", async () => {
    for (const locale of LOCALES) {
      const { container, unmount } = show(locale);
      await screen.findByText(REPORT.link);
      expect(container.textContent).not.toMatch(/scamReports\.|scamCheck\./);
      unmount();
    }
  });
});
