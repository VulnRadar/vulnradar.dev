// @vitest-environment jsdom
/**
 * The findings list: its URL params, which rows re-render, what it filters and
 * what it marks as new.
 *
 * Params: the list used to read ?q=, ?sev=, ?cat=, ?sort= and ?group=, and the
 * History page lists scans with its own ?q= next to ?scan=, so opening a scan
 * from a searched history filtered the findings by the scan search. The list's
 * names carry an f prefix now and nothing else's can collide.
 *
 * Rows: FindingRow is memoised and its props change only for the row that
 * changed. `findingRowData` is what the list hands each row, so the claim "one
 * selection toggle changes one row's props" is tested on it directly.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup as baseRenderToStaticMarkup } from "react-dom/server";
import {
  act,
  fireEvent,
  render as baseRender,
  screen,
} from "@testing-library/react";
import "../../_helpers/dom";
import type { Vulnerability } from "@/lib/scanner/types";
import {
  FINDING_ROW_CAP,
  capGroups,
  filterFindings,
  findingRowData,
  type FindingFilters,
} from "@/components/scanner/finding-list";
import { SEVERITY_ORDER } from "@/components/scanner/severity-badge";
import { createElement, type ReactElement } from "react";
import { Intl } from "../../_helpers/intl";
const renderToStaticMarkup = (node: ReactElement) =>
  baseRenderToStaticMarkup(createElement(Intl, null, node));

const render = (
  ui: Parameters<typeof baseRender>[0],
  options?: Parameters<typeof baseRender>[1],
) => baseRender(ui, { wrapper: Intl, ...options });

vi.mock("@/components/scanner/use-teammates", () => ({
  useTeammates: () => [],
}));

const { ResultsList, FindingRow, FINDINGS_PARAMS } =
  await import("@/components/scanner/results-list");

function finding(id: string, over: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id,
    title: `Title of ${id}`,
    severity: "medium",
    category: "headers",
    description: `About ${id}`,
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    ...over,
  };
}

const FINDINGS = [
  finding("hsts-missing", { severity: "high", title: "HSTS is missing" }),
  finding("csp-missing", { severity: "medium", title: "No CSP" }),
  finding("server-banner", {
    severity: "low",
    category: "information-disclosure",
    title: "Server banner",
  }),
];

const ALL: FindingFilters = {
  severities: new Set(SEVERITY_ORDER),
  category: "all",
  query: "",
  newOnly: false,
  newIds: new Set(),
  sortAsc: false,
};

/** Renders and lets the deferred render and the effects settle inside act. */
async function mount(ui: React.ReactElement) {
  await act(async () => {
    render(ui);
    // The deferred search value renders in a later pass.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function setUrl(search: string) {
  window.history.replaceState({}, "", `/history${search}`);
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 404 })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  // Inside act: the mounted list listens for the location change.
  act(() => setUrl(""));
});

describe("the findings list's URL params", () => {
  it("names every param with the f prefix, none of them the History page's", () => {
    expect(Object.values(FINDINGS_PARAMS).sort()).toEqual([
      "fcat",
      "fconf",
      "fgroup",
      "fnew",
      "fq",
      "fsev",
      "fsort",
    ]);
    // History owns ?q=, ?page=, ?scan= and its own filters.
    expect(Object.values(FINDINGS_PARAMS)).not.toContain("q");
  });

  it("renders every finding under an empty search box when ?q= belongs to the History list", async () => {
    setUrl("?scan=abc&q=acme");
    await mount(<ResultsList findings={FINDINGS} onSelectIssue={() => {}} />);
    const box = screen.getByRole<HTMLInputElement>("searchbox");
    expect(box.value).toBe("");
    for (const f of FINDINGS) expect(screen.getByText(f.title)).toBeTruthy();
  });

  it("filters by ?fq=", async () => {
    setUrl("?scan=abc&fq=banner");
    await mount(<ResultsList findings={FINDINGS} onSelectIssue={() => {}} />);
    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe(
      "banner",
    );
    expect(screen.getByText("Server banner")).toBeTruthy();
    expect(screen.queryByText("No CSP")).toBeNull();
  });

  it("writes its filters under the f names", async () => {
    await mount(<ResultsList findings={FINDINGS} onSelectIssue={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Most severe first/ }));
    expect(new URLSearchParams(window.location.search).get("fsort")).toBe(
      "asc",
    );
    expect(new URLSearchParams(window.location.search).has("sort")).toBe(false);
  });
});

