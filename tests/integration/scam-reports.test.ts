import { expect, it } from "vitest";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import { performDatabaseCleanup } from "@/lib/database/cleanup";
import pool from "@/lib/database/db";
import type { ReportKind } from "@/lib/scanner/scam/report-shared";
import {
  decideScamReport,
  listScamDecisions,
  listScamReports,
  recordScamReport,
  staffDecisionFor,
  withdrawScamDecision,
  type ReportAction,
} from "@/lib/scanner/scam/reports";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * The parts of the scam reports only Postgres can answer: the ON CONFLICT that
 * counts a second report, two people deciding at once, and the 180 days.
 */
const site = () => `${unique("shop")}.example`;

async function report(
  link: string,
  over: { kind?: ReportKind; note?: string; fromOwner?: boolean } = {},
): Promise<number> {
  const kind = over.kind ?? "scam";
  await recordScamReport({
    kind,
    url: new URL(link),
    type: kind === "scam" ? "fake-shop" : null,
    note: over.note ?? null,
    fromOwner: over.fromOwner ?? false,
  });
  return (await rowsOf(new URL(link).hostname)).at(-1)!.id;
}

async function rowsOf(host: string) {
  const { rows } = await pool.query(
    `SELECT id::int, kind, link, query_cut, note, from_owner, report_count, status, decided_by
       FROM scam_reports WHERE site = $1 ORDER BY id`,
    [host],
  );
  return rows;
}

async function decisionsOn(target: string) {
  const { rows } = await pool.query<{ verdict: string; live: boolean }>(
    `SELECT verdict, withdrawn_at IS NULL AS live FROM scam_decisions
      WHERE target = $1 ORDER BY id`,
    [target],
  );
  return rows;
}

const decide = (id: number, action: ReportAction, staffId: number) =>
  decideScamReport({ id, action, reason: null, staffId });

