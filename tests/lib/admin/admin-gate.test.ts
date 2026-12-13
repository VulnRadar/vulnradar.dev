import { describe, it, expect } from "vitest";
import {
  resolveAdminGate,
  tabNeedsUserList,
  usersFailureView,
} from "@/lib/admin/admin-gate";

/**
 * The admin page must never flash its loading skeleton to a non-staff
 * visitor: the deny decision has to be reachable from the client's own
 * cached role before the admin API round-trip resolves.
 */
describe("resolveAdminGate", () => {
  const base = {
    forbidden: false,
    authLoading: false,
    viewerIsStaff: true,
    dataLoading: false,
  };

  it("denies when the server returned 403, no matter the client state", () => {
    expect(
      resolveAdminGate({
        ...base,
        forbidden: true,
        viewerIsStaff: true,
        dataLoading: true,
      }),
    ).toBe("deny");
  });

  it("denies immediately once auth resolves to a non-staff viewer", () => {
    expect(
      resolveAdminGate({ ...base, viewerIsStaff: false, dataLoading: true }),
    ).toBe("deny");
  });

  it("shows a neutral loader (never the skeleton) while auth is unresolved for a would-be non-staff viewer", () => {
    expect(
      resolveAdminGate({
        ...base,
        authLoading: true,
        viewerIsStaff: false,
        dataLoading: true,
      }),
    ).toBe("auth-pending");
  });

  it("shows the admin skeleton to a cached-staff viewer while the admin data loads, even before auth confirms", () => {
    expect(
      resolveAdminGate({
        ...base,
        authLoading: true,
        viewerIsStaff: true,
        dataLoading: true,
      }),
    ).toBe("loading");
  });

  it("shows the admin skeleton to a confirmed staff viewer while data loads", () => {
    expect(resolveAdminGate({ ...base, dataLoading: true })).toBe("loading");
  });

  it("is ready once a staff viewer's data has loaded", () => {
    expect(resolveAdminGate(base)).toBe("ready");
  });
});

/**
 * The page passes `dataLoading: loading && tabNeedsUserList(activeTab)`, so
 * opening Revenue no longer waits for the users list to come back first.
 */
describe("the gate with the users request still in flight", () => {
  const pending = (tab: string, over = {}) =>
    resolveAdminGate({
      forbidden: false,
      authLoading: false,
      viewerIsStaff: true,
      // The users request is in flight: `loading` is true.
      dataLoading: tabNeedsUserList(tab),
      ...over,
    });

  it("renders the Revenue tab at once", () => {
    expect(pending("billing-overview")).toBe("ready");
  });

  it("renders every tab but Users without the list", () => {
    for (const tab of [
      "overview",
      "audit",
      "teams",
      "settings",
      "support-tickets",
    ]) {
      expect(pending(tab), tab).toBe("ready");
    }
  });

  it("makes the Users tab wait for its rows", () => {
    expect(pending("users")).toBe("loading");
  });

  it("denies on a 403 from every tab, so the panel never renders to someone refused", () => {
    expect(pending("billing-overview", { forbidden: true })).toBe("deny");
    expect(pending("users", { forbidden: true })).toBe("deny");
  });

  it("still waits on a non-staff viewer's auth, whatever the tab", () => {
    expect(
      pending("billing-overview", { authLoading: true, viewerIsStaff: false }),
    ).toBe("auth-pending");
  });
});

describe("tabNeedsUserList", () => {
  it("is true for the Users tab alone", () => {
    expect(tabNeedsUserList("users")).toBe(true);
    for (const tab of ["overview", "audit", "billing-overview", "teams", ""]) {
      expect(tabNeedsUserList(tab), tab).toBe(false);
    }
  });
});

describe("usersFailureView", () => {
  it("takes over the page only for the first load", () => {
    expect(usersFailureView(true)).toBe("page");
  });

  it("toasts and keeps the rows for every later failure", () => {
    expect(usersFailureView(false)).toBe("toast");
  });
});
