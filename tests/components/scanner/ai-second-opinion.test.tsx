// @vitest-environment jsdom
/**
 * The AI second opinion on a finding: the verdict on its 0 to 100 scale, its
 * reasons as text with their evidence refs, who said it and when, and the two
 * actions. Disagree writes the person's call to triage through the feedback
 * route, and the direction that takes a finding out of the grade asks first.
 */
import { useState, type ComponentProps, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { AiSecondOpinion } from "@/components/scanner/ai-second-opinion";
import type { SavedVerdictRow } from "@/components/scanner/use-saved-verdict";
import { VERDICT_BANDS, verdictScale } from "@/lib/ai/verdict-scale";
import { API } from "@/lib/config/client-constants";
import { getMessages } from "@/lib/i18n/messages";
import { DISAGREE_NOTE } from "@/lib/scanner/feedback-source";
import type { Vulnerability } from "@/lib/scanner/types";
import { formatDateTime } from "@/lib/ui/format-date";

const MESSAGES = await getMessages("en");

const fetchMock =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const CHECKED_AT = "2026-12-08T09:41:00.000Z";

function issue(over: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id: "f1",
    title: "No CSP",
    severity: "medium",
    category: "headers",
    description: "",
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    aiVerdict: "confirmed",
    aiConfidence: 88,
    aiReason: "The header is absent on a fresh request.",
    aiChecks: [
      {
        text: "A fresh request also came back with no policy.",
        evidence: { kind: "probe", ref: "headers" },
      },
      { text: "The server is nginx straight from origin." },
    ],
    aiModel: "test-model-1",
    aiCheckedAt: CHECKED_AT,
    ...over,
  };
}

/**
 * The panel with the saved verdict IssueDetail hands it (useSavedVerdict),
 * already read: `initial` is what the read found.
 */
function Panel({
  initial = null,
  ...props
}: Omit<ComponentProps<typeof AiSecondOpinion>, "saved"> & {
  initial?: SavedVerdictRow | null;
}) {
  const [row, setRow] = useState(initial);
  return (
    <AiSecondOpinion
      {...props}
      saved={{ row, loaded: true, loadFailed: false, setRow }}
    />
  );
}

function mount(ui: ReactElement) {
  return render(
    <NextIntlClientProvider
      {...({
        locale: "en",
        messages: MESSAGES,
        timeZone: "UTC",
      } as unknown as ComponentProps<typeof NextIntlClientProvider>)}
    >
      {ui}
    </NextIntlClientProvider>,
  );
}

const OWNER = {
  findingUrl: "https://example.com/",
  scanHistoryId: "scan-1",
} as const;

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const body = (call: number) =>
  JSON.parse(String(fetchMock.mock.calls[call][1]?.body));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the verdict on its scale", () => {
  it.each([
    [{ aiVerdict: "confirmed", aiConfidence: 88 }, "Likely real", "88"],
    [
      { aiVerdict: "possible_fp", aiConfidence: 82 },
      "Likely false positive",
      "18",
    ],
    [{ aiVerdict: "uncertain", aiConfidence: 65 }, "Needs a human", "50"],
  ] as const)("%j reads %s at %s / 100", (over, label, score) => {
    const { container } = mount(<Panel issue={issue(over)} />);
    expect(container.textContent).toContain(`${score} / 100`);
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  });

  it("draws the three band names from the one scale the verifier uses", () => {
    const { container } = mount(<Panel issue={issue()} />);
    for (const { label } of VERDICT_BANDS) {
      expect(container.textContent).toContain(label);
    }
    const { score } = verdictScale("confirmed", 88);
    expect(container.textContent).toContain(`${score} / 100`);
  });

  it("is tagged as not the scanner and says it can move the shown confidence but never the grade", () => {
    const { container } = mount(<Panel issue={issue()} />);
    expect(container.textContent).toContain("Not the scanner");
    expect(container.textContent).toContain(
      "can move the confidence shown for this finding",
    );
    expect(container.textContent).toContain("but never the grade");
    expect(container.textContent).not.toContain("never changes the scanner");
  });

  it("draws nothing for a finding the AI has not judged", () => {
    const { container } = mount(
      <Panel issue={issue({ aiVerdict: undefined })} />,
    );
    expect(container.textContent).toBe("");
  });
});

