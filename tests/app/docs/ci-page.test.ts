import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/ci",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) =>
    createElement("a", { href }, children as never),
}));

import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { APP_REPO, APP_VERSION, SCANNING } from "@/lib/config/constants";
import CLIENT_VERSIONS from "@/lib/api/client-versions.json";
import { CLI_FACTS } from "../../fixtures/cli/facts";
import CiDocsPage from "@/app/docs/ci/page";
import { MOVED_ANCHORS } from "@/lib/docs/moved-anchors";

const read = (file: string) => readFileSync(file, "utf8");
const source = read("app/docs/ci/page.tsx");
const ACTION = read(".github/actions/scan-gate/action.yml");
const GITLAB = read("public/gitlab/vulnradar-scan.gitlab-ci.yml");
const html = renderToStaticMarkup(createElement(CiDocsPage));
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&quot;/g, '"')
  .replace(/&#x27;/g, "'")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");

/** The keys directly under a top-level block of the action file. */
function actionKeys(block: "inputs" | "outputs"): string[] {
  const start = ACTION.indexOf(`\n${block}:\n`) + block.length + 3;
  const end = ACTION.indexOf("\n\n", start);
  return [...ACTION.slice(start, end).matchAll(/^ {2}([a-z-]+):/gm)].map(
    (m) => m[1],
  );
}

/** The default an input is declared with, or undefined when it has none. */
function actionDefault(input: string): string | undefined {
  const start = ACTION.indexOf(`\n  ${input}:\n`);
  const block = ACTION.slice(start, ACTION.indexOf("\n\n", start + 1));
  return block.match(/default: "([^"]*)"/)?.[1];
}

/** The variables the template's job declares, with their defaults. */
function gitlabVariables(): Record<string, string> {
  const start = GITLAB.indexOf("  variables:\n");
  const end = GITLAB.indexOf("  before_script:", start);
  return Object.fromEntries(
    [
      ...GITLAB.slice(start, end).matchAll(/^ {4}(VR_[A-Z_]+): "([^"]*)"/gm),
    ].map((m) => [m[1], m[2]]),
  );
}

/** The default the page prints beside an input or variable, in the page source. */
function pageDefault(keyField: string, key: string): string | undefined {
  const pattern = new RegExp(
    `${keyField}:\\s*"${key}",\\s*default:\\s*"([^"]*)"`,
  );
  return source.match(pattern)?.[1];
}

describe("/docs/ci", () => {
  const entry = DOCS_PAGES.find((page) => page.href === "/docs/ci");

  it("is a registered guide whose sections are all on the page", () => {
    expect(entry?.template).toBe("guide");
    expect(entry?.label).toBe("Fail a build on findings");
    expect(source).toContain('title="Fail a build on findings"');
    for (const item of entry!.toc) {
      expect(html, item.id).toContain(`id="${item.id}"`);
    }
  });

  it("offers the three-row chooser", () => {
    for (const where of ["GitHub Actions", "GitLab CI", "Anything else"]) {
      expect(text).toContain(where);
    }
    for (const id of ["github", "gitlab", "anything-else"]) {
      expect(html).toContain(`href="#${id}"`);
    }
  });
});

describe("the GitHub Action section", () => {
  it("pins the release the app is running, never @main", () => {
    expect(source).toContain("scan-gate@v${APP_VERSION}");
    expect(source).not.toMatch(/scan-gate@main\s/);
    expect(text).toContain(
      `${APP_REPO}/.github/actions/scan-gate@v${APP_VERSION}`,
    );
    expect(text).toContain("Pin the ref, do not use @main");
  });

  it("documents exactly the inputs and outputs the action declares", () => {
    const inputs = actionKeys("inputs");
    expect(inputs.length).toBeGreaterThan(8);
    for (const input of inputs) {
      expect(source, input).toMatch(new RegExp(`input:\\s*"${input}"`));
    }
    const documented = [...source.matchAll(/input:\s*"([a-z-]+)"/g)].map(
      (m) => m[1],
    );
    expect(documented.sort()).toEqual([...inputs].sort());

    for (const output of actionKeys("outputs")) {
      expect(source, output).toContain(output);
    }
  });

  it("prints the defaults the action declares", () => {
    for (const input of actionKeys("inputs")) {
      const printed = pageDefault("input", input);
      const declared = actionDefault(input);
      // Only literal defaults are printed as such; the rest read in words.
      if (declared !== undefined && /^[a-z0-9.-]+$/.test(declared)) {
        if (printed === "the hosted service's API") continue;
        if (printed === "follows the scan") continue;
        expect(printed, input).toBe(declared);
      }
    }
  });
});

