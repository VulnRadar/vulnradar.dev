// @vitest-environment jsdom
/**
 * The scan form's "Target type" choice. Auto-detect is the default and sends
 * nothing, so the scanner classifies the target itself; a picked type is sent
 * as targetType. Bulk has no choice, since each URL in it is classified alone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";

vi.mock("@/components/ui/popover", () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => (
    <>{children}</>
  );
  return { Popover: Pass, PopoverContent: Pass, PopoverTrigger: Pass };
});
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 7 }, isLoading: false }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ featureBulkScans: true }),
}));
vi.mock("@/lib/hooks/use-verified-domains", () => ({
  useVerifiedDomains: () => ({ covers: () => false, loaded: true }),
}));
// A stand-in for the login panel: one button that attaches a login.
vi.mock("@/components/scanner/inline-auth-form", async () => {
  const React = await import("react");
  const InlineAuthForm = React.forwardRef<
    { reset: () => void },
    { onChange: (value: unknown) => void }
  >(function FakeAuthForm({ onChange }, ref) {
    React.useImperativeHandle(ref, () => ({ reset: () => onChange(null) }));
    return (
      <button
        type="button"
        onClick={() => onChange({ type: "cookie", cookies: "sid=1" })}
      >
        Attach login
      </button>
    );
  });
  return { InlineAuthForm };
});

import { ScanForm } from "@/components/scanner/scan-form";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function mount(search = "") {
  window.history.replaceState(null, "", `/dashboard${search}`);
  const onScan = vi.fn();
  render(
    <Intl>
      <ScanForm status="idle" onScan={onScan} />
    </Intl>,
  );
  return onScan;
}

const choice = () => screen.getByLabelText("Target type") as HTMLSelectElement;

function scan(url = "example.com") {
  fireEvent.change(document.getElementById("scan-url-input")!, {
    target: { value: url },
  });
  fireEvent.submit(document.getElementById("scan-form-single")!);
}

describe("the Target type choice", () => {
  it("starts on Auto-detect and offers every type with a one-line hint", () => {
    mount();
    expect(choice().value).toBe("");
    const labels = [...choice().options].map((o) => o.textContent);
    expect(labels[0]).toBe("Auto-detect");
    expect(labels).toContain("REST API");
    expect(labels).toContain("Single-page app");
    expect(labels).toHaveLength(11);
    expect(
      screen.getByText(/Auto-detect reads the first responses/),
    ).toBeTruthy();
  });

  it("sends no targetType on Auto-detect", () => {
    const onScan = mount();
    scan();
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onScan.mock.calls[0][0]).not.toHaveProperty("targetType");
  });

  it("sends the picked type on a quick scan", () => {
    const onScan = mount();
    fireEvent.change(choice(), { target: { value: "graphql" } });
    scan();
    expect(onScan.mock.calls[0][0]).toMatchObject({
      mode: "quick",
      targetType: "graphql",
    });
  });

  it("sends it on a deep scan too", () => {
    const onScan = mount("?mode=deep");
    fireEvent.change(choice(), { target: { value: "static-site" } });
    scan();
    expect(onScan.mock.calls[0][0]).toMatchObject({
      mode: "deep",
      targetType: "static-site",
    });
  });

  it("starts on the type a link carries, and ignores one it does not know", () => {
    mount("?type=rest-api");
    expect(choice().value).toBe("rest-api");
  });

  it("ignores a type it does not know", () => {
    mount("?type=soap");
    expect(choice().value).toBe("");
  });

  it("is not shown for a bulk run", () => {
    mount("?mode=bulk");
    expect(document.querySelector("[data-target-type-choice]")).toBeNull();
  });

  // The single-page scan behind a login goes to an endpoint that takes no
  // target type, so a choice shown there was dropped without a word.
  it("is not offered, nor sent, for a quick scan that signs in first", () => {
    const onScan = mount("?type=graphql");
    fireEvent.click(screen.getByText("Attach login"));
    expect(document.querySelector("[data-target-type-choice]")).toBeNull();
    scan();
    expect(onScan.mock.calls[0][0]).not.toHaveProperty("targetType");
  });

  it("stays on a deep scan that signs in first, which does take it", () => {
    const onScan = mount("?mode=deep&type=graphql");
    fireEvent.click(screen.getByText("Attach login"));
    expect(choice().value).toBe("graphql");
    scan();
    expect(onScan.mock.calls[0][0]).toMatchObject({ targetType: "graphql" });
  });
});
