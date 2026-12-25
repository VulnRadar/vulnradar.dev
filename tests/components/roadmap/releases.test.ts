import { describe, expect, it } from "vitest";
import { ROADMAP_RELEASES } from "@/components/roadmap/releases";
import { ROUTES } from "@/lib/config/client-constants";
import { PUBLIC_PATHS } from "@/lib/config/public-paths";
import words from "@/lib/i18n/messages/en/roadmap.json";

describe("the roadmap", () => {
  it("lists exactly the releases and items the catalog has words for", () => {
    expect(ROADMAP_RELEASES.map((r) => r.key)).toEqual(
      Object.keys(words.releases),
    );
    for (const { key, items } of ROADMAP_RELEASES)
      expect([...items]).toEqual(Object.keys(words.releases[key].items));
  });

  it("opens for a signed-out visitor", () => {
    expect(PUBLIC_PATHS).toContain(ROUTES.ROADMAP);
  });
});
