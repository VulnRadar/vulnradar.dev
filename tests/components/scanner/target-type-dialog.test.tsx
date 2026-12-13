// @vitest-environment jsdom
/**
 * Change type: an EditDialog with the types as radios. Save sends the new type
 * and the grade is worked out again server-side; a failure stays in the dialog
 * with the choice intact, and a save that left categories unscanned says so and
 * offers a scan again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { TargetTypeChip } from "@/components/scanner/target-type-chip";
import type { ResultTarget } from "@/components/scanner/target-type";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const fetchMock = vi.fn();
const onChanged = vi.fn();

const target: ResultTarget = {
  type: "website",
  confidence: "medium",
  setByUser: false,
  detected: "website",
  evidence: [],
};

function open() {
  render(
    <Intl>
      <TargetTypeChip
        target={target}
        scanId="abc123"
        url="https://shop.example.com"
        onChanged={onChanged}
      />
    </Intl>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Change type" }));
}

const reply = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );

beforeEach(() => {
  fetchMock.mockReset();
  push.mockReset();
  onChanged.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("Change type", () => {
  it("lists every type as a radio, marks the detected one, and says the grade is redone", () => {
    open();
    const dialog = screen.getByRole("dialog", { name: "Change target type" });
    expect(dialog.textContent).toContain(
      "The grade is worked out again from this scan's findings.",
    );
    expect(screen.getAllByRole("radio")).toHaveLength(10);
    expect(
      (screen.getByRole("radio", { name: /Website/ }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(screen.getByText("Detected")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Save type" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("saves the picked type with a PATCH and closes when nothing was skipped", async () => {
    fetchMock.mockImplementation(() => reply(200, { skippedCategories: [] }));
    open();
    fireEvent.click(screen.getByRole("radio", { name: /GraphQL endpoint/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save type" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const [path, init] = fetchMock.mock.calls[0];
    expect(String(path)).toContain("/history/abc123/target-type");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ targetType: "graphql" });
    expect(onChanged.mock.calls[0][0]).toEqual({
      type: "graphql",
      skippedCategories: [],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows the API's error in place and keeps the choice", async () => {
    fetchMock.mockImplementation(() =>
      reply(409, { error: "This scan is still running." }),
    );
    open();
    fireEvent.click(screen.getByRole("radio", { name: /REST API/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save type" }));
    expect(await screen.findByText("This scan is still running.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(
      (screen.getByRole("radio", { name: /REST API/ }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("says so when the server cannot be reached", async () => {
    fetchMock.mockImplementation(() => Promise.reject(new Error("offline")));
    open();
    fireEvent.click(screen.getByRole("radio", { name: /gRPC-web/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save type" }));
    expect(
      await screen.findByText("Could not reach the server to change the type."),
    ).toBeTruthy();
  });

  it("stays open with the skipped categories and offers Scan again as the new type", async () => {
    fetchMock.mockImplementation(() =>
      reply(200, { skippedCategories: ["cors", "cookies"] }),
    );
    open();
    fireEvent.click(screen.getByRole("radio", { name: /Static site/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save type" }));
    const again = await screen.findByRole("button", {
      name: "Scan again as Static site",
    });
    expect(screen.getByRole("dialog").textContent).toContain("cors, cookies");
    fireEvent.click(again);
    expect(push).toHaveBeenCalledTimes(1);
    const to = new URL(push.mock.calls[0][0], "https://x.test");
    expect(to.pathname).toBe("/dashboard");
    expect(to.searchParams.get("type")).toBe("static-site");
    expect(to.searchParams.get("scan")).toBe("https://shop.example.com");
  });
});
