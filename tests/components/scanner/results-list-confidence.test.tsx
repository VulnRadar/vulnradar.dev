// @vitest-environment jsdom
/**
 * The findings list's confidence filter and sort: they live in the URL (?fconf=
 * and ?fsort=confidence), so a filtered view is linkable and survives Back, the
 * severity counts keep counting the whole scan, and a row carries a label only
 * when the finding is not high confidence.
 */
import type { ComponentProps, ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { getMessages } from "@/lib/i18n/messages";
import { CONFIDENCE_THRESHOLDS } from "@/lib/scanner/confidence";
import type { Vulnerability } from "@/lib/scanner/types";

vi.mock("@/components/scanner/use-teammates", () => ({
  useTeammates: () => [],
}));

const { ResultsList } = await import("@/components/scanner/results-list");
const MESSAGES = await getMessages("en");

const HIGH = CONFIDENCE_THRESHOLDS.high + 10;
const MEDIUM = CONFIDENCE_THRESHOLDS.medium + 5;
const LOW = CONFIDENCE_THRESHOLDS.medium - 20;

function finding(id: string, over: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id,
    title: `Title of ${id}`,
    severity: "medium",
    category: "headers",
    description: `About ${id}`,
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    ...over,
  };
}

const MIXED = [
  finding("sure", { confidence: HIGH }),
  finding("maybe", { confidence: MEDIUM }),
  finding("guess", { confidence: LOW }),
];

async function mount(ui: ReactElement) {
  await act(async () => {
    render(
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
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const list = (findings: Vulnerability[]) => (
  <ResultsList findings={findings} onSelectIssue={() => {}} />
);

const param = (name: string) =>
  new URLSearchParams(window.location.search).get(name);

const rowIds = () =>
  [...document.querySelectorAll("[data-finding-id]")].map((el) =>
    el.getAttribute("data-finding-id"),
  );

const chip = (name: string | RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 404 })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  act(() => window.history.replaceState({}, "", "/history"));
});

describe("the confidence filter", () => {
  it("is absent when every finding is high confidence, so the common case stays quiet", async () => {
    await mount(list([finding("a", { confidence: HIGH }), finding("b")]));
    expect(screen.queryByRole("group", { name: "Confidence" })).toBeNull();
    expect(screen.queryByText("Medium confidence")).toBeNull();
    expect(screen.queryByText("Low confidence")).toBeNull();
  });

  it("narrows to high confidence only and writes ?fconf=high", async () => {
    await mount(list(MIXED));
    expect(rowIds()).toHaveLength(3);
    act(() => {
      fireEvent.click(chip(/^High only/));
    });
    expect(param("fconf")).toBe("high");
    expect(rowIds()).toEqual(["sure"]);
    expect(chip(/^High only/).getAttribute("aria-pressed")).toBe("true");
  });

  it("narrows to medium and up, and All takes the param back out of the URL", async () => {
    await mount(list(MIXED));
    act(() => {
      fireEvent.click(chip(/^Medium and up/));
    });
    expect(param("fconf")).toBe("medium");
    expect(rowIds().sort()).toEqual(["maybe", "sure"]);
    act(() => {
      fireEvent.click(chip("All"));
    });
    expect(window.location.search).not.toContain("fconf");
    expect(rowIds()).toHaveLength(3);
  });

  it("reads a linked view: ?fconf= is applied on first render", async () => {
    window.history.replaceState({}, "", "/history?fconf=high");
    await mount(list(MIXED));
    expect(rowIds()).toEqual(["sure"]);
    expect(chip(/^High only/).getAttribute("aria-pressed")).toBe("true");
  });

  it("treats a hand-edited value as no filter", async () => {
    window.history.replaceState({}, "", "/history?fconf=everything");
    await mount(list(MIXED));
    expect(rowIds()).toHaveLength(3);
  });

  it("leaves the severity counts counting the whole scan", async () => {
    await mount(list(MIXED));
    const counts = () =>
      screen
        .getAllByRole("button", { pressed: true })
        .filter((b) => (b.textContent ?? "").endsWith("Medium"))
        .map((b) => b.textContent);
    const before = counts();
    expect(before).toEqual(["3Medium"]);
    act(() => {
      fireEvent.click(chip(/^High only/));
    });
    expect(counts()).toEqual(before);
  });

  it("offers Reset filters when the filter hides every finding, and that clears it", async () => {
    window.history.replaceState({}, "", "/history?fconf=high");
    await mount(
      list([
        finding("a", { confidence: MEDIUM }),
        finding("b", { confidence: LOW }),
      ]),
    );
    expect(rowIds()).toEqual([]);
    act(() => {
      fireEvent.click(chip("Reset filters"));
    });
    expect(window.location.search).not.toContain("fconf");
    expect(rowIds().sort()).toEqual(["a", "b"]);
  });
});

describe("the confidence sort", () => {
  it("writes ?fsort=confidence and puts the surest finding first in a flat list", async () => {
    window.history.replaceState({}, "", "/history?fgroup=flat");
    await mount(
      list([
        finding("guess", { confidence: LOW }),
        finding("sure", { confidence: HIGH }),
        finding("maybe", { confidence: MEDIUM }),
      ]),
    );
    act(() => {
      fireEvent.click(chip("Most confident first"));
    });
    expect(param("fsort")).toBe("confidence");
    expect(rowIds()).toEqual(["sure", "maybe", "guess"]);
    expect(chip("Most confident first").getAttribute("aria-pressed")).toBe(
      "true",
    );
    act(() => {
      fireEvent.click(chip("Most confident first"));
    });
    expect(window.location.search).not.toContain("fsort");
  });

  it("orders the whole list, not each severity group, in the default grouped view", async () => {
    window.history.replaceState({}, "", "/history?fsort=confidence");
    await mount(
      list([
        finding("unsure-critical", { severity: "critical", confidence: LOW }),
        finding("sure-low", { severity: "low", confidence: HIGH }),
      ]),
    );
    expect(rowIds()).toEqual(["sure-low", "unsure-critical"]);
  });

  it("survives Back to the list: the order is read from the URL on mount", async () => {
    window.history.replaceState(
      {},
      "",
      "/history?fgroup=flat&fsort=confidence",
    );
    await mount(
      list([
        finding("guess", { confidence: LOW }),
        finding("sure", { confidence: HIGH }),
      ]),
    );
    expect(rowIds()).toEqual(["sure", "guess"]);
  });
});

describe("a row's confidence label", () => {
  it("shows Medium confidence and Low confidence rows, and nothing on a high one", async () => {
    await mount(list(MIXED));
    const rowText = (id: string) =>
      document.querySelector(`[data-finding-id="${id}"]`)?.textContent ?? "";
    expect(rowText("sure")).not.toContain("confidence");
    expect(rowText("maybe")).toContain("Medium confidence");
    expect(rowText("guess")).toContain("Low confidence");
  });
});