describeIntegration("scam reports", () => {
  it("counts a second report of a link on the open row", async () => {
    const host = site();
    await report(`https://sam:pw@${host}/a?token=s3cret#x`);
    await report(`https://${host}/a?token=other`, {
      note: `key ${["sk", "live", "51Hq8ZzAbCdEfGhIjKlMnOpQr"].join("_")}`,
      fromOwner: true,
    });
    await report(`https://${host}/a`, { note: "a later note" });
    await report(`https://${host}/a`, { kind: "not-scam" });
    const rows = await rowsOf(host);
    expect(rows).toMatchObject([
      {
        kind: "scam",
        link: `https://${host}/a`,
        query_cut: false,
        from_owner: true,
        report_count: 3,
        status: "new",
      },
      { kind: "not-scam", report_count: 1 },
    ]);
    expect(rows[0].note).toMatch(/^key /);
    expect(JSON.stringify(rows)).not.toMatch(/51Hq8ZzAbCd|s3cret|sam/);
  });

  it("opens a new row once the first report was decided", async () => {
    const host = site();
    const staff = await createUser({ role: "moderator" });
    const id = await report(`https://${host}/a`);
    await decide(id, "dismiss", staff.id);
    await report(`https://${host}/a`);
    expect((await rowsOf(host)).map((r) => r.status)).toEqual([
      "dismissed",
      "new",
    ]);
    expect(await decisionsOn(host)).toEqual([]);
  });

  it("lists the owner's report first, then the oldest", async () => {
    const hosts = [site(), site(), site()];
    await report(`https://${hosts[0]}/`);
    await report(`https://${hosts[1]}/`);
    await report(`https://${hosts[2]}/`, { fromOwner: true });
    const { rows, total } = await listScamReports(100, 0);
    expect(total).toBe(rows.length);
    expect(
      rows.filter((r) => hosts.includes(r.site)).map((r) => r.site),
    ).toEqual([hosts[2], hosts[0], hosts[1]]);
  });

  it("lets one of two people decide a report, and tells the other", async () => {
    const host = site();
    const [a, b] = [await createUser(), await createUser()];
    const id = await report(`https://${host}/a`);
    const outcomes = await Promise.all([
      decide(id, "confirm", a.id),
      decide(id, "clear", b.id),
    ]);
    expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
    expect(outcomes.find((o) => !o.ok)).toEqual({
      ok: false,
      refusal: "alreadyDecided",
    });
    const [decision, ...more] = await decisionsOn(host);
    expect(more).toEqual([]);
    const [row] = await rowsOf(host);
    expect(row.status).toBe(
      decision!.verdict === "scam" ? "confirmed" : "cleared",
    );
  });

  it("never keeps two live decisions about one site", async () => {
    const host = site();
    const staff = await createUser();
    const ids = [
      await report(`https://${host}/a`),
      await report(`https://${host}/b`),
      await report(`https://${host}/c`, { kind: "not-scam" }),
    ];
    const outcomes = await Promise.all(
      ids.map((id, i) => decide(id, i === 2 ? "clear" : "confirm", staff.id)),
    );
    // Whoever lost the race is told, and that report is still open.
    const statuses = (await rowsOf(host)).map((r) => r.status);
    outcomes.forEach((o, i) => {
      if (o.ok) expect(statuses[i]).not.toBe("new");
      else {
        expect(o.refusal).toBe("justDecided");
        expect(statuses[i]).toBe("new");
      }
    });
    const live = (await decisionsOn(host)).filter((d) => d.live);
    expect(live).toHaveLength(1);
  });

  it("changes nothing when a decision breaks half way", async () => {
    const host = site();
    const staff = await createUser();
    const first = await report(`https://${host}/a`);
    await decide(first, "confirm", staff.id);
    const second = await report(`https://${host}/b`);
    // No such account: the decision row itself is refused.
    await expect(decide(second, "clear", 2_000_000_000)).rejects.toThrow();
    expect(await decisionsOn(host)).toEqual([{ verdict: "scam", live: true }]);
    expect((await rowsOf(host)).at(-1)).toMatchObject({
      status: "new",
      decided_by: null,
    });
  });

  it("refuses a report that was deleted, and a page nobody can name", async () => {
    const staff = await createUser();
    const id = await report(`https://${site()}/a`);
    await pool.query("DELETE FROM scam_reports WHERE id = $1", [id]);
    expect(await decide(id, "confirm", staff.id)).toEqual({
      ok: false,
      refusal: "gone",
    });
    const video = await report("https://www.youtube.com/watch?v=abc");
    expect(await decide(video, "confirm", staff.id)).toEqual({
      ok: false,
      refusal: "notOnePage",
    });
    expect((await decide(video, "dismiss", staff.id)).ok).toBe(true);
    expect(await decisionsOn("www.youtube.com")).toEqual([]);
  });

  it("answers for the whole site, and stops once it is withdrawn", async () => {
    const host = site();
    const staff = await createUser();
    const id = await report(`https://${host}/a`);
    await decide(id, "confirm", staff.id);
    const ask = (...links: string[]) =>
      staffDecisionFor(links.map((l) => new URL(l)));
    expect(await ask(`https://www.${host}/other?x=1`)).toMatchObject({
      verdict: "scam",
    });
    // A confirmed scam anywhere on the way counts.
    expect(
      await ask(`https://${host}/`, "https://garden.example/"),
    ).toMatchObject({ verdict: "scam" });
    expect(await ask("https://garden.example/")).toBeNull();

    const { rows } = await listScamDecisions(host.toUpperCase(), 25, 0);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      scope: "site",
      target: host,
      decidedBy: staff.email,
    });
    expect(await withdrawScamDecision(rows[0]!.id)).toEqual({
      target: host,
      verdict: "scam",
    });
    expect(await withdrawScamDecision(rows[0]!.id)).toBeNull();
    expect(await ask(`https://${host}/`)).toBeNull();
  });

  it("counts a clearing for the last address only", async () => {
    const host = site();
    const staff = await createUser();
    await decide(await report(`https://${host}/a`), "clear", staff.id);
    const [own, other] = [
      new URL(`https://${host}/`),
      new URL("https://garden.example/"),
    ];
    expect(await staffDecisionFor([other, own])).toMatchObject({
      verdict: "clear",
    });
    expect(await staffDecisionFor([own, other])).toBeNull();
  });

  it("marks one page of a shared host and none of its neighbours", async () => {
    const staff = await createUser();
    const path = unique("p");
    await decide(await report(`https://bit.ly/${path}`), "confirm", staff.id);
    const verdictOf = async (link: string) =>
      (await staffDecisionFor([new URL(link)]))?.verdict;
    expect(await verdictOf(`http://www.bit.ly/${path}/`)).toBe("scam");
    expect(await verdictOf(`https://bit.ly/${path}x`)).toBeUndefined();
    expect(await verdictOf("https://bit.ly/")).toBeUndefined();
  });

  it("keeps a decision when the staff account is deleted", async () => {
    const host = site();
    const staff = await createUser();
    await decide(await report(`https://${host}/a`), "confirm", staff.id);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await deleteUserAccountData(client, staff.id);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    expect((await rowsOf(host))[0]).toMatchObject({
      status: "confirmed",
      decided_by: null,
    });
    const { rows } = await listScamDecisions(host, 25, 0);
    expect(rows).toMatchObject([{ target: host, decidedBy: null }]);
  });

  it("deletes a report 180 days after it was sent, and not its decision", async () => {
    const host = site();
    const staff = await createUser();
    const old = await report(`https://${host}/old`);
    await decide(old, "confirm", staff.id);
    await report(`https://${host}/kept`);
    const age = (path: string, days: number) =>
      pool.query(
        "UPDATE scam_reports SET created_at = NOW() - ($2 * INTERVAL '1 day') WHERE link = $1",
        [`https://${host}/${path}`, days],
      );
    await age("old", 181);
    await age("kept", 179);
    const stats = await performDatabaseCleanup();
    expect((await rowsOf(host)).map((r) => r.link)).toEqual([
      `https://${host}/kept`,
    ]);
    expect(stats.oldScamReports).toBeGreaterThanOrEqual(1);
    expect(await decisionsOn(host)).toHaveLength(1);
  });
});