describe("the GitLab section", () => {
  it("tells the reader to copy the job in and read it, or include a pinned address", () => {
    expect(text).toContain("Copy the job in");
    expect(text).toContain("copy the vulnradar_scan job into your own");
    expect(text).toContain(".gitlab-ci.yml");
    expect(source).toContain(
      `https://raw.githubusercontent.com/\${APP_REPO}/v\${APP_VERSION}/public/gitlab/vulnradar-scan.gitlab-ci.yml`,
    );
    expect(text).toContain(
      `https://raw.githubusercontent.com/${APP_REPO}/v${APP_VERSION}/public/gitlab/vulnradar-scan.gitlab-ci.yml`,
    );
  });

  it("carries the runs-in-your-job callout", () => {
    expect(text).toContain("This runs in your job, with your secrets");
  });

  it("documents exactly the variables the template declares, with its defaults", () => {
    const variables = gitlabVariables();
    expect(Object.keys(variables).length).toBeGreaterThan(8);
    const documented = [
      ...source.matchAll(/variable:\s*"((?:VR_|VULNRADAR_)[A-Z_]+)"/g),
    ].map((m) => m[1]);
    expect(documented.sort()).toEqual(
      ["VULNRADAR_TOKEN", ...Object.keys(variables)].sort(),
    );
    for (const [name, value] of Object.entries(variables)) {
      const printed = pageDefault("variable", name);
      if (value !== "" && /^[a-z0-9-]+$/.test(value)) {
        expect(printed, name).toBe(value);
      }
    }
  });
});

describe("the gate's timeouts and the incomplete default", () => {
  it("prints the timeouts the template applies", () => {
    expect(GITLAB).toContain(
      `if [ "$VR_CRAWL" = "true" ]; then VR_TIMEOUT=${SCANNING.CRAWL_TIMEOUT_SECONDS}; else VR_TIMEOUT=${SCANNING.TIMEOUT_SECONDS}; fi`,
    );
    expect(text).toContain(
      `${SCANNING.TIMEOUT_SECONDS} seconds, ${SCANNING.CRAWL_TIMEOUT_SECONDS} with a crawl`,
    );
  });

  it("says the Action blocks by default and the template does not, for now", () => {
    expect(actionDefault("fail-on-incomplete")).toBe("blocking");
    expect(gitlabVariables().VR_FAIL_ON_INCOMPLETE).toBe("never");
    expect(text).toContain("The Action and the CLI start on blocking");
    expect(text).toContain(
      "The GitLab template starts on never for this release",
    );
  });

  it("covers exit 3, fail-on-incomplete, include-suppressed and the incomplete output", () => {
    expect(text).toContain("Exit code");
    expect(text).toMatch(/3 The scan ran but never read the site/);
    expect(text).toContain("--include-suppressed");
    expect(text).toContain("the incomplete output of the Action");
    expect(text).toContain("VR_FAIL_ON_INCOMPLETE");
  });

  it("documents min-confidence, its template variable and the report parameter, default 0", () => {
    expect(pageDefault("input", "min-confidence")).toBe("0");
    expect(actionDefault("min-confidence")).toBe("0");
    expect(pageDefault("variable", "VR_MIN_CONFIDENCE")).toBe("0");
    expect(text).toContain("min-confidence");
    expect(text).toContain("VR_MIN_CONFIDENCE");
    expect(text).toContain("minConfidence");
    expect(text).toContain("AI verdict and a re-check never move a finding");
    expect(html).toContain('href="/docs/results#confidence"');
  });

  it("says an admin's check override is applied before the gate counts and include-suppressed does not undo it", () => {
    expect(text).toContain("hidden or set to info is left out");
    expect(text).toContain("before the gate counts anything");
    expect(text).toContain("does not bring it back");
  });
});

describe("the CLI route", () => {
  it("pins the CLI version from the client versions file", () => {
    expect(source).toContain("CLIENT_VERSIONS.cli.latest");
    expect(text).toContain(
      `npx --yes vulnradar@${CLIENT_VERSIONS.cli.latest} scan https://staging.example.com --max-critical 0 --max-high 0`,
    );
  });

  it("uses flags the CLI has", () => {
    for (const flag of ["--max-critical", "--max-high", "--report", "--out"]) {
      expect(CLI_FACTS.flags).toContain(flag);
    }
  });
});

describe("the SARIF section", () => {
  it("hands the action's sarif-file output to upload-sarif", () => {
    expect(actionKeys("outputs")).toContain("sarif-file");
    expect(text).toContain("steps.gate.outputs.sarif-file");
    expect(text).toContain("github/codeql-action/upload-sarif@v3");
    expect(text).toContain("security-events: write");
  });

  it("gives the ruleId prefix tip and links the reports page", () => {
    expect(text).toContain("hsts-missing--");
    expect(html).toContain('href="/docs/reports#sarif"');
  });
});

describe("the API reference sends the CI and sample links here", () => {
  it("/docs/api no longer carries the CI/CD or code example sections", () => {
    const api = read("app/docs/api/page.tsx");
    expect(api).not.toContain('id="code-examples"');
    expect(api).not.toContain('id="ci-cd"');
    expect(api).not.toContain("scan-gate");
  });

  it("an old /docs/api#ci-cd link forwards to this guide", () => {
    expect(MOVED_ANCHORS["/docs/api"]["ci-cd"]).toBe("/docs/ci");
    expect(MOVED_ANCHORS["/docs/api"]["code-examples"]).toBe(
      "/docs/api/quickstart#steps",
    );
  });
});
