import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { saveLateSubdomains } from "@/lib/scanner/subdomain-auto";
import { createUser, describeIntegration } from "./_db";

/**
 * The subdomain list a scan did not wait for, written into the stored result.
 * The claim is what the UPDATE does to the JSON: it adds the list, takes the
 * mark away, keeps everything else, and leaves a result without the mark alone.
 */
const found = {
  domain: "example.test",
  total: 1,
  reachable: 0,
  subdomains: [
    {
      subdomain: "api.example.test",
      url: "https://api.example.test",
      reachable: false,
      sources: ["crt.sh"],
    },
  ],
};

async function after(meta: object, sweep: typeof found | null) {
  const user = await createUser();
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history (user_id, url, status, scan_type, findings, summary, result_meta)
     VALUES ($1, 'https://example.test/', 'completed', 'web', '[]', '{}', $2)
     RETURNING id`,
    [user.id, meta],
  );
  await saveLateSubdomains(rows[0].id, Promise.resolve(sweep));
  const read = await pool.query(
    "SELECT result_meta FROM scan_history WHERE id = $1",
    [rows[0].id],
  );
  return read.rows[0].result_meta;
}

describeIntegration("saveLateSubdomains, against scan_history", () => {
  const marked = { sslGrade: "A", subdomainsSkipped: true };

  it("adds the list and takes the mark away", async () => {
    expect(await after(marked, found)).toEqual({
      sslGrade: "A",
      subdomains: found,
    });
  });

  it("takes the mark away when there was nothing to find", async () => {
    expect(await after(marked, { ...found, total: 0, subdomains: [] })).toEqual(
      { sslGrade: "A" },
    );
  });

  it("changes nothing when the lookup failed, or when there is no mark", async () => {
    expect(await after(marked, null)).toEqual(marked);
    expect(await after({ sslGrade: "A" }, found)).toEqual({ sslGrade: "A" });
  });
});
