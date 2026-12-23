/** The seed behind a scan's loading picture answers only for a scan the reader may open. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.fn();
const row = vi.fn();
const access = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: session }));
vi.mock("@/lib/history/resolve-scan", () => ({ resolveScanRow: row }));
vi.mock("@/lib/teams/scan-teams", () => ({ getScanResourceAccess: access }));
vi.mock("@/lib/scanner/remediation-store", () => ({
  attachOwnerFindingState: async (_u: number, _url: string, f: unknown) => f,
}));

const { loadScanShape } = await import("@/lib/history/scan-shape");

const high = {
  id: "x",
  title: "Weak secret",
  severity: "high",
  category: "headers",
};
const scan = {
  id: 7,
  user_id: 1,
  url: "https://example.com/",
  findings: [high],
  summary: { critical: 0, high: 1, medium: 0, low: 0, info: 0, total: 1 },
  result_meta: { dangerScore: 7 },
};

beforeEach(() => {
  session.mockResolvedValue({ userId: 1 });
  row.mockResolvedValue(scan);
  access.mockResolvedValue({ canRead: true, canWrite: true });
});

describe("loadScanShape", () => {
  it("describes the reader's own scan", async () => {
    expect(await loadScanShape("7")).toMatchObject({
      id: "7",
      fixFirst: ["Weak secret"],
      readings: 3,
      target: false,
    });
  });

  it("says nothing about a scan the reader may not open", async () => {
    access.mockResolvedValue({ canRead: false, canWrite: false });
    expect(await loadScanShape("7")).toBeNull();
  });

  it("says nothing signed out, for a bad id, or for a scan that is gone", async () => {
    expect(await loadScanShape("../keys")).toBeNull();
    row.mockResolvedValue(null);
    expect(await loadScanShape("7")).toBeNull();
    session.mockResolvedValue(null);
    expect(await loadScanShape("7")).toBeNull();
  });

  it("tells a clean scan from one that did not finish", async () => {
    const empty = { ...scan, findings: [], summary: { total: 0 } };
    row.mockResolvedValue({ ...empty, result_meta: null });
    expect((await loadScanShape("7"))?.rating).toBe("clean");
    row.mockResolvedValue({ ...empty, result_meta: { incomplete: ["dns"] } });
    expect((await loadScanShape("7"))?.rating).toBe("partial");
  });
});
