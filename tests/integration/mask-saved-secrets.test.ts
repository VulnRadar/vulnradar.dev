import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import pool from "@/lib/database/db";
import { openStoredExport, sealStoredExport } from "@/lib/auth/stored-export";
import { runMaskSavedSecrets } from "../../scripts/maintenance/mask-saved-secrets.mjs";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * The cleanup of findings saved before 4.2.8, on rows read back: the dry run
 * writes nothing, an applied run leaves no made-up secret in any of the
 * columns, and nothing else in those rows moves.
 */
const PASSWORD = "Tr0ub4dor-Zebra-91";
const TOKEN = "q8Zr2LpX7vKd93NfTbWc61HsYmJg40Ua";
const ID = "sensitive-comments--abc123";

const FINDINGS = [
  {
    id: ID,
    title: "Sensitive comment",
    severity: "low",
    category: "content",
    description: 'Never write password = "hunter2-example" in a page.',
    evidence: `Found 1 comment:\n<!-- admin password: ${PASSWORD} -->`,
    evidenceExcerpts: [
      { label: "link", value: `https://x.test/?token=${TOKEN}`, line: 4 },
    ],
    aiReason: `The comment holds password: ${PASSWORD}`,
  },
  { id: "hsts-missing--1", severity: "low", evidence: "No header." },
];

describeIntegration("mask-saved-secrets", () => {
  const host = `${unique("mask")}.example.test`;
  const url = `https://${host}/`;
  let userId: number;
  let scanId: number;

  /** Every column the cleanup covers, as one text, exports opened. */
  async function saved(): Promise<string> {
    const parts: unknown[] = [];
    for (const [sql, param] of [
      [
        "SELECT findings, result_meta, notes FROM scan_history WHERE user_id = $1",
        userId,
      ],
      [
        "SELECT findings, result_meta FROM host_reputation WHERE host = $1",
        host,
      ],
      ["SELECT note FROM finding_remediation WHERE user_id = $1", userId],
      [
        "SELECT notes, ai_reason FROM scan_finding_feedback WHERE user_id = $1",
        userId,
      ],
    ] as const)
      parts.push((await pool.query(sql, [param])).rows);
    parts.push(JSON.parse(openStoredExport(await exported())!));
    return JSON.stringify(parts);
  }

  async function exported(): Promise<string> {
    const { rows } = await pool.query<{ data: string }>(
      "SELECT data FROM data_requests WHERE user_id = $1",
      [userId],
    );
    return rows[0].data;
  }

  beforeAll(async () => {
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    userId = (await createUser()).id;
    const meta = JSON.stringify({
      checksRun: 900,
      aiSummary: `Change the password: ${PASSWORD} today.`,
    });
    const findings = JSON.stringify(FINDINGS);
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO scan_history (user_id, url, findings, result_meta, notes)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [userId, url, findings, meta, `test login password=${PASSWORD}`],
    );
    scanId = rows[0].id;
    // More rows than one page of the cleanup, so it has to turn the page.
    await pool.query(
      `INSERT INTO scan_history (user_id, url, findings)
       SELECT $1, $2, $3::jsonb FROM generate_series(1, 5)`,
      [userId, url, findings],
    );
    await pool.query(
      `INSERT INTO host_reputation (host, danger_score, findings, result_meta, source_scan_id)
       VALUES ($1, 10, $2, $3, $4)`,
      [host, findings, meta, scanId],
    );
    await pool.query(
      `INSERT INTO finding_remediation (user_id, finding_id, finding_url, status, note)
       VALUES ($1, $2, $3, 'open', $4)`,
      [userId, ID, url, `rotate api_key=${TOKEN}`],
    );
    await pool.query(
      `INSERT INTO scan_finding_feedback (user_id, finding_id, finding_url, verdict, notes, ai_reason)
       VALUES ($1, $2, $3, 'confirmed', $4, $5)`,
      [
        userId,
        ID,
        url,
        `passwd: ${PASSWORD}`,
        `It shows password: ${PASSWORD}`,
      ],
    );
    await pool.query(
      "INSERT INTO data_requests (user_id, data) VALUES ($1, $2)",
      [
        userId,
        sealStoredExport(
          JSON.stringify({
            scans: [{ url, findings: FINDINGS, notes: `pwd=${PASSWORD}` }],
          }),
        ),
      ],
    );
    await pool.query(
      "INSERT INTO ai_conversations (session_id, user_id, messages) VALUES ($1, $2, $3)",
      [
        randomUUID(),
        userId,
        JSON.stringify([{ role: "user", content: `password: ${PASSWORD}` }]),
      ],
    );
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await pool.query("DELETE FROM host_reputation WHERE host = $1", [host]);
    await pool.query("DELETE FROM ai_conversations WHERE user_id = $1", [
      userId,
    ]);
    await pool.query("DELETE FROM scan_finding_feedback WHERE user_id = $1", [
      userId,
    ]);
    await pool.query("DELETE FROM users WHERE id = $1", [userId]);
  });

  it("only counts on a dry run, and never returns a value", async () => {
    const before = await saved();
    const result = await runMaskSavedSecrets(pool, { size: 2 });

    const changed = Object.fromEntries(
      result.places.map((p) => [p.name, p.changed]),
    );
    expect(changed["Saved scans"]).toBeGreaterThanOrEqual(6);
    for (const name of [
      "Public host reports",
      "Notes on findings",
      "Feedback and AI verdicts",
      "Saved exports",
      "Assistant chats",
    ])
      expect(changed[name], name).toBeGreaterThanOrEqual(1);
    expect(Object.fromEntries(result.checks)).toHaveProperty(
      "sensitive-comments",
    );
    expect(JSON.stringify(result)).not.toContain(PASSWORD);
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    expect(await saved()).toBe(before);
  });

  it("masks every saved copy, keeps the rest, and has nothing left to do", async () => {
    await runMaskSavedSecrets(pool, { apply: true, size: 2 });

    const after = await saved();
    expect(after).not.toContain(PASSWORD);
    expect(after).not.toContain(TOKEN);
    expect(await exported()).not.toMatch(/^\{/);

    const { rows } = await pool.query(
      "SELECT findings, result_meta FROM scan_history WHERE id = $1",
      [scanId],
    );
    expect(rows[0].findings[0]).toEqual({
      ...FINDINGS[0],
      evidence: "Found 1 comment:\n<!-- admin password: Tr**** -->",
      evidenceExcerpts: [
        { label: "link", value: "https://x.test/?token=q8Zr****40Ua", line: 4 },
      ],
      aiReason: "The comment holds password: Tr****",
    });
    expect(rows[0].findings[1]).toEqual(FINDINGS[1]);
    expect(rows[0].result_meta).toEqual({
      checksRun: 900,
      aiSummary: "Change the password: Tr**** today.",
    });

    // Chats are counted for the operator to decide on, never rewritten.
    const chat = await pool.query(
      "SELECT messages FROM ai_conversations WHERE user_id = $1",
      [userId],
    );
    expect(JSON.stringify(chat.rows)).toContain(PASSWORD);

    expect((await runMaskSavedSecrets(pool)).toChange).toBe(0);
  });
});
