// @vitest-environment jsdom
/**
 * A finding from an instance check says it was added by this server, and a
 * finding from a built-in check says nothing.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("@/components/scanner/use-teammates", () => ({
  useTeammates: () => [],
}));

import { cleanup, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { INSTANCE_CHECK_PREFIX } from "@/lib/scanner/version-check-schema";
import type { Vulnerability } from "@/lib/scanner/types";
import { getMessages } from "@/lib/i18n/messages";
import { LOCALES } from "@/lib/i18n/config";

const {
  INSTANCE_CHECK_FINDING_PREFIX,
  InstanceCheckLabel,
  isInstanceCheckFinding,
} = await import("@/components/scanner/instance-check-label");
const { ResultsList } = await import("@/components/scanner/results-list");

afterEach(cleanup);

const HINT =
  "Added by this server's admins from public advisories; not one of VulnRadar's built-in checks.";

function finding(id: string): Vulnerability {
  return {
    id,
    title: `Title of ${id}`,
    severity: "high",
    category: "headers",
    description: `About ${id}`,
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
  };
}

describe("isInstanceCheckFinding", () => {
  it("keeps the prefix equal to the one the schema reserves", () => {
    expect(INSTANCE_CHECK_FINDING_PREFIX).toBe(INSTANCE_CHECK_PREFIX);
  });

  it("reads the check id before the finding hash", () => {
    expect(isInstanceCheckFinding("instance-nginx-cve-1--abc123")).toBe(true);
    expect(isInstanceCheckFinding("instance-nginx-cve-1")).toBe(true);
    expect(isInstanceCheckFinding("nginx-cve-1--abc123")).toBe(false);
    expect(isInstanceCheckFinding("missing-csp--instance-1")).toBe(false);
  });
});

describe("the label", () => {
  it("shows on an instance finding, with the sentence as its tooltip", () => {
    render(<InstanceCheckLabel findingId="instance-x-1--ab" />);
    const label = screen.getByText("Added by this server");
    expect(label.getAttribute("title")).toBe(HINT);
  });

  it("shows nothing on a built-in finding", () => {
    const { container } = render(
      <InstanceCheckLabel findingId="missing-csp--ab" />,
    );
    expect(container.textContent).toBe("");
  });

  it("opens the sentence from a hint on the finding page", () => {
    render(<InstanceCheckLabel findingId="instance-x-1--ab" hint />);
    expect(screen.getByText("Added by this server")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Added by this server" }),
    ).toBeTruthy();
  });

  it("is on the results row of an instance finding and not a built-in one", () => {
    render(
      <ResultsList
        findings={[finding("instance-x-1--ab"), finding("missing-csp--cd")]}
        onSelectIssue={() => {}}
      />,
    );
    expect(screen.getAllByText("Added by this server")).toHaveLength(1);
    const row = document.querySelector('[data-finding-id="instance-x-1--ab"]')!;
    expect(row.textContent).toContain("Added by this server");
    const builtIn = document.querySelector(
      '[data-finding-id="missing-csp--cd"]',
    )!;
    expect(builtIn.textContent).not.toContain("Added by this server");
  });
});

describe("the words in every language", () => {
  it.each(LOCALES)("%s has both keys", async (locale) => {
    const result = (await getMessages(locale)).result as Record<string, string>;
    expect(result.instanceCheckLabel.length).toBeGreaterThan(3);
    expect(result.instanceCheckHint.length).toBeGreaterThan(20);
  });
});
