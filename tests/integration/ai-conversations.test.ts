import { it, expect, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import pool from "@/lib/database/db";
import { describeIntegration, createUser } from "./_db";

/**
 * Who is allowed to overwrite a stored AI conversation.
 *
 * The chat widget picks a session id client-side and POSTs the whole
 * conversation back after every exchange, upserting on that id. The upsert had
 * no predicate, so knowing another account's session id was enough to replace
 * their conversation's messages, and because the old DO UPDATE never touched
 * user_id the row kept the victim's identity: staff opening the admin panel
 * read attacker-written text under a real user's name.
 *
 * This is an ON CONFLICT target, a WHERE on a DO UPDATE and an empty
 * RETURNING, none of which a faked pool.query evaluates, so it belongs here
 * rather than in the unit tier (tests/README.md, "Two tiers, two rules").
 */

const upsert = (sessionId: string, userId: number | null, text: string) =>
  pool.query(
    `INSERT INTO ai_conversations (session_id, user_id, messages, created_at, last_message_at)
     VALUES ($1, $2, $3::jsonb, NOW(), NOW())
     ON CONFLICT (session_id) DO UPDATE
       SET messages = $3::jsonb,
           last_message_at = NOW(),
           user_id = COALESCE(ai_conversations.user_id, EXCLUDED.user_id)
       WHERE ai_conversations.user_id IS NULL
          OR ai_conversations.user_id = EXCLUDED.user_id
     RETURNING id, session_id`,
    [sessionId, userId, JSON.stringify([{ role: "user", content: text }])],
  );

const read = async (sessionId: string) => {
  const { rows } = await pool.query(
    `SELECT user_id, messages FROM ai_conversations WHERE session_id = $1`,
    [sessionId],
  );
  return rows[0] as
    | { user_id: number | null; messages: Array<{ content: string }> }
    | undefined;
};

const created: string[] = [];
const session = () => {
  const id = randomUUID();
  created.push(id);
  return id;
};

describeIntegration("ai_conversations upsert ownership", () => {
  afterEach(async () => {
    if (created.length === 0) return;
    await pool.query(
      // ::uuid[], not ::text[]. The column is UUID, and Postgres has no
      // uuid = text operator, so the text cast made the cleanup throw and
      // took the whole suite down with it.
      `DELETE FROM ai_conversations WHERE session_id = ANY($1::uuid[])`,
      [created.splice(0)],
    );
  });

  it("refuses to overwrite another account's conversation", async () => {
    const owner = await createUser();
    const attacker = await createUser();
    const id = session();

    await upsert(id, owner.id, "my private question");
    const result = await upsert(id, attacker.id, "planted text");

    // No row came back, which is what the route turns into a 404.
    expect(result.rows).toHaveLength(0);
    const row = await read(id);
    expect(row?.messages[0].content).toBe("my private question");
    expect(row?.user_id).toBe(owner.id);
  });

  it("refuses an anonymous overwrite of a signed-in conversation", async () => {
    // The cheapest version of the attack: no account needed at all.
    const owner = await createUser();
    const id = session();

    await upsert(id, owner.id, "my private question");
    expect((await upsert(id, null, "planted text")).rows).toHaveLength(0);
    expect((await read(id))?.messages[0].content).toBe("my private question");
  });

  it("lets the owner keep writing to their own conversation", async () => {
    const owner = await createUser();
    const id = session();

    await upsert(id, owner.id, "first");
    const result = await upsert(id, owner.id, "second");

    expect(result.rows).toHaveLength(1);
    expect((await read(id))?.messages[0].content).toBe("second");
  });

  it("lets a guest who signs in mid-conversation keep their own thread", async () => {
    // The reason the predicate cannot simply be "user_id = EXCLUDED.user_id":
    // the widget works signed out, and the same session id comes back with an
    // account attached the moment its owner logs in. Without the IS NULL arm
    // they would be locked out of their own conversation one message in.
    const user = await createUser();
    const id = session();

    await upsert(id, null, "asked while signed out");
    const result = await upsert(id, user.id, "asked after signing in");

    expect(result.rows).toHaveLength(1);
    const row = await read(id);
    expect(row?.user_id).toBe(user.id);
    expect(row?.messages[0].content).toBe("asked after signing in");
  });

  it("never moves a conversation off the account that already holds it", async () => {
    // COALESCE fills a NULL and nothing else, so adoption is one-way.
    const owner = await createUser();
    const id = session();

    await upsert(id, owner.id, "first");
    await upsert(id, owner.id, "second");

    expect((await read(id))?.user_id).toBe(owner.id);
  });
});

describeIntegration("chat events and reply feedback", () => {
  afterEach(async () => {
    if (created.length === 0) return;
    await pool.query(
      `DELETE FROM ai_conversations WHERE session_id = ANY($1::uuid[])`,
      [created.splice(0)],
    );
  });

  it("records an event on the reader's conversation, creating the row first", async () => {
    const { recordChatEvent } = await import("@/lib/ai/chat/conversation");
    const user = await createUser();
    const id = session();

    await recordChatEvent({
      sessionId: id,
      userId: user.id,
      messageIndex: 1,
      model: "test-model",
      provider: "Custom LLM",
      usage: { totalTokens: 120, estimated: false },
      finishReason: "stop",
      toolCalls: ["get_check"],
      error: null,
    });

    const { rows } = await pool.query(
      `SELECT e.message_index, e.tool_calls, c.user_id
         FROM ai_chat_events e
         JOIN ai_conversations c ON c.id = e.conversation_id
        WHERE c.session_id = $1`,
      [id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(user.id);
    expect(rows[0].tool_calls).toEqual(["get_check"]);
  });

  it("stores the tool audit in usage and leaves tool_calls as names", async () => {
    const { recordChatEvent } = await import("@/lib/ai/chat/conversation");
    const user = await createUser();
    const id = session();
    const toolAudit = [
      {
        name: "get_check",
        step: 1,
        ms: 12,
        outcome: "ok" as const,
        resultChars: 2048,
        arg: "hsts-missing",
      },
      {
        name: "get_scan",
        step: 2,
        ms: 0,
        outcome: "denied_budget" as const,
        resultChars: 0,
      },
    ];

    await recordChatEvent({
      sessionId: id,
      userId: user.id,
      messageIndex: 1,
      model: "test-model",
      provider: "Custom LLM",
      usage: { totalTokens: 120, estimated: false, toolAudit },
      finishReason: "stop",
      toolCalls: ["get_check", "get_scan"],
      error: null,
    });

    const { rows } = await pool.query(
      `SELECT e.tool_calls, e.usage
         FROM ai_chat_events e
         JOIN ai_conversations c ON c.id = e.conversation_id
        WHERE c.session_id = $1`,
      [id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].tool_calls).toEqual(["get_check", "get_scan"]);
    expect(rows[0].usage.toolAudit).toEqual(toolAudit);
    expect(rows[0].usage.totalTokens).toBe(120);
  });

  it("never writes an event onto another account's conversation", async () => {
    const { conversationIdFor } = await import("@/lib/ai/chat/conversation");
    const owner = await createUser();
    const other = await createUser();
    const id = session();

    await upsert(id, owner.id, "mine");
    expect(await conversationIdFor(id, other.id)).toBeNull();
    expect(await conversationIdFor(id, owner.id)).not.toBeNull();
  });

  it("keeps one vote per reader per reply, and a second vote replaces it", async () => {
    const owner = await createUser();
    const id = session();
    const { rows } = await upsert(id, owner.id, "q");
    const conversationId = rows[0].id as number;
    const vote = (rating: number) =>
      pool.query(
        `INSERT INTO ai_message_feedback
           (conversation_id, message_index, user_id, rating, comment)
         VALUES ($1, 1, $2, $3, NULL)
         ON CONFLICT (conversation_id, message_index, user_id) DO UPDATE
           SET rating = EXCLUDED.rating,
               comment = COALESCE(EXCLUDED.comment, ai_message_feedback.comment),
               created_at = NOW()`,
        [conversationId, owner.id, rating],
      );

    await vote(1);
    await vote(-1);

    const after = await pool.query(
      `SELECT rating FROM ai_message_feedback WHERE conversation_id = $1`,
      [conversationId],
    );
    expect(after.rows).toEqual([{ rating: -1 }]);
  });
});
