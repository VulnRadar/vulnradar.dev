import pool from "@/lib/database/db";
import { normalizeDueAt, type RemediationStatus } from "./remediation";

export interface FindingStatusChange {
  status: RemediationStatus;
  /** Left out keeps the stored value, null clears it, here and below. */
  note?: string | null;
  notePublic?: boolean;
  assignee?: string | null;
  dueAt?: string | null;
}

export interface FindingStatusRow {
  status: RemediationStatus;
  note: string | null;
  note_public: boolean;
  assignee: string | null;
  due_at: Date | string | null;
  updated_at: Date | string;
}

/**
 * Records what the account did about one finding, on every scan of that
 * address. Null when it is open again: that is the absence of a row, so
 * setting it clears whatever was stored.
 *
 * A caller that only moves a finding along, a CI step marking it fixed, sends
 * the status alone, and the upsert used to write NULL over the note, the
 * assignee and the due date someone had typed in the dashboard.
 */
export async function setFindingStatus(
  userId: number,
  findingId: string,
  findingUrl: string,
  change: FindingStatusChange,
): Promise<FindingStatusRow | null> {
  if (change.status === "open") {
    await pool.query(
      `DELETE FROM finding_remediation
        WHERE user_id = $1 AND finding_id = $2 AND finding_url = $3`,
      [userId, findingId, findingUrl],
    );
    return null;
  }

  // A new note that does not say so is private, whatever the old one was.
  const setNote = change.note !== undefined;
  const row = await pool.query<FindingStatusRow>(
    `INSERT INTO finding_remediation
       (user_id, finding_id, finding_url, status, note, assignee, due_at, note_public)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $11)
     ON CONFLICT (user_id, finding_id, finding_url)
     DO UPDATE SET
       status = EXCLUDED.status,
       note = CASE WHEN $8::boolean THEN EXCLUDED.note ELSE finding_remediation.note END,
       assignee = CASE WHEN $9::boolean THEN EXCLUDED.assignee ELSE finding_remediation.assignee END,
       due_at = CASE WHEN $10::boolean THEN EXCLUDED.due_at ELSE finding_remediation.due_at END,
       note_public = CASE WHEN $12::boolean THEN EXCLUDED.note_public ELSE finding_remediation.note_public END,
       updated_at = NOW()
     RETURNING status, note, note_public, assignee, due_at, updated_at`,
    [
      userId,
      findingId,
      findingUrl,
      change.status,
      change.note ?? null,
      change.assignee ?? null,
      normalizeDueAt(change.dueAt),
      setNote,
      change.assignee !== undefined,
      change.dueAt !== undefined,
      change.notePublic ?? false,
      setNote || change.notePublic !== undefined,
    ],
  );

  return row.rows[0];
}
