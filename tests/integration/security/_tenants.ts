import { randomBytes, randomUUID } from "node:crypto";
import pool from "@/lib/database/db";
import { generateApiKey } from "@/lib/api/api-keys";
import { encryptWebhookSecret, storeWebhookUrl } from "@/lib/webhooks/secret";
import { createTeam, createUser, unique, type TestUser } from "../_db";
import { seedTicket } from "../_tickets";

/**
 * Two tenants and everything one of them owns, for the cross-tenant matrix.
 *
 * A owns one row of every per-user resource the API serves by id, and team T,
 * which the rows that can be team-shared are shared into. B is a stranger: a
 * user with a verified address, a team of their own and nothing of A's. The
 * matrix calls each route as B (and with no session, and as B made a viewer of
 * T, and finally as A) and asks the database afterwards whether anything of
 * A's moved.
 *
 * Every value a refusal must not echo back is unique to the run, so "the body
 * does not contain it" is a real assertion and not a coincidence of two
 * fixtures sharing a string.
 */

export interface Tenant extends TestUser {
  name: string;
}

export interface Tenants {
  a: Tenant;
  b: Tenant;
  /** Owns team TC, which invited A. Never signs in. */
  c: Tenant;
  /** A's team. B joins it as a viewer in the team pass. */
  teamId: number;
  teamName: string;
  /** B's own team, which B owns. */
  bTeamId: number;
  /** A third team, owned by C, holding an invitation addressed to A. */
  cTeamId: number;
  cTeamName: string;
  /** A's verified domain, shared with T. Every scan URL below is on it. */
  host: string;
  /** A private scan shared with T, with a live share link, a tag and a screenshot. */
  scan: {
    id: number;
    publicId: string;
    shareToken: string;
    notes: string;
    aiSummary: string;
    tag: string;
  };
  /** A private scan shared with nobody. */
  personalScan: { id: number; publicId: string };
  schedule: { id: number; url: string };
  webhook: { id: number; name: string; url: string; deliverySnippet: string };
  apiKey: { id: number; name: string; prefix: string };
  domain: { id: number };
  ticket: {
    id: number;
    subject: string;
    messageId: number;
    body: string;
    translation: string;
  };
  conversation: { id: number; sessionId: string; content: string };
  browserSessionId: string;
  /** An open invitation to T, for somebody who is neither A nor B. */
  invite: { id: number; email: string };
  /** An open invitation to TC addressed to A. */
  inviteToA: { id: number };
}

async function namedUser(label: string): Promise<Tenant> {
  const user = await createUser();
  const name = unique(label);
  await pool.query(
    `UPDATE users SET name = $1, email_verified_at = NOW() WHERE id = $2`,
    [name, user.id],
  );
  return { ...user, name };
}

async function addMember(teamId: number, userId: number, role: string) {
  await pool.query(
    `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)`,
    [teamId, userId, role],
  );
}

async function renameTeam(teamId: number, label: string): Promise<string> {
  const name = unique(label);
  await pool.query(`UPDATE teams SET name = $1 WHERE id = $2`, [name, teamId]);
  return name;
}

async function insertScan(
  userId: number,
  url: string,
  opts: {
    teamId: number | null;
    shareToken: string | null;
    notes: string;
    resultMeta: Record<string, unknown>;
  },
): Promise<{ id: number; publicId: string }> {
  const { rows } = await pool.query<{ id: number; public_id: string }>(
    `INSERT INTO scan_history
       (user_id, url, status, started_at, scanned_at, scan_type, summary,
        findings, findings_count, duration, team_id, is_public, share_token,
        share_publicly_listed, notes, result_meta)
     VALUES ($1, $2, 'completed', NOW(), NOW(), 'web',
             '{"critical":0,"high":0,"medium":0,"low":0,"info":0,"total":0}'::jsonb,
             '[]'::jsonb, 0, 1, $3, false, $4, false, $5, $6::jsonb)
     RETURNING id, public_id`,
    [
      userId,
      url,
      opts.teamId,
      opts.shareToken,
      opts.notes,
      JSON.stringify(opts.resultMeta),
    ],
  );
  if (opts.teamId !== null) {
    await pool.query(
      `INSERT INTO scan_history_teams (scan_id, team_id) VALUES ($1, $2)`,
      [rows[0].id, opts.teamId],
    );
  }
  return { id: rows[0].id, publicId: rows[0].public_id };
}