describe("new since the last scan", () => {
  it("draws a New pill on a finding in newIds and on no other", () => {
    const row = (isNew: boolean) =>
      renderToStaticMarkup(
        <FindingRow
          {...findingRowData(FINDINGS[0], {
            showSeverity: false,
            selectMode: false,
            selected: new Set(),
            overlay: new Map(),
            newIds: new Set(isNew ? [FINDINGS[0].id] : []),
          })}
          onSelect={() => {}}
        />,
      );
    expect(row(true)).toContain(">New<");
    expect(row(false)).not.toContain(">New<");
  });

  it("offers Show only new, and narrows to the new findings", async () => {
    await mount(
      <ResultsList
        findings={FINDINGS}
        newIds={["csp-missing"]}
        onSelectIssue={() => {}}
      />,
    );
    const chip = screen.getByRole("button", { name: /Show only new/ });
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("HSTS is missing")).toBeTruthy();

    act(() => {
      fireEvent.click(chip);
    });
    expect(screen.queryByText("HSTS is missing")).toBeNull();
    expect(screen.getByText("No CSP")).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get("fnew")).toBe("1");
  });

  it("offers nothing when there is no previous scan to compare to", async () => {
    await mount(<ResultsList findings={FINDINGS} onSelectIssue={() => {}} />);
    expect(screen.queryByRole("button", { name: /Show only new/ })).toBeNull();
  });

  it("ignores a hand-edited ?fnew=1 when nothing is new, instead of blanking the list", async () => {
    setUrl("?fnew=1");
    await mount(<ResultsList findings={FINDINGS} onSelectIssue={() => {}} />);
    expect(screen.getByText("No CSP")).toBeTruthy();
  });
});

describe("FindingRow", () => {
  it("is wrapped in React.memo", () => {
    expect((FindingRow as unknown as { $$typeof: symbol }).$$typeof).toBe(
      Symbol.for("react.memo"),
    );
  });

  const ctx = (selected: string[]) => ({
    showSeverity: false,
    selectMode: true,
    selected: new Set(selected),
    overlay: new Map(),
    newIds: new Set<string>(),
  });

  /** Shallow equality, which is what memo compares with. */
  function samePropsAcrossRenders(
    a: ReturnType<typeof findingRowData>,
    b: ReturnType<typeof findingRowData>,
  ): boolean {
    const keys = Object.keys(a) as (keyof typeof a)[];
    return keys.every((key) => Object.is(a[key], b[key]));
  }

  it("gets equal props for an unchanged finding, so exactly one row differs after one selection toggle", () => {
    const rows = Array.from({ length: 50 }, (_, i) => finding(`f-${i}`));
    const before = rows.map((r) => findingRowData(r, ctx([])));
    const after = rows.map((r) => findingRowData(r, ctx(["f-7"])));
    const changed = rows.filter(
      (_, i) => !samePropsAcrossRenders(before[i], after[i]),
    );
    expect(changed.map((r) => r.id)).toEqual(["f-7"]);
  });

  it("hands a row its own boolean, undefined outside select mode", () => {
    expect(
      findingRowData(FINDINGS[0], { ...ctx(["hsts-missing"]) }).selected,
    ).toBe(true);
    expect(
      findingRowData(FINDINGS[0], { ...ctx([]), selectMode: false }).selected,
    ).toBeUndefined();
  });

  it("lets a bulk overlay win over the server-attached remediation, and null mean open", () => {
    const withRemediation = finding("r", {
      remediation: { status: "fixed" },
    });
    const overlay = new Map([["r", null]]);
    expect(
      findingRowData(withRemediation, { ...ctx([]), overlay }).remediation,
    ).toBeNull();
    expect(findingRowData(withRemediation, ctx([])).remediation).toEqual({
      status: "fixed",
    });
  });
});

