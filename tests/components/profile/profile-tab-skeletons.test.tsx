// @vitest-environment jsdom
import "../../_helpers/dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProfileDataSkeleton } from "@/components/profile/profile-skeleton";
import { PROFILE_TAB_SKELETONS } from "@/components/profile/tab-skeletons";
import {
  PROFILE_REFERRALS_SECTION,
  PROFILE_SECTION_IDS,
} from "@/components/profile/profile-sections";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null, isStaff: false }),
  refreshAuthCache: () => {},
}));
vi.mock("@/components/billing/plan-change-notice", () => ({
  PlanChangeNotice: () => null,
}));
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const TABS = [...PROFILE_SECTION_IDS, PROFILE_REFERRALS_SECTION.id];

/** The drawing alone: the announcement differs by label, the shape is it. */
function shape(search: string): string {
  window.history.replaceState(null, "", `/profile${search}`);
  const { container } = render(<ProfileDataSkeleton />);
  const html = [...container.querySelectorAll("[aria-hidden='true']")]
    .map((el) => el.outerHTML)
    .join("")
    // React's useId differs from one render to the next.
    .replace(/_r_\w+_/g, "");
  cleanup();
  return html;
}

afterEach(() => window.history.replaceState(null, "", "/"));

describe("every profile tab has its own loading shape", () => {
  it("has a skeleton for every section, and no extra one", () => {
    expect(Object.keys(PROFILE_TAB_SKELETONS).sort()).toEqual([...TABS].sort());
  });

  it("draws a different shape for each ?tab=", () => {
    const shapes = TABS.map((id) => shape(`?tab=${id}`));
    expect(new Set(shapes).size).toBe(TABS.length);
  });

  it("prints no unresolved message key on any tab", () => {
    for (const id of TABS) {
      expect(shape(`?tab=${id}`)).not.toMatch(/profile\.[a-z]+\./i);
    }
  });

  it("is General with no ?tab=", () => {
    expect(shape("")).toBe(shape("?tab=general"));
  });

  it("draws the ?tab= section on the server too, which reads the request's URL", () => {
    const sections = (html: string) =>
      [...html.matchAll(/data-skeleton-section="([^"]+)"/g)].map((m) => m[1]);
    for (const id of TABS) {
      const client = shape(`?tab=${id}`);
      window.history.replaceState(null, "", `/profile?tab=${id}`);
      const server = renderToStaticMarkup(<ProfileDataSkeleton />);
      expect(sections(server), id).toEqual(sections(client));
    }
    expect(sections(shape("?tab=general")).length).toBeGreaterThan(0);
  });

  it("draws no section for a link whose content moved to its own page", () => {
    expect(shape("?tab=webhooks")).not.toContain("data-skeleton-section");
  });
});