export async function seedTenants(): Promise<Tenants> {
  const a = await namedUser("alice");
  const b = await namedUser("bob");
  const c = await namedUser("carol");

  const teamId = await createTeam(a.id);
  await addMember(teamId, a.id, "owner");
  const teamName = await renameTeam(teamId, "team-a");
  const bTeamId = await createTeam(b.id);
  await addMember(bTeamId, b.id, "owner");
  await renameTeam(bTeamId, "team-b");
  const cTeamId = await createTeam(c.id);
  await addMember(cTeamId, c.id, "owner");
  const cTeamName = await renameTeam(cTeamId, "team-c");

  const host = `${unique("tenant-a")}.example.test`;

  const shareToken = randomBytes(32).toString("hex");
  const notes = unique("notes");
  const aiSummary = unique("summary");
  const scan = await insertScan(a.id, `https://${host}/`, {
    teamId,
    shareToken,
    notes,
    resultMeta: { aiSummary },
  });
  const tag = `t${randomBytes(4).toString("hex")}`;
  await pool.query(
    `INSERT INTO scan_tags (scan_id, user_id, tag, source) VALUES ($1, $2, $3, 'user')`,
    [scan.id, a.id, tag],
  );
  await pool.query(
    `INSERT INTO scan_screenshots (scan_id, image_data, content_type, width, height)
     VALUES ($1, $2, 'image/png', 1, 1)`,
    [scan.id, randomBytes(16)],
  );
  const personalScan = await insertScan(a.id, `https://${host}/personal`, {
    teamId: null,
    shareToken: null,
    notes: unique("notes"),
    resultMeta: {},
  });

  const scheduleUrl = `https://${host}/scheduled-${randomBytes(4).toString("hex")}`;
  const { rows: schedule } = await pool.query<{ id: number }>(
    `INSERT INTO scheduled_scans (user_id, team_id, url, frequency)
     VALUES ($1, $2, $3, 'weekly') RETURNING id`,
    [a.id, teamId, scheduleUrl],
  );

  // A private address: the owner's test delivery is refused by the SSRF
  // check before anything is sent, so the owner pass needs no network.
  const webhookUrl = `https://127.0.0.1/hooks/${unique("hook")}`;
  const webhookName = unique("hook-name");
  const stored = storeWebhookUrl(webhookUrl);
  const { rows: webhook } = await pool.query<{ id: number }>(
    `INSERT INTO webhooks (user_id, team_id, url, url_encrypted, url_host, name, type, secret)
     VALUES ($1, $2, $3, $4, $5, $6, 'generic', $7) RETURNING id`,
    [
      a.id,
      teamId,
      stored.url,
      stored.urlEncrypted,
      stored.urlHost,
      webhookName,
      encryptWebhookSecret(randomBytes(32).toString("hex")),
    ],
  );
  const deliverySnippet = unique("delivery-snippet");
  await pool.query(
    `INSERT INTO webhook_deliveries (webhook_id, event_type, http_status, response_snippet)
     VALUES ($1, 'scan.completed', 500, $2)`,
    [webhook[0].id, deliverySnippet],
  );

  const keyName = unique("key");
  const key = await generateApiKey(a.id, keyName);
  // A binding to clear, so the owner's reset-binding visibly changes the row.
  await pool.query(`UPDATE api_keys SET bound_ip = $1 WHERE id = $2`, [
    "203.0.113.7",
    key.id,
  ]);

  // Checked now, as the verify route leaves it: the owner tools re-run DNS on
  // a verification older than a day, and this host has no record to find.
  const { rows: domain } = await pool.query<{ id: number }>(
    `INSERT INTO domains (user_id, team_id, domain, status, verification_token, verified_at, last_checked_at)
     VALUES ($1, $2, $3, 'verified', $4, NOW(), NOW()) RETURNING id`,
    [a.id, teamId, host, randomBytes(24).toString("hex")],
  );
  // The owner's own block on the domain, so lifting it is a real change.
  await pool.query(
    `INSERT INTO access_rules (rule_type, value_type, value, description, reason, created_by)
     VALUES ('blacklist', 'url', LOWER($1), 'owner block', 'owner block', $2)`,
    [host, a.id],
  );

  const subject = unique("ticket");
  const ticketId = await seedTicket(a.id, {
    subject,
    lastMessageAt: new Date().toISOString(),
  });
  const body = unique("ticket-body");
  const translation = unique("ticket-de");
  const { rows: message } = await pool.query<{ id: number }>(
    `INSERT INTO support_ticket_messages (ticket_id, author_user_id, is_staff, body, body_locale, translations)
     VALUES ($1, $2, false, $3, 'en', $4::jsonb) RETURNING id`,
    [ticketId, a.id, body, JSON.stringify({ de: translation })],
  );
  // Shared with C, so there is a share for a stranger to try to remove.
  await pool.query(
    `INSERT INTO support_ticket_shares (ticket_id, shared_with_user_id, shared_by_user_id)
     VALUES ($1, $2, $3)`,
    [ticketId, c.id, a.id],
  );

  const sessionId = randomUUID();
  const content = unique("chat");
  const { rows: conversation } = await pool.query<{ id: number }>(
    `INSERT INTO ai_conversations (session_id, user_id, messages)
     VALUES ($1, $2, $3::jsonb) RETURNING id`,
    [sessionId, a.id, JSON.stringify([{ role: "user", content }])],
  );

  const browserSessionId = unique("bb-session");
  await pool.query(
    `INSERT INTO browser_sessions (id, user_id, expires_at)
     VALUES ($1, $2, NOW() + INTERVAL '5 minutes')`,
    [browserSessionId, a.id],
  );

  const inviteEmail = `${unique("invitee")}@example.test`;
  const { rows: invite } = await pool.query<{ id: number }>(
    `INSERT INTO team_invites (team_id, email, role, token, invited_by, expires_at)
     VALUES ($1, $2, 'viewer', $3, $4, NOW() + INTERVAL '7 days') RETURNING id`,
    [teamId, inviteEmail, randomBytes(32).toString("hex"), a.id],
  );
  const { rows: inviteToA } = await pool.query<{ id: number }>(
    `INSERT INTO team_invites (team_id, email, role, token, invited_by, expires_at)
     VALUES ($1, $2, 'viewer', $3, $4, NOW() + INTERVAL '7 days') RETURNING id`,
    [cTeamId, a.email, randomBytes(32).toString("hex"), c.id],
  );

  return {
    a,
    b,
    c,
    teamId,
    teamName,
    bTeamId,
    cTeamId,
    cTeamName,
    host,
    scan: { ...scan, shareToken, notes, aiSummary, tag },
    personalScan,
    schedule: { id: schedule[0].id, url: scheduleUrl },
    webhook: {
      id: webhook[0].id,
      name: webhookName,
      url: webhookUrl,
      deliverySnippet,
    },
    apiKey: { id: key.id, name: keyName, prefix: key.key_prefix },
    domain: { id: domain[0].id },
    ticket: {
      id: ticketId,
      subject,
      messageId: message[0].id,
      body,
      translation,
    },
    conversation: { id: conversation[0].id, sessionId, content },
    browserSessionId,
    invite: { id: invite[0].id, email: inviteEmail },
    inviteToA: { id: inviteToA[0].id },
  };
}