describe("filterFindings (the deferred filter)", () => {
  const titles = (list: Vulnerability[]) => list.map((f) => f.id);

  it("orders most severe first, and least severe first when asked", () => {
    expect(titles(filterFindings(FINDINGS, ALL))).toEqual([
      "hsts-missing",
      "csp-missing",
      "server-banner",
    ]);
    expect(titles(filterFindings(FINDINGS, { ...ALL, sortAsc: true }))).toEqual(
      ["server-banner", "csp-missing", "hsts-missing"],
    );
  });

  it("searches id, title, description and category, and treats blank as everything", () => {
    expect(
      titles(filterFindings(FINDINGS, { ...ALL, query: "  " })),
    ).toHaveLength(3);
    expect(
      titles(filterFindings(FINDINGS, { ...ALL, query: "csp-missing" })),
    ).toEqual(["csp-missing"]);
    expect(
      titles(filterFindings(FINDINGS, { ...ALL, query: "disclosure" })),
    ).toEqual(["server-banner"]);
  });

  it("narrows by severity, category and newness together", () => {
    expect(
      titles(
        filterFindings(FINDINGS, {
          ...ALL,
          severities: new Set(["high", "low"]),
        }),
      ),
    ).toEqual(["hsts-missing", "server-banner"]);
    expect(
      titles(filterFindings(FINDINGS, { ...ALL, category: "headers" })),
    ).toEqual(["hsts-missing", "csp-missing"]);
    expect(
      titles(
        filterFindings(FINDINGS, {
          ...ALL,
          newOnly: true,
          newIds: new Set(["server-banner"]),
        }),
      ),
    ).toEqual(["server-banner"]);
  });

  it("sorts a finding the owner ruled out last, within any severity", () => {
    const ruledOut = finding("fp", { severity: "critical", suppressed: true });
    expect(titles(filterFindings([ruledOut, ...FINDINGS], ALL)).at(-1)).toBe(
      "fp",
    );
  });

  it("breaks a severity tie by KEV, then EPSS, then CVSS, then title", () => {
    const a = finding("a", { title: "B title", cvssScore: 5 });
    const b = finding("b", { title: "A title", cvssScore: 5 });
    const c = finding("c", { title: "Z title", inKev: true });
    const d = finding("d", { title: "Y title", epssScore: 0.9 });
    expect(titles(filterFindings([a, b, c, d], ALL))).toEqual([
      "c",
      "d",
      "b",
      "a",
    ]);
  });

  it("does not change the list it was given", () => {
    const input = [...FINDINGS].reverse();
    const copy = [...input];
    filterFindings(input, ALL);
    expect(input).toEqual(copy);
  });
});