describe("the reasons", () => {
  it("numbers them and prints each evidence ref as text, only where there is one", () => {
    const { container } = mount(<Panel issue={issue()} />);
    const items = container.querySelectorAll("ol > li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("1");
    expect(items[0].textContent).toContain(
      "A fresh request also came back with no policy.",
    );
    expect(items[0].textContent).toContain("probe, headers");
    expect(items[1].textContent).not.toContain(",");
  });

  it("prints markup in a reason or a ref as characters", () => {
    const { container } = mount(
      <Panel
        issue={issue({
          aiReason: "Saw <script>alert(1)</script>",
          aiChecks: [
            {
              text: "Body held <b>bold</b>",
              evidence: { kind: "body", ref: "<img src=x>" },
            },
          ],
        })}
      />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
    expect(container.textContent).toContain("body, <img src=x>");
  });

  it("names the model and the time the verdict was given", () => {
    const { container } = mount(<Panel issue={issue()} />);
    expect(container.textContent).toContain(
      `test-model-1, ${formatDateTime(CHECKED_AT)}`,
    );
  });
});

describe("Re-run and Disagree", () => {
  it("are absent where the viewer is not the owner of the scan", () => {
    mount(<Panel issue={issue()} />);
    expect(screen.queryByRole("button", { name: "Re-run" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Disagree" })).toBeNull();
  });

  it("re-runs one finding through the verify route and shows the new verdict", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        findings: [
          issue({ aiVerdict: "possible_fp", aiConfidence: 90, aiChecks: [] }),
        ],
      }),
    );
    mount(<Panel issue={issue()} {...OWNER} />);
    fireEvent.click(button("Re-run"));
    await waitFor(() =>
      expect(
        screen.getAllByText("Likely false positive").length,
      ).toBeGreaterThan(0),
    );
    expect(fetchMock.mock.calls[0][0]).toBe(API.SCAN_VERIFY);
    expect(body(0)).toEqual({ scanId: "scan-1", findingId: "f1" });
  });

  it("says so when a re-run fails, and keeps the old verdict", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "no" }, 500));
    mount(<Panel issue={issue()} {...OWNER} />);
    fireEvent.click(button("Re-run"));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getAllByText("Likely real").length).toBeGreaterThan(0);
  });

  it("records a confirmed verdict at once when the person disagrees with Likely false positive", async () => {
    fetchMock.mockResolvedValueOnce(json({ ok: true }));
    const onVerdictChanged = vi.fn();
    mount(
      <Panel
        issue={issue({ aiVerdict: "possible_fp", aiConfidence: 90 })}
        {...OWNER}
        onVerdictChanged={onVerdictChanged}
      />,
    );
    fireEvent.click(button("Disagree"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe(API.SCAN_FEEDBACK);
    expect(body(0)).toMatchObject({
      findingId: "f1",
      findingUrl: OWNER.findingUrl,
      scanHistoryId: "scan-1",
      verdict: "confirmed",
      notes: DISAGREE_NOTE,
    });
    expect(DISAGREE_NOTE).toBe("Disagreed with the AI second opinion");
    expect(
      await screen.findByText("Recorded in triage as confirmed."),
    ).toBeTruthy();
    expect(button("Disagreed").getAttribute("aria-pressed")).toBe("true");
    expect(onVerdictChanged).toHaveBeenCalledTimes(1);
  });

  it("asks before recording a false positive against Likely real, because that takes the finding out of the grade", async () => {
    fetchMock.mockResolvedValueOnce(json({ ok: true }));
    mount(<Panel issue={issue()} {...OWNER} />);
    fireEvent.click(button("Disagree"));
    expect(
      await screen.findByText("Mark this finding a false positive?"),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(button("Mark false positive"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(body(0)).toMatchObject({
      verdict: "false_positive",
      notes: DISAGREE_NOTE,
    });
    expect(
      await screen.findByText("Recorded in triage as a false positive."),
    ).toBeTruthy();
  });

  it("records nothing when the confirmation is cancelled", async () => {
    mount(<Panel issue={issue()} {...OWNER} />);
    fireEvent.click(button("Disagree"));
    await screen.findByText("Mark this finding a false positive?");
    fireEvent.click(button("Cancel"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(button("Disagree").getAttribute("aria-pressed")).toBe("false");
  });

  it("has nothing to disagree with when the verdict is Needs a human", () => {
    mount(
      <Panel
        issue={issue({ aiVerdict: "uncertain", aiConfidence: 65 })}
        {...OWNER}
      />,
    );
    expect(screen.queryByRole("button", { name: "Disagree" })).toBeNull();
    expect(button("Re-run")).toBeTruthy();
  });

  it("offers Undo after a Disagree, removes that verdict, and gives the button back", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json({ ok: true, removed: true }));
    const onVerdictChanged = vi.fn();
    mount(
      <Panel
        issue={issue({ aiVerdict: "possible_fp", aiConfidence: 90 })}
        {...OWNER}
        onVerdictChanged={onVerdictChanged}
      />,
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    fireEvent.click(button("Disagree"));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    await waitFor(() =>
      expect(button("Disagree").getAttribute("aria-pressed")).toBe("false"),
    );
    const [url, init] = fetchMock.mock.calls[1];
    expect(init?.method).toBe("DELETE");
    const sent = new URL(url, "http://localhost");
    expect(sent.pathname).toBe(API.SCAN_FEEDBACK);
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      findingId: "f1",
      url: OWNER.findingUrl,
      scanHistoryId: "scan-1",
    });
    expect(button("Disagree").hasAttribute("disabled")).toBe(false);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.queryByText("Recorded in triage as confirmed.")).toBeNull();
    expect(onVerdictChanged).toHaveBeenCalledTimes(2);
  });

  it("keeps the Disagree and says so when Undo fails", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(json({ error: "no" }, 500));
    mount(
      <Panel
        issue={issue({ aiVerdict: "possible_fp", aiConfidence: 90 })}
        {...OWNER}
      />,
    );
    fireEvent.click(button("Disagree"));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    expect(
      await screen.findByText("Could not undo that. Try again."),
    ).toBeTruthy();
    expect(button("Disagreed").getAttribute("aria-pressed")).toBe("true");
    expect(button("Undo")).toBeTruthy();
  });

  it("shows a Disagree saved on an earlier visit as pressed, with Undo", () => {
    mount(
      <Panel
        issue={issue({ aiVerdict: "possible_fp", aiConfidence: 90 })}
        {...OWNER}
        initial={{
          verdict: "confirmed",
          notes: DISAGREE_NOTE,
          source: "human",
        }}
      />,
    );
    expect(button("Disagreed").getAttribute("aria-pressed")).toBe("true");
    expect(button("Undo")).toBeTruthy();
    expect(screen.getByText("Recorded in triage as confirmed.")).toBeTruthy();
  });

  it.each([
    [
      "a person's own mark",
      { verdict: "confirmed", notes: null, source: "human" },
    ],
    [
      "an AI verifier row",
      { verdict: "confirmed", notes: DISAGREE_NOTE, source: "ai" },
    ],
  ] as const)("does not read %s as a Disagree", (_label, initial) => {
    mount(
      <Panel
        issue={issue({ aiVerdict: "possible_fp", aiConfidence: 90 })}
        {...OWNER}
        initial={initial}
      />,
    );
    expect(button("Disagree").getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  // The saved verdict outlives a new AI opinion, so the way to take it back
  // has to as well, even when the new opinion has nothing to disagree with.
  it("keeps Undo after a Re-run while the Disagree verdict still exists", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        findings: [issue({ aiVerdict: "uncertain", aiConfidence: 65 })],
      }),
    );
    mount(
      <Panel
        issue={issue({ aiVerdict: "possible_fp", aiConfidence: 90 })}
        {...OWNER}
        initial={{
          verdict: "confirmed",
          notes: DISAGREE_NOTE,
          source: "human",
        }}
      />,
    );
    fireEvent.click(button("Re-run"));
    await waitFor(() =>
      expect(screen.getAllByText("Needs a human").length).toBeGreaterThan(1),
    );
    expect(button("Disagreed").getAttribute("aria-pressed")).toBe("true");
    expect(button("Undo")).toBeTruthy();
  });
});