/** Put B on A's team with the role that may read team work and change none of it. */
export async function joinAsViewer(t: Tenants): Promise<void> {
  await addMember(t.teamId, t.b.id, "viewer");
}

/** A support-staff account, for the one route here that only staff may read. */
export async function createModerator(): Promise<Tenant> {
  const user = await namedUser("moderator");
  // totp_enabled so the staff two-factor rule passes whatever it is set to.
  await pool.query(
    `UPDATE users SET role = 'moderator', totp_enabled = true WHERE id = $1`,
    [user.id],
  );
  return user;
}

/**
 * Every value of A's that a refusal must not put in its body, labelled so a
 * failure names what leaked.
 */
export function privateValues(t: Tenants): Array<[string, string]> {
  return [
    ["A's email", t.a.email],
    ["A's name", t.a.name],
    ["A's domain and scan URLs", t.host],
    ["the scan's id", t.scan.publicId],
    ["the personal scan's id", t.personalScan.publicId],
    ["the share token", t.scan.shareToken],
    ["the scan's notes", t.scan.notes],
    ["the scan's AI summary", t.scan.aiSummary],
    ["the scan's tag", t.scan.tag],
    ["the webhook's name", t.webhook.name],
    ["the webhook's URL", t.webhook.url],
    ["the delivery's response", t.webhook.deliverySnippet],
    ["the API key's name", t.apiKey.name],
    ["the API key's prefix", t.apiKey.prefix],
    ["the ticket's subject", t.ticket.subject],
    ["the ticket's message", t.ticket.body],
    ["the message's translation", t.ticket.translation],
    ["the conversation's session id", t.conversation.sessionId],
    ["the conversation's content", t.conversation.content],
    ["the browser session's id", t.browserSessionId],
    ["A's team's name", t.teamName],
    ["the invitation's address", t.invite.email],
    ["the inviting team's name", t.cTeamName],
  ];
}

