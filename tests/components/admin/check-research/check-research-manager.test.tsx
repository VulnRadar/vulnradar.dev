// @vitest-environment jsdom
/**
 * Admin > Check Research: what each section shows, what each action asks
 * first, and where a refusal from the server lands.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  advisory,
  check,
  definition,
  json,
  makeWorld,
  status,
  stubResearchFetch,
} from "./_fixtures";

const { CheckResearchManager } =
  await import("@/components/admin/features/check-research/check-research-manager");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const patchCalls = (calls: { method: string; url: string; body: unknown }[]) =>
  calls.filter((c) => c.method === "PATCH");

async function mountWith(world = makeWorld()) {
  const fetched = stubResearchFetch(world);
  render(<CheckResearchManager />);
  await screen.findByText("Drafts to review");
  return fetched;
}

describe("the status line", () => {
  it("says there is no provider, links the docs and disables Draft now", async () => {
    await mountWith(
      makeWorld({
        status: status({ provider: { configured: false, name: null } }),
        advisories: [advisory()],
      }),
    );
    expect(
      screen.getByText(
        /No AI provider: matching advisories are listed, nothing is drafted/,
      ),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "How to configure one" })
        .getAttribute("href"),
    ).toBe("/docs/ai");
    const draft = await screen.findByRole("button", { name: "Draft now" });
    expect((draft as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the provider, the schedule and the tokens of the cap", async () => {
    await mountWith(
      makeWorld({
        status: status({
          schedule: { enabled: true, intervalHours: 24 },
          tokens: { used24h: 5000, dailyCap: 200000 },
        }),
      }),
    );
    expect(screen.getByText(/Configured: openai-compatible/)).toBeTruthy();
    expect(screen.getByText("Every 24 hours")).toBeTruthy();
    expect(screen.getByText("5,000 of 200,000 used")).toBeTruthy();
  });

  it("keeps the explanation behind a hint, not in a paragraph", async () => {
    await mountWith();
    expect(
      screen.getByRole("button", { name: "About check research" }),
    ).toBeTruthy();
  });

  it("starts a run and polls the status every five seconds until it ends", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const world = makeWorld({ status: status({ running: true }) });
    const { calls } = await mountWith(world);
    const run = screen.getByRole("button", { name: "Running" });
    expect((run as HTMLButtonElement).disabled).toBe(true);

    const statusCalls = () =>
      calls.filter(
        (c) => c.method === "GET" && c.url.endsWith("/check-research"),
      ).length;
    const before = statusCalls();
    world.status = status({ running: false });
    await vi.advanceTimersByTimeAsync(5000);
    await waitFor(() => expect(statusCalls()).toBeGreaterThan(before));
    await screen.findByRole("button", { name: "Run now" });
    const after = statusCalls();
    await vi.advanceTimersByTimeAsync(15000);
    expect(statusCalls()).toBe(after);
  });

  it("posts the run and shows a refusal beside the button", async () => {
    const world = makeWorld({
      replies: {
        "POST /check-research": () =>
          json({ error: "Today's token cap is spent." }, 429),
      },
    });
    const { calls } = await mountWith(world);
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    expect(await screen.findByText("Today's token cap is spent.")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST")).toBe(true);
  });
});

describe("drafts to review", () => {
  it("shows the range in words, the severity, the KEV chip and the gate result", async () => {
    await mountWith(
      makeWorld({
        checks: [
          check({
            definition: definition({ kev: { dateAdded: "2021-12-01" } }),
          }),
        ],
      }),
    );
    expect(
      screen.getByText("nginx: 1.18.0 up to, not including, 1.20.1"),
    ).toBeTruthy();
    expect(screen.getByText("High")).toBeTruthy();
    expect(screen.getByText("Known exploited")).toBeTruthy();
    expect(screen.getByText("Gate passed: 2 cases")).toBeTruthy();
    expect(screen.getByText("CVE-2021-23017")).toBeTruthy();
  });

  it("shows the gate's refusals on a draft that failed", async () => {
    await mountWith(
      makeWorld({
        checks: [
          check({
            gate: { passed: false, refusals: ["fires on 1.20.1", "second"] },
          }),
        ],
      }),
    );
    expect(screen.getByText("Gate refused: 2 reasons")).toBeTruthy();
    expect(
      screen.getByText(/fires on 1\.20\.1 and 1 more refusal/),
    ).toBeTruthy();
  });

  it("asks before approving, with the gate summary, then approves", async () => {
    const { calls } = await mountWith(makeWorld({ checks: [check()] }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Gate passed: 2 cases")).toBeTruthy();
    expect(patchCalls(calls)).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].body).toEqual({ action: "approve" });
    expect(patchCalls(calls)[0].url).toMatch(/\/checks\/1$/);
  });

  it("keeps the dialog open with the current status on a 409", async () => {
    await mountWith(
      makeWorld({
        checks: [check()],
        replies: {
          "PATCH /checks/1": () =>
            json({ error: "That check changed.", status: "rejected" }, 409),
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(
      await within(dialog).findByText(
        /That check changed\. It is rejected now\./,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it("asks before rejecting and changes nothing on Cancel", async () => {
    const { calls } = await mountWith(makeWorld({ checks: [check()] }));
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Reject this draft?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(patchCalls(calls)).toHaveLength(0);
  });

  it("edits in a dialog with the product, CVEs and range read-only", async () => {
    const { calls } = await mountWith(makeWorld({ checks: [check()] }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit check" });
    expect(within(dialog).getByText(/These are read-only/)).toBeTruthy();
    expect(within(dialog).queryByLabelText("Product")).toBeNull();

    const save = within(dialog).getByRole("button", {
      name: "Save and re-run the gate",
    });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "A clearer title" },
    });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    const body = patchCalls(calls)[0].body as { edit: Record<string, unknown> };
    expect(body.edit.title).toBe("A clearer title");
    expect(body.edit.severity).toBe("high");
    expect(Object.keys(body.edit).sort()).toEqual([
      "description",
      "explanation",
      "fixSteps",
      "references",
      "riskImpact",
      "severity",
      "title",
    ]);
  });

  it("shows before and after for each field an update proposal changes", async () => {
    await mountWith(
      makeWorld({
        checks: [
          check({
            proposal: "update",
            targetCheckId: "instance-nginx-cve-2021-23017",
            definition: definition({ severity: "critical" }),
            before: definition({ severity: "high" }),
          }),
        ],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("What this update changes")).toBeTruthy();
    expect(within(dialog).getByText("Before")).toBeTruthy();
    expect(within(dialog).getByText("After")).toBeTruthy();
    expect(within(dialog).getByText("high")).toBeTruthy();
    expect(within(dialog).getByText("critical")).toBeTruthy();
  });

  it("shows the finding, the gate cases, the model and the prompt version", async () => {
    await mountWith(makeWorld({ checks: [check()] }));
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        "The nginx resolver can write one byte past a buffer.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText("1.19.0 fires")).toBeTruthy();
    expect(
      within(dialog).getByText(/Written by test-model, prompt version 1/),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "About the gate" }),
    ).toBeTruthy();
  });

  it("prints advisory text as characters and links only https references", async () => {
    await mountWith(
      makeWorld({
        checks: [
          check({
            sources: [
              {
                source: "osv",
                advisoryId: "GHSA-aaaa-bbbb-cccc",
                cveIds: [],
                title: "<img src=x onerror=alert(1)>",
                summary: "<script>alert(2)</script> bold",
                references: [
                  "javascript:alert(3)",
                  "http://plain.example.test/a",
                  "https://safe.example.test/advisory",
                ],
              },
            ],
          }),
        ],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("<img src=x onerror=alert(1)>"),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(/<script>alert\(2\)<\/script> bold/),
    ).toBeTruthy();
    expect(dialog.querySelector("img")).toBeNull();
    expect(dialog.querySelector("script")).toBeNull();

    const links = [...dialog.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );
    expect(links).toContain("https://safe.example.test/advisory");
    expect(links.some((h) => h?.startsWith("javascript:"))).toBe(false);
    expect(links).not.toContain("http://plain.example.test/a");
    const safe = within(dialog).getByRole("link", {
      name: "https://safe.example.test/advisory",
    });
    expect(safe.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(
      within(dialog).getByText("javascript:alert(3)").closest("a"),
    ).toBeNull();
  });

  it("says when nothing is waiting", async () => {
    await mountWith();
    expect(screen.getByText("No drafts to review")).toBeTruthy();
  });
});

describe("instance checks", () => {
  const instance = (over: Parameters<typeof check>[0]) =>
    check({ proposal: "new", ...over });

  it("shows a superseded check in a notice and offers Delete only", async () => {
    await mountWith(
      makeWorld({
        checks: [
          instance({
            status: "superseded",
            supersededBy: "nginx-resolver-2021-23017",
            supersededIn: "4.1.0",
          }),
        ],
      }),
    );
    expect(
      screen.getByText(
        "VulnRadar 4.1.0 ships nginx-resolver-2021-23017 for CVE-2021-23017; this copy is off so scans do not report it twice.",
      ),
    ).toBeTruthy();
    const section = screen.getByText("Instance checks").closest("section")!;
    const labels = within(section)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(labels).toContain("Delete");
    for (const gone of ["Enable", "Edit", "Approve", "Propose upstream"]) {
      expect(labels).not.toContain(gone);
    }
    expect(within(section).queryByRole("switch")).toBeNull();
  });

  it("shows the upgrader's reason on a check that needs review", async () => {
    await mountWith(
      makeWorld({
        checks: [
          instance({
            status: "needs_review",
            notice:
              "ranges.0.introduced: String must contain at least 1 character",
          }),
        ],
      }),
    );
    expect(screen.getByText("Needs review", { selector: "p" })).toBeTruthy();
    expect(screen.getByText(/ranges\.0\.introduced/)).toBeTruthy();
  });

  it("asks before enabling, naming what changes for every scan", async () => {
    const { calls } = await mountWith(
      makeWorld({ checks: [instance({ status: "approved" })] }),
    );
    const section = screen.getByText("Instance checks").closest("section")!;
    fireEvent.click(within(section).getByRole("button", { name: "Enable" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText(
        "Findings from this check will appear in every scan on this server.",
      ),
    ).toBeTruthy();
    expect(patchCalls(calls)).toHaveLength(0);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Enable check" }),
    );
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].body).toEqual({ action: "enable" });
  });

  it("shows the gate's refusals in the dialog on a 422 and stays open", async () => {
    await mountWith(
      makeWorld({
        checks: [instance({ status: "approved" })],
        replies: {
          "PATCH /checks/1": () =>
            json(
              {
                error: "The gate has not passed for this version.",
                refusals: ["fires on 1.20.1"],
              },
              422,
            ),
        },
      }),
    );
    const section = screen.getByText("Instance checks").closest("section")!;
    fireEvent.click(within(section).getByRole("button", { name: "Enable" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Enable check" }),
    );
    expect(
      await within(dialog).findByText(/Gate: fires on 1\.20\.1/),
    ).toBeTruthy();
  });

  it("flips Disable straight back without asking", async () => {
    const { calls } = await mountWith(
      makeWorld({ checks: [instance({ status: "enabled" })] }),
    );
    const toggle = screen.getByRole("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await waitFor(() => expect(patchCalls(calls)).toHaveLength(1));
    expect(patchCalls(calls)[0].body).toEqual({ action: "disable" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks before deleting, and deletes on confirm", async () => {
    const { calls } = await mountWith(
      makeWorld({ checks: [instance({ status: "disabled" })] }),
    );
    const section = screen.getByText("Instance checks").closest("section")!;
    fireEvent.click(within(section).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete check" }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE")).toBe(true),
    );
  });
});

describe("proposals and Propose upstream", () => {
  it("opens an export with three kinds of block and says the app opens no pull request", async () => {
    const world = makeWorld({
      checks: [
        check({
          status: "approved",
          proposal: "upstream",
          targetCheckId: "nginx-resolver-2021-23017",
        }),
      ],
      replies: {
        "GET /export": () =>
          json({
            packEntry: '{ "id": "nginx-resolver" }',
            corpusFiles: [
              { path: "detections.json", content: "[]" },
              { path: "expect.json", content: "{}" },
            ],
            pullRequest: { title: "Add a check", body: "Why it matters." },
          }),
      },
    });
    const { calls } = await mountWith(world);
    fireEvent.click(screen.getByRole("button", { name: "Propose upstream" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Propose upstream",
    });
    expect(await within(dialog).findByText("The pack entry")).toBeTruthy();
    expect(within(dialog).getByText("The pull request text")).toBeTruthy();
    expect(
      within(dialog).getByText(/Corpus file: detections\.json/),
    ).toBeTruthy();
    expect(
      within(dialog).getAllByRole("button", { name: /^Copy / }),
    ).toHaveLength(4);
    expect(
      within(dialog).getByText(/does not open the pull request/),
    ).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith("/checks/1/export"))).toBe(true);
  });

  it("shows the server's reason when the export is refused", async () => {
    await mountWith(
      makeWorld({
        checks: [
          check({
            status: "approved",
            proposal: "upstream",
            targetCheckId: "x",
          }),
        ],
        replies: {
          "GET /export": () => json({ error: "Nothing to export yet." }, 409),
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Propose upstream" }));
    expect(await screen.findByText(/Nothing to export yet\./)).toBeTruthy();
  });
});

describe("matching advisories and the run log", () => {
  it("says each advisory's state in words", async () => {
    await mountWith(
      makeWorld({
        advisories: [
          advisory({
            advisoryId: "CVE-1",
            state: "covered",
            coveredBy: "nginx-builtin",
          }),
          advisory({ advisoryId: "CVE-2", state: "unprovable" }),
          advisory({ advisoryId: "CVE-3", state: "below-threshold" }),
          advisory({
            advisoryId: "CVE-4",
            state: "failed",
            stateNote: "model answer refused: markup",
          }),
          advisory({ advisoryId: "CVE-5", state: "draft-ready", kev: true }),
        ],
      }),
    );
    const table = within(await screen.findByRole("table"));
    expect(table.getByText("Covered by nginx-builtin")).toBeTruthy();
    expect(table.getByText("Range not provable")).toBeTruthy();
    expect(table.getByText("Below high")).toBeTruthy();
    expect(
      screen.getByText("Failed: model answer refused: markup"),
    ).toBeTruthy();
    expect(table.getAllByText("Known exploited").length).toBeGreaterThan(0);
  });

  it("prints a hostile advisory title as characters", async () => {
    await mountWith(
      makeWorld({
        advisories: [advisory({ title: "<b onmouseover=x>bold</b>" })],
      }),
    );
    expect(await screen.findByText("<b onmouseover=x>bold</b>")).toBeTruthy();
    expect(document.querySelector("b")).toBeNull();
  });

  it("asks before drafting now and posts the advisory id", async () => {
    const { calls } = await mountWith(
      makeWorld({ advisories: [advisory({ state: "below-threshold" })] }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Draft now" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Draft now" }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.url.endsWith("/check-research/advisories") &&
            JSON.stringify(c.body) ===
              JSON.stringify({ advisoryId: "CVE-2021-23017" }),
        ),
      ).toBe(true),
    );
  });

  it("sends the filters the admin picks", async () => {
    const { calls } = await mountWith(makeWorld({ advisories: [advisory()] }));
    await screen.findByText("Resolver issue");
    fireEvent.change(screen.getByLabelText("Filter by state"), {
      target: { value: "covered" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Known exploited only" }),
    );
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.url.includes("state=covered") && c.url.includes("kev=1"),
        ),
      ).toBe(true),
    );
  });

  it("lists the runs with each source by its name", async () => {
    await mountWith(
      makeWorld({
        runs: [
          {
            id: 7,
            trigger: "manual",
            status: "partial",
            startedAt: "2026-12-02T08:00:00Z",
            finishedAt: "2026-12-02T08:05:00Z",
            sources: {
              osv: { status: "ok", count: 120 },
              nvd: { status: "failed", count: 0, error: "rate limited" },
              kev: { status: "ok", count: 3 },
            },
            advisoriesSeen: 123,
            draftsCreated: 2,
            proposalsCreated: 1,
            tokensUsed: 4000,
            error: null,
          },
        ],
      }),
    );
    expect(
      await screen.findByText("OSV (incl. GitHub advisories): ok, 120"),
    ).toBeTruthy();
    expect(screen.getByText("NVD: failed, 0")).toBeTruthy();
    expect(screen.getByText("CISA KEV: ok, 3")).toBeTruthy();
    expect(screen.getByText("rate limited")).toBeTruthy();
    expect(
      screen.getByText(
        /123 advisories read, 2 drafts, 1 proposal, 4000 tokens used/,
      ),
    ).toBeTruthy();
  });

  it("has an empty state for each section", async () => {
    await mountWith();
    expect(screen.getByText("No instance checks yet")).toBeTruthy();
    expect(screen.getByText("No proposals")).toBeTruthy();
    expect(await screen.findByText("No advisories yet")).toBeTruthy();
    expect(await screen.findByText("No runs yet")).toBeTruthy();
  });
});

describe("when the panel cannot load", () => {
  it("says so and offers to try again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "Not allowed." }, 403)),
    );
    render(<CheckResearchManager />);
    expect(await screen.findByText("Not allowed.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
