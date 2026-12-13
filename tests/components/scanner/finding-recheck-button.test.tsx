// @vitest-environment jsdom
/**
 * "Re-check this finding" on the finding detail.
 *
 * The route decides who may ask and what "gone" means; these pin what the
 * person sees: the control exists only where the triage cards do, a gone
 * answer says so and moves the triage badge, a present answer changes
 * nothing, and the result is announced through a live region that was already
 * on the page.
 */
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render as baseRender,
  screen,
  waitFor,
} from "@testing-library/react";
import "../../_helpers/dom";
import { FindingRecheckButton } from "@/components/scanner/finding-recheck-button";
import { IssueDetail } from "@/components/scanner/issue-detail";
import { API } from "@/lib/config/client-constants";
import type { Vulnerability } from "@/lib/scanner/types";
import { Intl } from "../../_helpers/intl";
const render = (
  ui: Parameters<typeof baseRender>[0],
  options?: Parameters<typeof baseRender>[1],
) => baseRender(ui, { wrapper: Intl, ...options });

const fetchMock =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

const CHECKED_AT = "2026-12-09T08:07:00.000Z";

function show(props: Partial<Parameters<typeof FindingRecheckButton>[0]> = {}) {
  const onFixed = vi.fn();
  render(
    <FindingRecheckButton
      findingId="f1"
      findingUrl="https://www.example.com/"
      scanId={42}
      alreadyFixed={false}
      onFixed={onFixed}
      {...props}
    />,
  );
  return { onFixed };
}

