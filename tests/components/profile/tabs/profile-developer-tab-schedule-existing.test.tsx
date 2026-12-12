/**
 * POST /api/internal/schedules answers a site the owner already watches with
 * 200 { schedule, existing: true } instead of 201 and the new row. The Add
 * schedule handler read only res.ok, so that answer became a blank row with no
 * id or url and a "created" message for a schedule nobody made. Source-text, as
 * the other profile wiring tests are: the shell needs a whole session to mount.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { withCatalog } from "./developer/_catalog-source";

const SHELL = withCatalog(
  fs.readFileSync(
    path.resolve(
      __dirname,
      "../../../../components/profile/tabs/developer/use-schedules-manager.ts",
    ),
    "utf8",
  ),
);

const start = SHELL.indexOf("async function handleAddSchedule");
const add = SHELL.slice(start, SHELL.indexOf("async function", start + 10));

describe("handleAddSchedule", () => {
  it("adds a row only when the answer is a new schedule", () => {
    expect(add).toContain(
      "if (!data.existing) setSchedules((prev) => [data, ...prev]);",
    );
    expect(add).not.toMatch(/^\s*setSchedules\(\(prev\) => \[data/m);
  });

  it("says nothing was changed instead of reporting a created schedule", () => {
    expect(add).toContain("data.existing");
    expect(add).toContain(
      "You already have an active schedule for this site. Its settings were not changed.",
    );
    expect(add).toContain('title: "Schedule created"');
  });

  it("still clears the form for an existing answer", () => {
    const existingAt = add.indexOf("if (!data.existing)");
    expect(add.indexOf('setScheduleUrl("")')).toBeGreaterThan(existingAt);
  });
});
