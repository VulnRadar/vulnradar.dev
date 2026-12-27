import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import pool from "@/lib/database/db";
import { SQL_PAUSES } from "@/lib/scanner/active-probes/sqli-time";
import { describeIntegration } from "./_db";

/**
 * The timing probe asks a customer's database to wait. On a table of many rows
 * the wait has to happen once, not once per row, or one request would hold the
 * table for hours. Only a real query planner can say which it is.
 */
describeIntegration("the timing probe's pause on a table of 900 rows", () => {
  const [mysqlPause, postgresPause] = SQL_PAUSES.map((pause) => pause(1));

  const expectOnePause = (startedAt: number) => {
    const ms = performance.now() - startedAt;
    expect(ms).toBeGreaterThanOrEqual(950);
    expect(ms).toBeLessThan(5000);
  };

  it("happens once in PostgreSQL and keeps every row", async () => {
    const startedAt = performance.now();
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM generate_series(1, 900) AS t(id)
       WHERE id > 0 AND ${postgresPause}`,
    );
    expect(rows[0].n).toBe(900);
    expectOnePause(startedAt);
  });

  // CI starts the MySQL its runner comes with and sets this.
  it.skipIf(!process.env.INTEGRATION_MYSQL)(
    "happens once in MySQL and keeps every row",
    () => {
      const mysql = (sql: string) =>
        execFileSync("mysql", ["-uroot", "-N", "-e", sql], {
          encoding: "utf8",
          timeout: 15_000,
        }).trim();
      mysql(
        `CREATE DATABASE IF NOT EXISTS pause_check; USE pause_check;
         DROP TABLE IF EXISTS items; CREATE TABLE items (id INT PRIMARY KEY);
         INSERT INTO items WITH RECURSIVE n(id) AS
           (SELECT 1 UNION ALL SELECT id + 1 FROM n WHERE id < 900)
           SELECT id FROM n`,
      );
      const startedAt = performance.now();
      const count = mysql(
        `SELECT COUNT(*) FROM pause_check.items WHERE id > 0 AND ${mysqlPause}`,
      );
      expect(count).toBe("900");
      expectOnePause(startedAt);
    },
  );
});