const recheckButton = () =>
  screen.queryByRole("button", { name: /re-check this finding/i });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("FindingRecheckButton", () => {
  it("posts the scan and the finding to the re-check route", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ stillPresent: true, checkedAt: CHECKED_AT }),
    );
    show();
    fireEvent.click(recheckButton()!);

    await screen.findByText(/still present as of/i);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API.SCAN_FINDING_RECHECK);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      scanId: 42,
      findingId: "f1",
    });
  });

  it("says the finding is fixed, names the host and tells the parent", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ stillPresent: false, checkedAt: CHECKED_AT }),
    );
    const { onFixed } = show();
    fireEvent.click(recheckButton()!);

    await screen.findByText(
      "Fixed. This check no longer finds it on example.com. Marked as fixed.",
    );
    expect(
      screen.getByText(/run a full scan to update the grade/i),
    ).toBeTruthy();
    expect(onFixed).toHaveBeenCalledTimes(1);
    // The finding is fixed now, so there is nothing left to re-check.
    expect(recheckButton()).toBeNull();
  });

  it("leaves a finding that is still there alone and keeps the button", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ stillPresent: true, checkedAt: CHECKED_AT }),
    );
    const { onFixed } = show();
    fireEvent.click(recheckButton()!);

    await screen.findByText(/still present as of/i);
    expect(onFixed).not.toHaveBeenCalled();
    expect(recheckButton()).toBeTruthy();
  });

  it("says a 429 in the reader's language rather than the limiter's English", async () => {
    const message =
      "You have used today's 20 re-checks. Run a full scan, or re-check again tomorrow.";
    fetchMock.mockResolvedValueOnce(
      json({ error: message, code: "RATE_LIMITED" }, 429),
    );
    const { onFixed } = show();
    fireEvent.click(recheckButton()!);

    // A code with a sentence of its own is worded from the catalog.
    await screen.findByText(CATALOG.en.errors.api.RATE_LIMITED);
    expect(screen.queryByText(message)).toBeNull();
    expect(onFixed).not.toHaveBeenCalled();
    expect(recheckButton()).toBeTruthy();
  });

  it("falls back to a plain message when the request fails outright", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("network"));
    show();
    fireEvent.click(recheckButton()!);

    await screen.findByText(/could not be completed/i);
  });

  it("shows progress inside the button and disables it while running", async () => {
    let resolve!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    show();
    fireEvent.click(recheckButton()!);

    const busy = await screen.findByRole("button", { name: /re-checking/i });
    expect(busy.hasAttribute("disabled")).toBe(true);
    expect(busy.getAttribute("aria-busy")).toBe("true");

    resolve(json({ stillPresent: true, checkedAt: CHECKED_AT }));
    await waitFor(() => expect(recheckButton()).toBeTruthy());
  });

  it("announces the result in a polite live region that was already mounted", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ stillPresent: false, checkedAt: CHECKED_AT }),
    );
    show();
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");

    fireEvent.click(recheckButton()!);
    await waitFor(() => expect(screen.getByRole("status")).toBe(region));
    await waitFor(() => expect(region.textContent).toMatch(/^Fixed\./));
  });

  it("shows each state as an alert of its own tone, in the one status region", async () => {
    let resolve!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    show();
    const region = screen.getByRole("status");
    expect(region.className).toContain("empty:hidden");
    expect(recheckButton()!.hasAttribute("data-primary-action")).toBe(true);

    fireEvent.click(recheckButton()!);
    await screen.findByText("Running this check again on the live site.");
    expect(region.querySelector("[role=alert]")).toBeNull();

    resolve(json({ stillPresent: true, checkedAt: CHECKED_AT }));
    await screen.findByText(/still present as of/i);
    expect(region.textContent).toContain("CDN may still be serving");
    expect(screen.getByRole("status")).toBe(region);
  });

  it("renders nothing for a finding already marked fixed", () => {
    show({ alreadyFixed: true });
    expect(recheckButton()).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

const ISSUE = {
  id: "headers-x-frame-options-missing",
  severity: "medium",
  title: "Missing X-Frame-Options",
  category: "headers",
  explanation: "e",
  riskImpact: "r",
  fixSteps: [],
  codeExamples: [],
  evidence: "",
} as unknown as Vulnerability;

function mockPassiveFetches() {
  // FindingFeedback and RemediationControl read on mount; the teammates hook
  // reads too. The route writes the fixed row, so once it has answered the
  // remediation read returns it, which is what the remounted card shows.
  let rechecked = false;
  fetchMock.mockImplementation(async (url) => {
    if (url === API.SCAN_FINDING_RECHECK) {
      rechecked = true;
      return json({ stillPresent: false, checkedAt: CHECKED_AT });
    }
    if (rechecked && String(url).startsWith(API.SCAN_REMEDIATION))
      return json({
        remediation: [
          { status: "fixed", note: null, assignee: null, due_at: null },
        ],
      });
    return json({});
  });
}

describe("IssueDetail wiring", () => {
  it("shows the control only where the triage cards are, with a scan id", async () => {
    mockPassiveFetches();
    const { rerender } = render(
      <IssueDetail
        issue={ISSUE}
        onBack={() => {}}
        findingUrl="https://example.com/"
        scanHistoryId={7}
      />,
    );
    await screen.findByRole("button", { name: /re-check this finding/i });

    rerender(<IssueDetail issue={ISSUE} onBack={() => {}} />);
    expect(recheckButton()).toBeNull();

    rerender(
      <IssueDetail
        issue={ISSUE}
        onBack={() => {}}
        findingUrl="https://example.com/"
        scanHistoryId={null}
      />,
    );
    expect(recheckButton()).toBeNull();
  });

  it("shows it to a write teammate without the triage cards, and to nobody else", async () => {
    mockPassiveFetches();
    const { rerender } = render(
      <IssueDetail
        issue={ISSUE}
        onBack={() => {}}
        recheckUrl="https://example.com/"
        scanHistoryId={7}
      />,
    );
    await screen.findByRole("button", { name: /re-check this finding/i });
    expect(fetchMock.mock.calls.map(([u]) => String(u))).not.toContainEqual(
      expect.stringContaining(API.SCAN_REMEDIATION),
    );

    // A read-only teammate and a share-link viewer are handed no URL at all.
    rerender(<IssueDetail issue={ISSUE} onBack={() => {}} scanHistoryId={7} />);
    expect(recheckButton()).toBeNull();
  });

  it("moves the triage badge to Fixed in place when the finding is gone", async () => {
    mockPassiveFetches();
    const onRemediationChanged = vi.fn();
    render(
      <IssueDetail
        issue={ISSUE}
        onBack={() => {}}
        findingUrl="https://example.com/"
        scanHistoryId={7}
        onRemediationChanged={onRemediationChanged}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /re-check this finding/i }),
    );

    await screen.findByText(/no longer finds it on example\.com/i);
    expect(onRemediationChanged).toHaveBeenCalledWith(ISSUE.id, {
      status: "fixed",
    });
    // The triage card remounts and reads the saved row, so the pressed state
    // arrives after the button itself does.
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Fixed" })
          .getAttribute("aria-pressed"),
      ).toBe("true"),
    );
  });
});
