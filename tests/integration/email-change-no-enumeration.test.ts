import { createHash } from "node:crypto";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * Asking to move an account to an address another account holds, against the
 * real schema.
 *
 * PATCH /auth/update used to answer that with 409 "Email is already in use.",
 * so any signed-in account could test whether an address had an account. Now
 * it answers as it does for a free address and holds the address as pending,
 * and the only difference is the mail: the holder gets a notice and no link,
 * so the change can never complete. The unit tier proves the answers match;
 * this proves what Postgres keeps: the other account untouched, no token
 * minted, and the per-address mail limit as one rate_limits row.
 */

const cookieJar = new Map<string, string>();
const headerJar = new Map<string, string>([["user-agent", "integration"]]);

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => {
      cookieJar.set(name, value);
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  }),
  headers: async () => ({
    get: (name: string) => headerJar.get(name.toLowerCase()) ?? null,
  }),
}));

// A different client address per request, so the per-IP re-auth bucket is
// not what limits these requests.
let ipCounter = 0;
vi.mock("@/lib/api/request-utils", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/api/request-utils")>();
  return {
    ...actual,
    getClientIp: async () => {
      ipCounter += 1;
      return `198.51.100.${(ipCounter % 250) + 1}`;
    },
  };
});

const sentMail: { to: string; subject: string; text: string }[] = [];
vi.mock("@/lib/email/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/email")>();
  return {
    ...actual,
    isEmailConfigured: () => true,
    sendEmail: async (params: {
      to: string;
      subject?: string;
      text?: string;
    }) => {
      sentMail.push({
        to: params.to,
        subject: params.subject ?? "",
        text: params.text ?? "",
      });
    },
  };
});

const { createSession } = await import("@/lib/auth");
const { hashPassword } = await import("@/lib/auth/password-hash");
const { POST: verifyEmail } =
  await import("@/app/api/internal/auth/verify-email/route");
const { PATCH: updateProfile } =
  await import("@/app/api/internal/auth/update/route");

const PASSWORD = "Kestrel-Vellum-Orbit-73%";
const NOTICE_SUBJECT = "Someone tried to use this address on VulnRadar";
let passwordHash: string;

beforeEach(async () => {
  sentMail.length = 0;
  cookieJar.clear();
  passwordHash ??= await hashPassword(PASSWORD);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The mail goes out after the answer; give the background step time to end. */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 300));
}

async function verifiedAccount() {
  const user = await createUser();
  await pool.query(
    "UPDATE users SET password_hash = $1, email_verified_at = NOW() WHERE id = $2",
    [passwordHash, user.id],
  );
  return user;
}

function changeEmail(email: string) {
  return updateProfile(
    new NextRequest("http://localhost/api/v3/auth/update", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        "user-agent": "integration",
      },
      body: JSON.stringify({ email, currentPassword: PASSWORD }),
    }),
  );
}

async function signIn(userId: number) {
  cookieJar.clear();
  await createSession(userId, "198.51.100.1", "integration");
}

async function accountRow(userId: number) {
  const { rows } = await pool.query(
    `SELECT email, email_verified_at, pending_email, password_hash,
            (SELECT COUNT(*)::int FROM sessions WHERE user_id = users.id) AS sessions
       FROM users WHERE id = $1`,
    [userId],
  );
  return rows[0];
}

const targetKey = (address: string) =>
  `email-change-target:${createHash("sha256").update(address).digest("hex")}`;

async function targetRows(address: string) {
  const { rows } = await pool.query<{ count: number }>(
    'SELECT "count" FROM rate_limits WHERE key = $1',
    [targetKey(address)],
  );
  return rows;
}

/** Moves the address's bucket a day back, as if the window had passed. */
async function endTargetWindow(address: string) {
  await pool.query(
    "UPDATE rate_limits SET window_start = window_start - INTERVAL '1 day' WHERE key = $1",
    [targetKey(address)],
  );
}

