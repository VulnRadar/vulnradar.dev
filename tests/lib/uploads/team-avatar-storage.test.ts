import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

import { resolveApiPath } from "@/lib/api/route-registry";
import { teamAvatarUrl } from "@/lib/uploads/team-avatar-storage";
import { servingRouteFile } from "../../_helpers/api-routes";

describe("teamAvatarUrl", () => {
  it("points at the internal avatar route, with the stamp as a cache buster", () => {
    const url = teamAvatarUrl(7, "2026-01-02T03:04:05.000Z");
    expect(url).toBe(
      `/api/internal/teams/avatar/7?v=${Date.parse("2026-01-02T03:04:05.000Z")}`,
    );
    const path = (url ?? "").split("?")[0];
    expect(resolveApiPath(path, false)).toMatchObject({ kind: "internal" });
    expect(servingRouteFile(path)?.file).toBe(
      "app/api/internal/teams/avatar/[teamId]/route.ts",
    );
  });

  it("has no URL without an avatar, and a zero stamp for an unreadable date", () => {
    expect(teamAvatarUrl(7, null)).toBeNull();
    expect(teamAvatarUrl(7, "not a date")).toBe(
      "/api/internal/teams/avatar/7?v=0",
    );
  });
});