async function jsonRows(sql: string, params: unknown[]): Promise<unknown[]> {
  const { rows } = await pool.query<{ j: unknown }>(sql, params);
  return rows.map((row) => row.j);
}

/**
 * Everything of A's, read back whole. Taken before and after a refused call,
 * so a route that writes to A's data while answering 404 fails on the diff
 * rather than passing on its status code. to_jsonb keeps timestamps as the
 * strings Postgres prints, so equal rows compare equal.
 */
export async function snapshotOf(t: Tenants): Promise<Record<string, unknown>> {
  const scanIds = [t.scan.id, t.personalScan.id];
  const teamIds = [t.teamId, t.cTeamId];
  return {
    scans: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM scan_history x WHERE x.user_id = $1 ORDER BY x.id`,
      [t.a.id],
    ),
    scanTeams: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM scan_history_teams x
        WHERE x.scan_id = ANY($1::int[]) ORDER BY x.scan_id, x.team_id`,
      [scanIds],
    ),
    tags: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM scan_tags x WHERE x.scan_id = ANY($1::int[]) ORDER BY x.id`,
      [scanIds],
    ),
    dismissals: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM auto_tag_dismissals x
        WHERE x.scan_id = ANY($1::int[]) ORDER BY x.id`,
      [scanIds],
    ),
    screenshots: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM scan_screenshots x
        WHERE x.scan_id = ANY($1::int[]) ORDER BY x.scan_id`,
      [scanIds],
    ),
    schedules: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM scheduled_scans x WHERE x.user_id = $1 ORDER BY x.id`,
      [t.a.id],
    ),
    webhooks: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM webhooks x WHERE x.user_id = $1 ORDER BY x.id`,
      [t.a.id],
    ),
    deliveries: await jsonRows(
      `SELECT to_jsonb(d) AS j FROM webhook_deliveries d
         JOIN webhooks w ON w.id = d.webhook_id
        WHERE w.user_id = $1 ORDER BY d.id`,
      [t.a.id],
    ),
    apiKeys: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM api_keys x WHERE x.user_id = $1 ORDER BY x.id`,
      [t.a.id],
    ),
    domains: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM domains x WHERE x.user_id = $1 ORDER BY x.id`,
      [t.a.id],
    ),
    accessRules: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM access_rules x WHERE LOWER(x.value) = LOWER($1) ORDER BY x.id`,
      [t.host],
    ),
    tickets: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM support_tickets x WHERE x.user_id = $1 ORDER BY x.id`,
      [t.a.id],
    ),
    ticketMessages: await jsonRows(
      `SELECT to_jsonb(m) AS j FROM support_ticket_messages m
         JOIN support_tickets s ON s.id = m.ticket_id
        WHERE s.user_id = $1 ORDER BY m.id`,
      [t.a.id],
    ),
    ticketShares: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM support_ticket_shares x
         JOIN support_tickets s ON s.id = x.ticket_id
        WHERE s.user_id = $1 ORDER BY x.ticket_id, x.shared_with_user_id`,
      [t.a.id],
    ),
    conversations: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM ai_conversations x WHERE x.user_id = $1 ORDER BY x.id`,
      [t.a.id],
    ),
    browserSessions: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM browser_sessions x WHERE x.user_id = $1 ORDER BY x.id`,
      [t.a.id],
    ),
    teams: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM teams x WHERE x.id = ANY($1::int[]) ORDER BY x.id`,
      [teamIds],
    ),
    teamMembers: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM team_members x
        WHERE x.team_id = ANY($1::int[]) ORDER BY x.team_id, x.user_id`,
      [teamIds],
    ),
    invites: await jsonRows(
      `SELECT to_jsonb(x) AS j FROM team_invites x
        WHERE x.team_id = ANY($1::int[]) ORDER BY x.id`,
      [teamIds],
    ),
  };
}

/**
 * Remove a world. Deleting the users cascades to everything they own; the
 * access rule is keyed by value, not by owner, so it goes explicitly, and the
 * teams go first so no ownership foreign key is left to argue with.
 */
export async function dropTenants(t: Tenants, extraUserIds: number[] = []) {
  await pool.query(`DELETE FROM access_rules WHERE LOWER(value) = LOWER($1)`, [
    t.host,
  ]);
  await pool.query(`DELETE FROM teams WHERE id = ANY($1::int[])`, [
    [t.teamId, t.bTeamId, t.cTeamId],
  ]);
  await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [
    [t.a.id, t.b.id, t.c.id, ...extraUserIds],
  ]);
}
