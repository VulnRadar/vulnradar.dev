import { it, expect, afterAll } from "vitest";
import pool from "@/lib/database/db";
import {
  createUserNotification,
  listUnreadUserNotifications,
} from "@/lib/notifications/user-notifications";
import { describeIntegration, createUser } from "./_db";

/**
 * user_notifications.message_key and message_params against the real boot
 * schema. What a faked pool cannot say: that the columns exist on a booted
 * database, that the JSONB values come back as an object the client can hand
 * to its translator, and that a row written the old way still reads.
 */

const users: number[] = [];

describeIntegration("user_notifications keys", () => {
  afterAll(async () => {
    if (users.length > 0) {
      await pool.query("DELETE FROM users WHERE id = ANY($1)", [users]);
    }
  });

  it("returns the key and its values beside the English text", async () => {
    const user = await createUser();
    users.push(user.id);
    await createUserNotification({
      userId: user.id,
      type: "cert_expiry",
      title: "Certificate for example.com expires in 7 days",
      message: "Renew it before it lapses.",
      key: "notifications.certExpiry",
      params: { host: "example.com", days: 7 },
    });

    const [row] = await listUnreadUserNotifications(user.id);
    expect(row.title).toBe("Certificate for example.com expires in 7 days");
    expect(row.message_key).toBe("notifications.certExpiry");
    expect(row.message_params).toEqual({ host: "example.com", days: 7 });
  });

  it("reads a row written before keys with both columns null", async () => {
    const user = await createUser();
    users.push(user.id);
    await pool.query(
      `INSERT INTO user_notifications (user_id, type, title, message)
       VALUES ($1, 'support_reply', 'Support replied', 'Open the ticket to read it.')`,
      [user.id],
    );

    const [row] = await listUnreadUserNotifications(user.id);
    expect(row.message).toBe("Open the ticket to read it.");
    expect(row.message_key).toBeNull();
    expect(row.message_params).toBeNull();
  });

  it("holds a key of 100 characters and refuses a longer one", async () => {
    const user = await createUser();
    users.push(user.id);
    const insert = (key: string) =>
      pool.query(
        `INSERT INTO user_notifications (user_id, type, title, message, message_key)
         VALUES ($1, 'cert_expiry', 't', 'm', $2)`,
        [user.id, key],
      );
    await expect(insert("k".repeat(100))).resolves.toBeDefined();
    await expect(insert("k".repeat(101))).rejects.toThrow(/too long/i);
  });

  it("goes with the account", async () => {
    const user = await createUser();
    await createUserNotification({
      userId: user.id,
      type: "cert_expiry",
      title: "t",
      message: "m",
      key: "notifications.certExpiry",
      params: { host: "example.com" },
    });
    await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
    const { rows } = await pool.query(
      "SELECT 1 FROM user_notifications WHERE user_id = $1",
      [user.id],
    );
    expect(rows).toHaveLength(0);
  });
});