describe("capGroups (Show more)", () => {
  const group = (sev: "high" | "low", n: number) => ({
    severity: sev,
    items: Array.from({ length: n }, (_, i) => finding(`${sev}-${i}`)),
  });

  it("draws everything under the cap", () => {
    const { groups, hidden } = capGroups(
      [group("high", 2), group("low", 3)],
      10,
    );
    expect(hidden).toBe(0);
    expect(groups.map((g) => g.items.length)).toEqual([2, 3]);
  });

  it("cuts in display order, keeps each group's real total and counts what it hid", () => {
    const { groups, hidden } = capGroups(
      [group("high", 4), group("low", 6)],
      6,
    );
    expect(groups.map((g) => [g.items.length, g.total])).toEqual([
      [4, 4],
      [2, 6],
    ]);
    expect(hidden).toBe(4);
  });

  it("drops a group the cap never reaches", () => {
    const { groups, hidden } = capGroups(
      [group("high", 5), group("low", 3)],
      5,
    );
    expect(groups).toHaveLength(1);
    expect(hidden).toBe(3);
  });

  it("is a few hundred rows", () => {
    expect(FINDING_ROW_CAP).toBeGreaterThanOrEqual(200);
    expect(FINDING_ROW_CAP).toBeLessThanOrEqual(500);
  });

  it("offers Show more past the cap and reveals the rest", async () => {
    const many = Array.from({ length: FINDING_ROW_CAP + 5 }, (_, i) =>
      finding(`f-${String(i).padStart(4, "0")}`, { severity: "low" }),
    );
    await mount(<ResultsList findings={many} onSelectIssue={() => {}} />);
    expect(screen.getAllByRole("button", { name: /Title of f-/ })).toHaveLength(
      FINDING_ROW_CAP,
    );
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Show 5 more/ }));
    });
    expect(screen.getAllByRole("button", { name: /Title of f-/ })).toHaveLength(
      FINDING_ROW_CAP + 5,
    );
    expect(screen.queryByRole("button", { name: /Show .* more/ })).toBeNull();
  });
});

describe("the result layout of the list", () => {
  it("keeps the severity tiles for a list with no verdict card over it", async () => {
    await mount(<ResultsList findings={FINDINGS} onSelectIssue={() => {}} />);
    // One toggle per severity, labelled by its name.
    expect(
      screen.getAllByRole("button", { name: /^\d+\s*Critical/ }),
    ).toHaveLength(1);
  });

  it("draws no tiles when the verdict card above is the filter", async () => {
    await mount(
      <ResultsList
        findings={FINDINGS}
        onSelectIssue={() => {}}
        severityFilter="none"
      />,
    );
    expect(
      screen.queryByRole("button", { name: /^\d+\s*Critical/ }),
    ).toBeNull();
    // Everything else the toolbar offers is still there.
    expect(screen.getByRole("searchbox")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Most severe first/ }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /Select|Grouped/ })).toBeTruthy();
  });

  it("filters from the verdict strip's param: ?fsev=high shows only the high finding", async () => {
    setUrl("?fsev=high");
    await mount(
      <ResultsList
        findings={FINDINGS}
        onSelectIssue={() => {}}
        severityFilter="none"
      />,
    );
    expect(screen.getByText("HSTS is missing")).toBeTruthy();
    expect(screen.queryByText("No CSP")).toBeNull();
  });

  it("words the search placeholder on one line", async () => {
    await mount(<ResultsList findings={FINDINGS} onSelectIssue={() => {}} />);
    const box = screen.getByRole<HTMLInputElement>("searchbox");
    expect(box.placeholder).toBe("Search findings or check IDs");
    expect(box.className).toContain("text-ellipsis");
  });

  it("is one panel: the toolbar, the chips and the groups share a border", async () => {
    await mount(
      <ResultsList
        findings={FINDINGS}
        onSelectIssue={() => {}}
        severityFilter="none"
      />,
    );
    const section = screen.getByRole("region", { name: "Scan findings" });
    expect(section.className).toContain("rounded-xl");
    expect(section.className).toContain("overflow-clip");
    expect(section.querySelectorAll("[data-finding-id]")).toHaveLength(3);
  });

  it("puts the tags in their own column from sm up and under the description on a phone, ahead of the title's room", () => {
    const html = renderToStaticMarkup(
      <FindingRow
        {...findingRowData(finding("x", { severity: "high" }), {
          showSeverity: false,
          selectMode: false,
          selected: new Set(),
          overlay: new Map(),
          newIds: new Set(["x"]),
        })}
        onSelect={() => {}}
      />,
    );
    expect(html).toContain("sm:grid-cols-[minmax(0,1fr)_auto]");
    // Title block first, tag column second, category tag last in the column.
    expect(html.indexOf("Title of x")).toBeLessThan(html.indexOf(">New<"));
    expect(html.indexOf(">New<")).toBeLessThan(html.indexOf(">Headers<"));
    expect(html).not.toContain("lucide-chevron-right");
  });
});

void React;
