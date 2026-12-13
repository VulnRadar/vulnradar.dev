// @vitest-environment jsdom
/**
 * "Mark this result" and the AI second opinion show the same saved verdict.
 * Each used to keep its own copy, so a Disagree came back unpressed after a
 * reload, and a Disagree, an Undo or a mark in one panel left the other
 * showing the old state until the page was reloaded. IssueDetail now reads
 * the verdict once and hands it to both.
 */
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { IssueDetail } from "@/components/scanner/issue-detail";
import { API } from "@/lib/config/client-constants";
import { getMessages } from "@/lib/i18n/messages";
import { DISAGREE_NOTE } from "@/lib/scanner/feedback-source";
import type { Vulnerability } from "@/lib/scanner/types";

const MESSAGES = await getMessages("en");

const fetchMock =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const ISSUE = {
  id: "f1",
  severity: "medium",
  title: "No CSP",
  category: "headers",
  description: "",
  evidence: "",
  riskImpact: "r",
  explanation: "e",
  fixSteps: [],
  codeExamples: [],
  aiVerdict: "possible_fp",
  aiConfidence: 90,
  aiReason: "The header is set on a fresh request.",
} as unknown as Vulnerability;

const isFeedbackRead = (url: string, init?: RequestInit) =>
  url.startsWith(`${API.SCAN_FEEDBACK}?`) && (init?.method ?? "GET") === "GET";

/** Answers the feedback read with `saved`, every write with ok, and the other cards' reads with nothing. */
function serve(saved: unknown[] = []) {
  fetchMock.mockImplementation(async (url, init) => {
    if (isFeedbackRead(String(url), init)) return json({ feedback: saved });
    if (String(url).startsWith(API.SCAN_FEEDBACK)) return json({ ok: true });
    return json({});
  });
}

function show() {
  render(
    <NextIntlClientProvider
      {...({
        locale: "en",
        messages: MESSAGES,
        timeZone: "UTC",
      } as unknown as ComponentProps<typeof NextIntlClientProvider>)}
    >
      <IssueDetail
        issue={ISSUE}
        onBack={() => {}}
        findingUrl="https://example.com/"
        scanHistoryId={7}
      />
    </NextIntlClientProvider>,
  );
}

const mark = () =>
  within(screen.getByRole("region", { name: "Mark this result" }));
const ai = () =>
  within(screen.getByRole("region", { name: "AI second opinion" }));

const pressed = (scope: ReturnType<typeof mark>) =>
  scope
    .getAllByRole("button")
    .filter((b) => b.getAttribute("aria-pressed") === "true")
    .map((b) => b.textContent);

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the saved verdict, shared by both panels", () => {
  it("is read once, and a Disagree from an earlier visit shows pressed with Undo", async () => {
    serve([
      {
        finding_id: "f1",
        verdict: "confirmed",
        notes: DISAGREE_NOTE,
        source: "human",
      },
    ]);
    show();

    await waitFor(() => expect(pressed(mark())).toEqual(["Confirmed"]));
    expect(
      ai()
        .getByRole("button", { name: "Disagreed" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(ai().getByRole("button", { name: "Undo" })).toBeTruthy();
    const reads = fetchMock.mock.calls.filter(([u, i]) =>
      isFeedbackRead(String(u), i),
    );
    expect(reads).toHaveLength(1);
  });

  it("shows a Disagree in Mark this result, and an Undo clears it there", async () => {
    serve();
    show();
    await screen.findByRole("region", { name: "Mark this result" });

    fireEvent.click(ai().getByRole("button", { name: "Disagree" }));
    await waitFor(() => expect(pressed(mark())).toEqual(["Confirmed"]));

    fireEvent.click(ai().getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(pressed(mark())).toEqual([]));
    expect(
      ai()
        .getByRole("button", { name: "Disagree" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("takes the Disagree and its Undo away when the person marks the result themselves", async () => {
    serve([
      {
        finding_id: "f1",
        verdict: "confirmed",
        notes: DISAGREE_NOTE,
        source: "human",
      },
    ]);
    show();
    await waitFor(() => expect(pressed(mark())).toEqual(["Confirmed"]));

    fireEvent.click(mark().getByRole("button", { name: "Not applicable" }));

    await waitFor(() => expect(pressed(mark())).toEqual(["Not applicable"]));
    expect(
      ai()
        .getByRole("button", { name: "Disagree" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    expect(ai().queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
