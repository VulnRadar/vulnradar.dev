// @vitest-environment jsdom
/**
 * The repos surface reads its words from the catalog: rendered in German, the
 * rail and the scan panel say what repos.json says in German.
 */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import "../../_helpers/dom";
import { ReposRail } from "@/components/repos/repos-rail";
import { ScanRepoPanel } from "@/components/repos/scan-repo-panel";
import { ReposStats } from "@/components/repos/repos-stats";
import { getMessages } from "@/lib/i18n/messages";
import { intlWrapperFor } from "../teams/_translate";

const wrapper = await intlWrapperFor("de");
const de = (await getMessages("de")) as unknown as {
  repos: Record<string, string>;
};

describe("the repos rail and scan panel in German", () => {
  it("prints German words, not English ones", () => {
    const { container } = render(
      <>
        <ReposRail
          username="octocat"
          selectedCount={2}
          onChangeSelection={() => {}}
        />
        <ScanRepoPanel
          repos={[
            {
              fullName: "octocat/site",
              private: false,
              defaultBranch: "main",
              updatedAt: "2026-12-01T00:00:00Z",
              description: null,
            },
          ]}
          scanning={false}
          onScan={() => {}}
        />
      </>,
      { wrapper },
    );
    const text = container.textContent ?? "";
    expect(text).toContain(de.repos.railLooksAt);
    expect(text).toContain(de.repos.scanPanelTitle);
    expect(text).toContain(de.repos.runScan);
    expect(text).toContain("2 Repos ausgewählt");
    expect(text).not.toContain("What a scan looks at");
    expect(text).not.toContain("Run scan");
  });
});

describe("the repos stat strip", () => {
  it("keeps the singular label for one repo", () => {
    const repo = {
      fullName: "octocat/site",
      private: false,
      defaultBranch: "main",
      updatedAt: "2026-12-01T00:00:00Z",
      description: null,
    };
    const { container } = render(<ReposStats repos={[repo]} summaries={{}} />, {
      wrapper,
    });
    expect(container.textContent).toContain(de.repos.statRepo);
    expect(container.textContent).not.toContain(de.repos.statRepos);
  });
});
