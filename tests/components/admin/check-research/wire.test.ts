/**
 * The readers between the check research routes and the panel. The fixtures
 * answer in the routes' own shapes, so these pin the few places where the wire
 * and the panel differ.
 */
import { describe, it, expect } from "vitest";
import {
  STALE_RUN_MS,
  toAdvisory,
  toCheck,
  toExport,
  toRunPage,
  toStatus,
  withBefore,
} from "@/components/admin/features/check-research/wire";
import {
  advisory,
  check,
  definition,
  status,
  wireAdvisory,
  wireCheck,
  wireStatus,
} from "./_fixtures";

describe("toStatus", () => {
  it("reads a null interval as the schedule being off", () => {
    const raw = wireStatus(status());
    expect(toStatus(raw).schedule).toEqual({
      enabled: false,
      intervalHours: 0,
    });
    raw.schedule.intervalHours = 12;
    expect(toStatus(raw).schedule).toEqual({
      enabled: true,
      intervalHours: 12,
    });
  });

  it("is running only while the last run is open and not left over from a crash", () => {
    const raw = wireStatus(status({ running: true }));
    const now = Date.parse(raw.lastRun!.startedAt);
    expect(toStatus(raw, now + 60_000).running).toBe(true);
    expect(toStatus(raw, now + STALE_RUN_MS + 1).running).toBe(false);
    raw.lastRun!.status = "ok";
    expect(toStatus(raw, now).running).toBe(false);
  });
});

describe("toCheck", () => {
  it("turns a gate's cases into pass and fail by whether they fired as expected", () => {
    const raw = wireCheck(check());
    raw.gate = {
      passed: false,
      refusals: ["fires on 1.20.1", 4],
      cases: [
        { name: "1.19.0", expected: true, fired: true },
        { name: "1.20.1", expected: false, fired: true },
      ],
    };
    const gate = toCheck(raw).gate!;
    expect(gate.refusals).toEqual(["fires on 1.20.1"]);
    expect(gate.cases!.map((c) => [c.name, c.passed])).toEqual([
      ["1.19.0", true],
      ["1.20.1", false],
    ]);
  });

  it("keeps the source advisory keys for the dialog to look up", () => {
    expect(toCheck(wireCheck(check())).sourceKeys).toEqual([
      "nvd:CVE-2021-23017",
    ]);
  });
});

describe("withBefore", () => {
  it("gives an update proposal the definition of the check it changes", () => {
    const target = toCheck(
      wireCheck(check({ id: 1, status: "enabled", definition: definition() })),
    );
    const update = toCheck(
      wireCheck(
        check({
          id: 2,
          checkId: "instance-nginx-cve-2021-23017-update",
          proposal: "update",
          targetCheckId: target.checkId,
          definition: definition({ severity: "critical" }),
        }),
      ),
    );
    const [, changed] = withBefore([target, update]);
    expect(changed.before?.severity).toBe("high");
  });
});

describe("toAdvisory", () => {
  it("is known exploited by the date, and a listing raises a low rating to high", () => {
    const raw = wireAdvisory(advisory({ severity: "low", kev: true }));
    expect(toAdvisory(raw)).toMatchObject({ kev: true, severity: "high" });
    expect(toAdvisory({ ...raw, kevDate: null }).severity).toBe("low");
  });

  it("bands a CVSS score and ignores a rating it does not know", () => {
    const raw = wireAdvisory(advisory({ kev: false }));
    expect(toAdvisory({ ...raw, cvss: { score: 9.8 } }).severity).toBe(
      "critical",
    );
    expect(toAdvisory({ ...raw, dbSeverity: "moderate" }).severity).toBeNull();
  });
});

describe("toRunPage and toExport", () => {
  it("has more runs while the pages read so far are short of the total", () => {
    expect(toRunPage({ runs: [], page: 1, limit: 20, total: 21 }).hasMore).toBe(
      true,
    );
    expect(toRunPage({ runs: [], page: 2, limit: 20, total: 21 }).hasMore).toBe(
      false,
    );
  });

  it("unwraps the export", () => {
    const body = {
      export: {
        checkId: "x",
        packEntry: "{}",
        corpusFiles: [],
        pullRequest: { title: "t", body: "b" },
      },
    };
    expect(toExport(body)).toEqual({
      packEntry: "{}",
      corpusFiles: [],
      pullRequest: { title: "t", body: "b" },
    });
  });
});
