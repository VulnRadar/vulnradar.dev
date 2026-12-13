import { describe, it, expect } from "vitest";
import {
  matchesRoute,
  toursForLocation,
  tourRouteById,
} from "@/lib/tour/tour-routes";

describe("matchesRoute", () => {
  it("matches on the path alone when the route declares no params", () => {
    expect(matchesRoute("/history", "/history", new URLSearchParams())).toBe(
      true,
    );
    expect(
      matchesRoute("/history", "/history", new URLSearchParams("scan=42")),
    ).toBe(true);
    expect(matchesRoute("/history", "/compare", new URLSearchParams())).toBe(
      false,
    );
  });

  it("requires every param the route declares", () => {
    const route = "/profile?tab=developer&dtab=webhooks";
    expect(
      matchesRoute(
        route,
        "/profile",
        new URLSearchParams("tab=developer&dtab=webhooks"),
      ),
    ).toBe(true);
    expect(
      matchesRoute(route, "/profile", new URLSearchParams("tab=developer")),
    ).toBe(false);
    expect(
      matchesRoute(
        route,
        "/profile",
        new URLSearchParams("tab=developer&dtab=api-keys"),
      ),
    ).toBe(false);
  });

  it("ignores params the route does not mention", () => {
    // The profile page writes ?dtab= of its own the moment a sub-tab is
    // clicked. A tour that only asked for ?tab=developer must not stop
    // matching because of it.
    expect(
      matchesRoute(
        "/profile?tab=developer",
        "/profile",
        new URLSearchParams("tab=developer&dtab=schedules"),
      ),
    ).toBe(true);
  });
});

describe("toursForLocation", () => {
  const ids = (path: string, search = "", staff = false) =>
    toursForLocation(path, search, staff).map((t) => t.id);

  it("offers the scan-result tour before the dashboard's, on the dashboard", () => {
    expect(ids("/dashboard")).toEqual(["scan-result", "dashboard"]);
  });

  it("puts a result on History too, beside the History tour", () => {
    expect(ids("/history")).toEqual(["scan-result", "history"]);
  });

  it("finds the schedules and webhooks tours on their own pages", () => {
    // Both were Profile > Developer sub-tabs and moved to /schedules and
    // /alerts; their anchors moved with them.
    expect(ids("/schedules")).toEqual(["schedules"]);
    expect(ids("/alerts")).toEqual(["webhooks"]);
    expect(ids("/profile", "?tab=developer")).toEqual(["api-keys", "profile"]);
    expect(ids("/profile", "?tab=security")).toEqual(["profile"]);
  });

  it("keeps Admin to staff", () => {
    expect(ids("/admin")).toEqual([]);
    expect(ids("/admin", "", true)).toEqual(["admin"]);
  });

  it("offers nothing on a page with no tour", () => {
    expect(ids("/pricing")).toEqual([]);
    expect(ids("/shares")).toEqual([]);
  });

  it("looks a tour up by id", () => {
    expect(tourRouteById("compare")?.routes).toEqual(["/compare"]);
    expect(tourRouteById("nope")).toBeUndefined();
  });
});
