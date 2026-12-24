/** @vitest-environment jsdom */
/**
 * A bulk scan answered with a count and nothing else until the reader went to
 * look in History (owner, 2026-12-21). The hook follows the batch URL by URL,
 * so the first result is there while the rest run, and picks it up again when
 * the reader comes back from a result.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBulkProgress } from "@/app/dashboard/use-bulk-progress";
import type { V4BulkRow } from "@/lib/api/v4/public-types";

const A = "a".repeat(32);
const B = "b".repeat(32);
const ROWS = [
  { url: "https://one.test", success: true, id: A, status: "queued" },
  { url: "https://two.test", success: true, id: B, status: "queued" },
  {
    url: "https://no.test",
    success: false,
    error: "Daily limit reached.",
    code: "DAILY_LIMIT",
  },
] as unknown as V4BulkRow[];

/** What the status route says about each scan right now. */
let status: Record<string, object>;
const finding = (n: number) => ({ title: `Finding ${n}`, severity: "low" });
const completed = (grade: string, count: number, outcome = "complete") => ({
  status: "completed",
  outcome,
  result: {
    siteGrade: grade,
    summary: { total: count },
    findings: Array.from({ length: count }, (_, i) => finding(i)),
  },
});

beforeEach(() => {
  sessionStorage.clear();
  status = { [A]: { status: "running" }, [B]: { status: "pending" } };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const id = url.split("/").pop()!;
      return { ok: true, json: async () => status[id] };
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const render = () => {
  const onAllDone = vi.fn();
  const view = renderHook(() =>
    useBulkProgress({ pollIntervalMs: 5, maxWaitMs: 10_000, onAllDone }),
  );
  return { ...view, onAllDone };
};
const states = (view: ReturnType<typeof render>) =>
  view.result.current.items?.map((i) => i.state);

it("shows the first result while the next URL is still being scanned", async () => {
  const view = render();
  expect(view.result.current.items).toBeNull();
  act(() => view.result.current.start(ROWS));
  await waitFor(() =>
    expect(states(view)).toEqual(["scanning", "waiting", "refused"]),
  );

  status[A] = completed("B", 5, "partial");
  status[B] = { status: "running" };
  await waitFor(() =>
    expect(states(view)).toEqual(["done", "scanning", "refused"]),
  );
  expect(view.result.current.items![0]).toMatchObject({
    id: A,
    grade: "B",
    partial: true,
    summary: { total: 5 },
    top: [finding(0), finding(1), finding(2)],
  });
  expect(view.result.current.items![2].error?.code).toBe("DAILY_LIMIT");
  expect(view.onAllDone).not.toHaveBeenCalled();

  status[B] = { status: "failed", errorMessage: "The site did not answer." };
  await waitFor(() => expect(view.onAllDone).toHaveBeenCalledTimes(1));
  expect(states(view)).toEqual(["done", "failed", "refused"]);
});

it("picks the batch up where it stands when the reader comes back, and says it is done once", async () => {
  const first = render();
  act(() => first.result.current.start(ROWS));
  await waitFor(() => expect(states(first)?.[0]).toBe("scanning"));
  first.unmount();

  status = { [A]: completed("A", 0), [B]: completed("C", 1) };
  const back = render();
  await waitFor(() => expect(back.onAllDone).toHaveBeenCalledTimes(1));
  expect(states(back)).toEqual(["done", "done", "refused"]);
  back.unmount();

  const again = render();
  await waitFor(() =>
    expect(states(again)).toEqual(["done", "done", "refused"]),
  );
  expect(again.onAllDone).not.toHaveBeenCalled();

  act(() => again.result.current.clear());
  expect(again.result.current.items).toBeNull();
  again.unmount();
  expect(render().result.current.items).toBeNull();
});

it("ignores a remembered batch it cannot read", () => {
  sessionStorage.setItem(
    "vulnradar:bulk-scan",
    JSON.stringify({ items: [{ url: "https://x.test", id: "../../admin" }] }),
  );
  expect(render().result.current.items).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