describeIntegration(
  "an email change to an address another account holds",
  () => {
    it("leaves the other account alone, mints no link, and sends one notice a window", async () => {
      const holder = await verifiedAccount();
      await createSession(holder.id, "198.51.100.2", "integration");
      const requester = await verifiedAccount();
      const address = holder.email.toLowerCase();
      const holderBefore = await accountRow(holder.id);
      expect(holderBefore.sessions).toBe(1);

      await signIn(requester.id);
      const first = await changeEmail(holder.email.toUpperCase());
      expect(first.status).toBe(200);
      expect((await first.json()).pendingEmail).toBe(address);
      await vi.waitFor(() =>
        expect(sentMail.filter((m) => m.to === address)).toHaveLength(1),
      );

      expect(await accountRow(holder.id)).toEqual(holderBefore);
      expect((await accountRow(requester.id)).pending_email).toBe(address);
      const tokens = await pool.query(
        "SELECT id FROM email_verification_tokens WHERE user_id = $1",
        [requester.id],
      );
      expect(tokens.rows).toHaveLength(0);
      expect(sentMail[0].subject).toBe(NOTICE_SUBJECT);
      expect(sentMail[0].text).not.toMatch(/verify-email/);
      expect(sentMail[0].text).not.toContain(requester.email);
      expect(await targetRows(address)).toEqual([{ count: 1 }]);

      // Again inside the window: the same answer, no second mail, and still the
      // one row, since a refused attempt writes nothing.
      await signIn(requester.id);
      const second = await changeEmail(address);
      expect(second.status).toBe(200);
      await settle();
      expect(sentMail.filter((m) => m.to === address)).toHaveLength(1);
      expect(await targetRows(address)).toEqual([{ count: 1 }]);

      // Once the window has passed it is sent again.
      await endTargetWindow(address);
      await signIn(requester.id);
      expect((await changeEmail(address)).status).toBe(200);
      await vi.waitFor(() =>
        expect(sentMail.filter((m) => m.to === address)).toHaveLength(2),
      );
      expect(sentMail.every((m) => m.subject === NOTICE_SUBJECT)).toBe(true);
      expect(await accountRow(holder.id)).toEqual(holderBefore);
    });

    it("issues a real link once the address is free again", async () => {
      const holder = await verifiedAccount();
      const requester = await verifiedAccount();
      const address = holder.email.toLowerCase();

      await signIn(requester.id);
      expect((await changeEmail(address)).status).toBe(200);
      await vi.waitFor(() =>
        expect(sentMail.filter((m) => m.to === address)).toHaveLength(1),
      );

      // The holder moves away, and the address's mail window has passed.
      await pool.query("UPDATE users SET email = $1 WHERE id = $2", [
        `${unique("moved-away")}@example.test`,
        holder.id,
      ]);
      await endTargetWindow(address);

      await signIn(requester.id);
      expect((await changeEmail(address)).status).toBe(200);
      const token = await vi.waitFor(() => {
        const hit = sentMail
          .filter((m) => m.to === address)
          .map((m) => /\/verify-email\?token=([0-9a-f]{64})/.exec(m.text)?.[1])
          .find(Boolean);
        expect(hit).toBeTruthy();
        return hit as string;
      });

      const res = await verifyEmail(
        new NextRequest("http://localhost/api/v3/auth/verify-email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        }),
      );
      expect(res.status).toBe(200);
      expect((await res.json()).emailChanged).toBe(true);
      const after = await accountRow(requester.id);
      expect(after.email).toBe(address);
      expect(after.pending_email).toBeNull();
      expect(after.email_verified_at).not.toBeNull();
    });

    // Asking again inside the window mails nothing, so the repeat must not
    // kill the link the first request mailed, or the owner is left with none.
    it("keeps the first link working when the same change is asked for again", async () => {
      const requester = await verifiedAccount();
      const address = `${unique("again")}@example.test`;
      const linkTo = () =>
        sentMail
          .filter((m) => m.to === address)
          .map((m) => /\/verify-email\?token=([0-9a-f]{64})/.exec(m.text)?.[1])
          .filter((t): t is string => Boolean(t));

      await signIn(requester.id);
      expect((await changeEmail(address)).status).toBe(200);
      const [token] = await vi.waitFor(() => {
        expect(linkTo()).toHaveLength(1);
        return linkTo();
      });

      await signIn(requester.id);
      expect((await changeEmail(address)).status).toBe(200);
      await settle();
      expect(linkTo()).toHaveLength(1);

      const res = await verifyEmail(
        new NextRequest("http://localhost/api/v3/auth/verify-email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        }),
      );
      expect(res.status).toBe(200);
      expect((await res.json()).emailChanged).toBe(true);
      expect((await accountRow(requester.id)).email).toBe(address);
    });
  },
);
