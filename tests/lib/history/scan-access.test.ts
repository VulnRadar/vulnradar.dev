import { afterEach, describe, expect, it, vi } from "vitest";
import { API } from "@/lib/config/client-constants";
import { isLegacyScanId, resolveScanAccess } from "@/lib/history/scan-access";

const PUBLIC_ID = "0123456789abcdef0123456789abcdef";

const fetchMock = vi.fn();

function answer(status: number, body: unknown = {}) {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status }),
  );
}

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("isLegacyScanId", () => {
  it("is true only for an all-digit id", () => {
    expect(isLegacyScanId("456")).toBe(true);
    expect(isLegacyScanId(PUBLIC_ID)).toBe(false);
    // A public id can start with digits; it is not legacy for that.
    expect(isLegacyScanId("123456789abcdef0123456789abcdef0")).toBe(false);
    expect(isLegacyScanId("")).toBe(false);
    expect(isLegacyScanId("45 6")).toBe(false);
  });
});

describe("resolveScanAccess: the resolver's three answers", () => {
  it("returns the public id and ownership for a scan the caller owns", async () => {
    vi.stubGlobal("fetch", fetchMock);
    answer(200, { id: PUBLIC_ID, owned: true, canWrite: true });

    expect(await resolveScanAccess("456")).toEqual({
      kind: "ok",
      id: PUBLIC_ID,
      owned: true,
      canWrite: true,
    });
    expect(fetchMock.mock.calls[0][0]).toBe(`${API.HISTORY_RESOLVE}?id=456`);
  });

  it("returns it as not owned for a scan the caller reads through a team", async () => {
    vi.stubGlobal("fetch", fetchMock);
    answer(200, { id: PUBLIC_ID, owned: false, canWrite: true });

    expect(await resolveScanAccess("456")).toEqual({
      kind: "ok",
      id: PUBLIC_ID,
      owned: false,
      canWrite: true,
    });
  });

  it("says not found for a stranger's scan and a missing one alike", async () => {
    vi.stubGlobal("fetch", fetchMock);
    answer(404, { error: "Scan not found" });

    expect(await resolveScanAccess("456")).toEqual({ kind: "notFound" });
  });
});

describe("resolveScanAccess: when the answer cannot be used", () => {
  it("treats a server error as a failure to resolve, not as not found", async () => {
    vi.stubGlobal("fetch", fetchMock);
    answer(500);
    expect(await resolveScanAccess("456")).toEqual({ kind: "failed" });
  });

  it("refuses an id in the body that is not a public id", async () => {
    vi.stubGlobal("fetch", fetchMock);
    answer(200, { id: "../keys/5", owned: true });
    expect(await resolveScanAccess("456")).toEqual({ kind: "failed" });
  });

  it("reads a body that does not say owned as not owned", async () => {
    vi.stubGlobal("fetch", fetchMock);
    answer(200, { id: PUBLIC_ID });
    expect(await resolveScanAccess("456")).toEqual({
      kind: "ok",
      id: PUBLIC_ID,
      owned: false,
      canWrite: false,
    });
  });

  it("reports a network failure as a failure", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    expect(await resolveScanAccess("456")).toEqual({ kind: "failed" });
  });

  it("lets an abort through, so a superseded request is not reported", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockRejectedValueOnce(
      Object.assign(new Error("aborted"), { name: "AbortError" }),
    );
    await expect(resolveScanAccess("456")).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("encodes the id it sends", async () => {
    vi.stubGlobal("fetch", fetchMock);
    answer(404);
    await resolveScanAccess("4&x=1");
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${API.HISTORY_RESOLVE}?id=4%26x%3D1`,
    );
  });
});
