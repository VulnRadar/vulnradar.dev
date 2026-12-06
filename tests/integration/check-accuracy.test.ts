import { it, expect, afterAll } from "vitest";
import pool from "@/lib/database/db";
import {
  aggregateCheckAccuracy,
  assessCheckAccuracy,
} from "@/lib/scanner/check-accuracy";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * A check's accuracy is counted in hosts, from people's verdicts only; the
 * AI verifier's rows are read and counted apart (owner decision T2).
 *
 * The grouping (finding_id, finding_url, verdict, source), the `source`
 * column's default and the window filter are Postgres behaviour; a faked pool
 * answers the aggregate the same whichever columns the query names, so this is
 * the proof that the SQL and the host fold agree. The production case: the
 * `cookie-no-csrf-token` check had 57 rows from 4 hosts, and 53 of them were
 * one page of one Moodle site.
 */
const RULE = { thresholdPercent: 20, minSampleSize: 5 };
const seededUsers: number[] = [];

async function seedUser(): Promise<number> {
  const user = await createUser();
  seededUsers.push(user.id);
  return user.id;
}

function checkIdFor(prefix: string): string {
  return unique(prefix).replace(/[^a-z0-9-]/g, "");
}

async function verdict(
  userId: number,
  findingId: string,
  url: string,
  value: "false_positive" | "confirmed" | "not_applicable",
  source: "human" | "ai" = "human",
): Promise<void> {
  await pool.query(
    `INSERT INTO scan_finding_feedback
       (user_id, finding_id, finding_url, verdict, source)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, findingId, url, value, source],
  );
}

describeIntegration("check accuracy counts people's verdicts by host", () => {
  afterAll(async () => {
    if (seededUsers.length === 0) return;
    await pool.query(
      "DELETE FROM scan_finding_feedback WHERE user_id = ANY($1::int[])",
      [seededUsers],
    );
  });

  it("flags cookie-no-csrf-token on 3 false-positive hosts, however many pages and accounts they came from", async () => {
    const checkId = checkIdFor("cookie-no-csrf-token");
    const users = [await seedUser(), await seedUser(), await seedUser()];

    // One Moodle-like host: many pages, every account, plus its www twin.
    for (const [i, user] of users.entries()) {
      for (let page = 0; page < 5; page++) {
        await verdict(
          user,
          `${checkId}--moodle-${i}-${page}`,
          `https://moodle.example.test/course/${page}`,
          "false_positive",
        );
      }
    }
    await verdict(
      users[0],
      `${checkId}--moodle-www`,
      "https://www.moodle.example.test/",
      "false_positive",
    );
    await verdict(
      users[1],
      `${checkId}--b`,
      "https://b.example.test/",
      "false_positive",
    );
    await verdict(
      users[2],
      `${checkId}--c`,
      "https://c.example.test/",
      "false_positive",
    );
    await verdict(
      users[0],
      `${checkId}--d`,
      "https://d.example.test/",
      "confirmed",
    );
    await verdict(
      users[1],
      `${checkId}--e`,
      "https://e.example.test/",
      "confirmed",
    );
    await verdict(
      users[2],
      `${checkId}--f`,
      "https://f.example.test/",
      "not_applicable",
    );

    const counts = (await aggregateCheckAccuracy()).get(checkId)!;

    expect(counts).toMatchObject({
      falsePositive: 3,
      confirmed: 2,
      notApplicable: 1,
      total: 5,
      aiHosts: 0,
      humanRows: 21,
      aiRows: 0,
      humanUsers: 3,
      falsePositiveRate: 60,
      retired: false,
    });
    expect(assessCheckAccuracy(counts, "medium", RULE).flagged).toBe(true);
  });

  it("lets a person's verdict on a host override the AI's, and keeps AI-only hosts out of the rate", async () => {
    const checkId = checkIdFor("override");
    const person = await seedUser();
    const other = await seedUser();

    // The AI called this host a false positive; a person confirmed it.
    await verdict(
      other,
      `${checkId}--a`,
      "https://site.example.test/",
      "false_positive",
      "ai",
    );
    await verdict(
      person,
      `${checkId}--b`,
      "https://site.example.test/x",
      "confirmed",
    );
    // Four hosts only the AI has looked at.
    for (let i = 0; i < 4; i++) {
      await verdict(
        other,
        `${checkId}--ai${i}`,
        `https://ai${i}.example.test/`,
        "false_positive",
        "ai",
      );
    }

    const counts = (await aggregateCheckAccuracy()).get(checkId)!;

    expect(counts).toMatchObject({
      confirmed: 1,
      falsePositive: 0,
      total: 1,
      humanRows: 1,
      aiRows: 5,
      aiHosts: 4,
      aiFpHosts: 4,
      falsePositiveRate: 0,
    });
  });

  it("never flags a check on the AI's rows alone", async () => {
    const checkId = checkIdFor("ai-only");
    for (let i = 0; i < 12; i++) {
      await verdict(
        await seedUser(),
        `${checkId}--${i}`,
        `https://ai${i}.example.test/`,
        "false_positive",
        "ai",
      );
    }

    const counts = (await aggregateCheckAccuracy()).get(checkId)!;

    expect(counts).toMatchObject({
      total: 0,
      aiFpHosts: 12,
      falsePositiveRate: 0,
    });
    expect(assessCheckAccuracy(counts, "critical", RULE)).toMatchObject({
      flagged: false,
      neverConfirmed: false,
    });
  });

  it("marks an id this release no longer emits as retired and leaves it unflagged", async () => {
    const retiredId = "frame-busting-header-only";
    for (let i = 0; i < 6; i++) {
      await verdict(
        await seedUser(),
        `${retiredId}--${i}`,
        `https://retired${i}.example.test/`,
        "false_positive",
      );
    }

    const counts = (await aggregateCheckAccuracy()).get(retiredId)!;

    expect(counts.retired).toBe(true);
    expect(assessCheckAccuracy(counts, "medium", RULE).flagged).toBe(false);
  });
});
