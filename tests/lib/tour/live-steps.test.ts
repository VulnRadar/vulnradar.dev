// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  liveSteps,
  nextLiveStep,
  pickTour,
  tourById,
  tourHasTarget,
} from "@/lib/tour/steps";

/**
 * What "on screen" means for a step, and how a step with no target is skipped.
 * jsdom has no layout, so a rect is faked for every element; the ones that
 * should count as hidden are given an empty one.
 */

function mount(anchors: string[], hidden: string[] = []) {
  document.body.innerHTML = anchors
    .map((a) => `<div data-tour="${a}"></div>`)
    .join("");
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const empty = hidden.includes(this.getAttribute("data-tour") ?? "");
      return { width: empty ? 0 : 100, height: empty ? 0 : 20 } as DOMRect;
    },
  );
}

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => vi.restoreAllMocks());

const compare = () => tourById("compare")!;

describe("nextLiveStep", () => {
  it("skips a step whose anchor is not on the page", () => {
    // compare: compareHosts, compareHostRow, comparePicker, compareDiff
    mount(["compare-hosts", "compare-picker", "compare-diff"]);
    expect(nextLiveStep(compare(), 0, 1)).toBe(2);
    expect(nextLiveStep(compare(), 2, 1)).toBe(3);
    expect(nextLiveStep(compare(), 3, 1)).toBe(-1);
  });

  it("walks back over the same gaps", () => {
    mount(["compare-hosts", "compare-diff"]);
    expect(nextLiveStep(compare(), 3, -1)).toBe(0);
    expect(nextLiveStep(compare(), 0, -1)).toBe(-1);
  });

  it("does not count an element with no box, such as the other copy of a nav", () => {
    mount(["compare-hosts", "compare-diff"], ["compare-diff"]);
    expect(nextLiveStep(compare(), 0, 1)).toBe(-1);
  });
});

describe("liveSteps", () => {
  it("lists the steps on screen, keeping the current one even if it just left", () => {
    mount(["compare-hosts", "compare-diff"]);
    expect(liveSteps(compare())).toEqual([0, 3]);
    expect(liveSteps(compare(), 1)).toEqual([0, 1, 3]);
  });
});

describe("pickTour", () => {
  it("picks by route alone when asked to", () => {
    expect(pickTour("/history", "", false, false)?.id).toBe("scan-result");
  });

  it("does not offer a tour whose every step would be skipped", () => {
    mount([]);
    expect(pickTour("/history", "", false, true)).toBeNull();
    expect(tourHasTarget(tourById("history")!)).toBe(false);
  });

  it("offers the tour that has something on the page", () => {
    mount(["history-tabs"]);
    expect(pickTour("/history", "", false, true)?.id).toBe("history");
  });

  it("prefers the scan result over the dashboard form when a result is showing", () => {
    mount(["scan-url-input", "scan-verdict", "finding-row"]);
    expect(pickTour("/dashboard", "", false, true)?.id).toBe("scan-result");
    mount(["scan-url-input", "scan-modes"]);
    expect(pickTour("/dashboard", "", false, true)?.id).toBe("dashboard");
  });

  it("keeps the admin tour from someone who is not staff", () => {
    mount(["admin-nav"]);
    expect(pickTour("/admin", "", false, true)).toBeNull();
    expect(pickTour("/admin", "", true, true)?.id).toBe("admin");
  });

  it("separates the developer sub-tabs by what is on them", () => {
    mount(["webhooks-form", "api-keys-create"]);
    expect(
      pickTour("/profile", "?tab=developer&dtab=webhooks", false, true)?.id,
    ).toBe("webhooks");
    mount(["api-keys-create"]);
    expect(pickTour("/profile", "?tab=developer", false, true)?.id).toBe(
      "api-keys",
    );
  });
});
