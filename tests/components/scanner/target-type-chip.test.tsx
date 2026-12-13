// @vitest-environment jsdom
/**
 * The type chip in a result's header: the type in words, the classifier's
 * doubt when it has some, who chose it, and the evidence behind the (i). The
 * evidence is lines of what the scanned host answered, so it must go on the
 * page as characters and never as markup.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { TargetTypeChip } from "@/components/scanner/target-type-chip";
import {
  readResultTarget,
  rowTypeKey,
  type ResultTarget,
} from "@/components/scanner/target-type";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const target = (over: Partial<ResultTarget> = {}): ResultTarget => ({
  type: "rest-api",
  confidence: "high",
  setByUser: false,
  detected: "rest-api",
  evidence: [],
  ...over,
});

function mount(t: ResultTarget, scanId?: string) {
  return render(
    <Intl>
      <TargetTypeChip
        target={t}
        scanId={scanId}
        url="https://api.example.com"
      />
    </Intl>,
  );
}

describe("TargetTypeChip", () => {
  it("names a sure type in words, with nothing added", () => {
    const { container } = mount(target());
    const chip = container.querySelector("[data-target-type]")!;
    expect(chip.textContent).toContain("Target type");
    expect(screen.getByText("REST API")).toBeTruthy();
    expect(chip.textContent).not.toContain("confidence");
    expect(chip.textContent).not.toContain("You set this");
  });

  it("says how sure the classifier was once it is not high", () => {
    mount(target({ confidence: "medium", type: "spa" }));
    expect(screen.getByText("Single-page app, medium confidence")).toBeTruthy();
  });

  it("says low when it is low", () => {
    mount(target({ confidence: "low", type: "static-site" }));
    expect(screen.getByText("Static site, low confidence")).toBeTruthy();
  });

  it("says 'You set this' for a chosen type and drops the doubt", () => {
    mount(
      target({ setByUser: true, confidence: "low", type: "graphql" }),
      "scan-1",
    );
    expect(screen.getByText("GraphQL endpoint")).toBeTruthy();
    expect(screen.getByText("You set this")).toBeTruthy();
  });

  // A shared or host report is read by someone who did not run the scan.
  it("does not tell a reader of a shared report that they chose the type", () => {
    const { container } = mount(target({ setByUser: true, type: "graphql" }));
    expect(container.textContent).not.toContain("You set this");
    expect(screen.getByText("Chosen by whoever ran the scan")).toBeTruthy();
  });

  it("names a scan the classifier could not place", () => {
    mount(target({ type: null }));
    expect(screen.getByText("Not classified")).toBeTruthy();
  });

  it("puts evidence behind the (i) as text, and a <b> in it stays characters", () => {
    const { container } = mount(
      target({ evidence: ["Content-Type is <b>application/json</b>"] }),
    );
    expect(
      screen.getAllByText("Content-Type is <b>application/json</b>").length,
    ).toBeGreaterThan(0);
    expect(container.querySelector("b")).toBeNull();
    expect(
      screen.getByRole("button", { name: "About the target type" }),
    ).toBeTruthy();
  });

  it("says what the type changes behind the (i)", () => {
    mount(target());
    expect(
      screen.getAllByText(/listed as not applicable instead of failing/).length,
    ).toBeGreaterThan(0);
  });

  it("links the docs", () => {
    mount(target());
    const link = screen.getByRole("link", { name: "How types work" });
    expect(link.getAttribute("href")).toBe("/docs/results#target-type");
  });

  it("offers Change type only to a viewer who can edit the scan", () => {
    const view = mount(target());
    expect(screen.queryByRole("button", { name: "Change type" })).toBeNull();
    view.unmount();
    mount(target(), "abc");
    expect(screen.getByRole("button", { name: "Change type" })).toBeTruthy();
  });
});

describe("readResultTarget", () => {
  it("reads a stored target and keeps only lines of text", () => {
    expect(
      readResultTarget({
        target: {
          type: "openapi-api",
          confidence: 72,
          source: "user",
          detected: "rest-api",
          evidence: ["a", 3, null, "b"],
        },
      }),
    ).toEqual({
      type: "openapi-api",
      confidence: "medium",
      setByUser: true,
      detected: "rest-api",
      evidence: ["a", "b"],
    });
  });

  it("is null for a scan from before classification, and a type it does not know is null", () => {
    expect(readResultTarget({})).toBeNull();
    expect(readResultTarget({ target: { type: "soap" } })?.type).toBeNull();
  });

  it("takes the detected type from a type nobody overrode", () => {
    expect(
      readResultTarget({ target: { type: "spa", source: "auto" } })?.detected,
    ).toBe("spa");
  });
});

describe("rowTypeKey", () => {
  it("marks a repository scan, a known type, and nothing else", () => {
    expect(rowTypeKey({ scanType: "github" })).toBe("repo");
    expect(rowTypeKey({ targetType: "grpc-web" })).toBe("grpc-web");
    expect(rowTypeKey({ targetType: "soap" })).toBeNull();
    expect(rowTypeKey({ targetType: null })).toBeNull();
    expect(rowTypeKey({})).toBeNull();
  });
});
