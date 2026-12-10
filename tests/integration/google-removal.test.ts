import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import {
  clearSettings,
  createUser,
  describeIntegration,
  setSettings,
  unique,
} from "./_db";
import {
  makeCookieStore,
  makeHeaderStore,
} from "../app/api/internal/auth/_test-harness";

/**
 * Google sign-in removed in 4.0, against the real boot schema.
 *
 * What a faked pool cannot say: which accounts the one clearing UPDATE marks
 * google_removed and which keep another provider, that it really empties the
 * four columns and the Google avatars and touches nothing the second time,
 * that the widened CHECK on lifecycle_emails takes the new kind, that an
 * account with no password at all gets a reset link, sets a password and
 * signs in with it, and that the notice job's claim holds across two passes.
 */

const { store: cookieStore } = makeCookieStore();
const { store: headerStore } = makeHeaderStore({ "user-agent": "integration" });
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => headerStore),
}));

// A fresh address per request keeps the per-IP buckets from filling up.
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
    getUserAgent: async () => "integration",
  };
});

vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(async () => true),
}));

// Every mail the routes and the notice job send, so the reset link can be
// read back out of it.
const sent: { to: string; text: string; template?: string }[] = [];
vi.mock("@/lib/email/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/email")>();
  return {
    ...actual,
    isEmailConfigured: () => true,
    sendEmail: async (params: {
      to: string;
      text: string;
      template?: string;
    }) => {
      sent.push(params);
    },
  };
});

const { GOOGLE_REMOVAL_SQL } =
  await import("@/lib/database/schema/google-removal.mjs");
const { POST: forgotPassword } =
  await import("@/app/api/internal/auth/forgot-password/route");
const { POST: resetPassword } =
  await import("@/app/api/internal/auth/reset-password/route");
const { POST: login } = await import("@/app/api/internal/auth/login/route");
const { runGoogleRemovedNotice } =
  await import("@/lib/notifications/google-removed-notice");

const NEW_PASSWORD = "Kestrel-Vellum-Orbit-73%";
const GOOGLE_AVATAR = "https://lh3.googleusercontent.com/a/abc=s96-c";
const OTHER_AVATAR = "https://avatars.githubusercontent.com/u/1";

const created: number[] = [];

interface Shape {
  password?: boolean;
  authProvider?: string;
  google?: boolean;
  githubEmail?: "own" | "other";
  discordId?: boolean;
  discordConnection?: boolean;
  avatar?: string | null;
  verified?: boolean;
}

/** An account in one of the shapes the clear has to tell apart. */
async function account(shape: Shape) {
  const user = await createUser();
  created.push(user.id);
  await pool.query(
    `UPDATE users SET
       auth_provider = $2,
       password_hash = CASE WHEN $3::boolean THEN password_hash ELSE NULL END,
       google_id = CASE WHEN $4::boolean THEN $5 END,
       google_email = CASE WHEN $4::boolean THEN email END,
       google_name = CASE WHEN $4::boolean THEN 'G' END,
       google_avatar_url = CASE WHEN $4::boolean THEN $6 END,
       github_id = CASE WHEN $7::text IS NOT NULL THEN $8 END,
       github_email = CASE WHEN $7 = 'own' THEN email WHEN $7 = 'other' THEN 'elsewhere@example.test' END,
       discord_id = CASE WHEN $9::boolean THEN $10 END,
       avatar_url = $11,
       email_verified_at = CASE WHEN $12::boolean THEN NOW() END
     WHERE id = $1`,
    [
      user.id,
      shape.authProvider ?? "google",
      shape.password ?? false,
      shape.google ?? true,
      unique("g").slice(-60),
      GOOGLE_AVATAR,
      shape.githubEmail ?? null,
      unique("h").slice(-60),
      shape.discordId ?? false,
      unique("d").slice(-60),
      shape.avatar === undefined ? null : shape.avatar,
      shape.verified ?? true,
    ],
  );
  if (shape.discordConnection) {
    await pool.query(
      `INSERT INTO discord_connections (user_id, discord_id, discord_username, access_token)
       VALUES ($1, $2, 'someone', 'not-a-ciphertext')`,
      [user.id, unique("c").slice(-60)],
    );
  }
  return user;
}

async function row(id: number) {
  const { rows } = await pool.query<{
    auth_provider: string | null;
    google_id: string | null;
    google_email: string | null;
    google_name: string | null;
    google_avatar_url: string | null;
    avatar_url: string | null;
    updated_at: Date;
  }>(
    `SELECT auth_provider, google_id, google_email, google_name,
            google_avatar_url, avatar_url, updated_at
       FROM users WHERE id = $1`,
    [id],
  );
  return rows[0];
}

afterAll(async () => {
  if (created.length > 0) {
    await pool.query("DELETE FROM users WHERE id = ANY($1)", [created]);
  }
  await clearSettings();
});

describeIntegration("the Google data clear", () => {
  it("marks only the accounts Google was the only way into, and gives the rest their remaining provider", async () => {
    const only = await account({});
    const withPassword = await account({ password: true });
    const withOwnGithub = await account({ githubEmail: "own" });
    const withStrangerGithub = await account({ githubEmail: "other" });
    const withDiscordId = await account({ discordId: true });
    const withDiscordConnection = await account({ discordConnection: true });
    const passwordLinkedGoogle = await account({
      authProvider: "password",
      password: true,
    });
    const legacyNoId = await account({ google: false });

    await pool.query(GOOGLE_REMOVAL_SQL);

    expect((await row(only.id)).auth_provider).toBe("google_removed");
    expect((await row(legacyNoId.id)).auth_provider).toBe("google_removed");
    expect((await row(withPassword.id)).auth_provider).toBe("password");
    expect((await row(withOwnGithub.id)).auth_provider).toBe("github");
    // A linked GitHub that never proved the account's address does not take
    // the slot a password reset leaves alone.
    expect((await row(withStrangerGithub.id)).auth_provider).toBe("password");
    expect((await row(withDiscordId.id)).auth_provider).not.toBe(
      "google_removed",
    );
    expect((await row(withDiscordConnection.id)).auth_provider).not.toBe(
      "google_removed",
    );
    expect((await row(passwordLinkedGoogle.id)).auth_provider).toBe("password");
  });

  it("empties the four Google columns and the Google avatar, and leaves any other avatar", async () => {
    const googleAvatar = await account({ avatar: GOOGLE_AVATAR });
    const otherAvatar = await account({ password: true, avatar: OTHER_AVATAR });
    const lookalike = await account({
      password: true,
      avatar: "https://googleusercontent.com.evil.example/a.png",
    });

    await pool.query(GOOGLE_REMOVAL_SQL);

    for (const id of [googleAvatar.id, otherAvatar.id, lookalike.id]) {
      const after = await row(id);
      expect(after.google_id).toBeNull();
      expect(after.google_email).toBeNull();
      expect(after.google_name).toBeNull();
      expect(after.google_avatar_url).toBeNull();
    }
    expect((await row(googleAvatar.id)).avatar_url).toBeNull();
    expect((await row(otherAvatar.id)).avatar_url).toBe(OTHER_AVATAR);
    expect((await row(lookalike.id)).avatar_url).toBe(
      "https://googleusercontent.com.evil.example/a.png",
    );
  });

  it("touches no row the second time", async () => {
    const only = await account({});
    const withPassword = await account({ password: true });
    await pool.query(GOOGLE_REMOVAL_SQL);
    const first = [await row(only.id), await row(withPassword.id)];

    await pool.query(GOOGLE_REMOVAL_SQL);

    // users.updated_at has a BEFORE UPDATE trigger, so a row the statement
    // matched again would carry a new timestamp.
    expect([await row(only.id), await row(withPassword.id)]).toEqual(first);
  });
});

describeIntegration("lifecycle_emails takes the notice's kind", () => {
  it("accepts google_removed", async () => {
    const user = await createUser();
    created.push(user.id);
    const { rows } = await pool.query(
      `INSERT INTO lifecycle_emails (user_id, kind, subject_key)
       VALUES ($1, 'google_removed', 'notice')
       ON CONFLICT DO NOTHING RETURNING user_id`,
      [user.id],
    );
    expect(rows).toHaveLength(1);
  });
});

describeIntegration("a Google-only account is not locked out", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it("gets a reset link, sets a password, and signs in with it", async () => {
    const user = await account({});
    await pool.query(GOOGLE_REMOVAL_SQL);
    expect((await row(user.id)).auth_provider).toBe("google_removed");

    const asked = await forgotPassword(
      new NextRequest("http://localhost/api/v3/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: user.email }),
      }),
    );
    expect(asked.status).toBe(200);
    await new Promise((resolve) => setImmediate(resolve));
    const mail = sent.find((m) => m.to === user.email);
    const token = mail?.text.match(
      /reset-password\?token=([A-Za-z0-9_-]+)/,
    )?.[1];
    expect(token).toBeTruthy();

    const reset = await resetPassword(
      new NextRequest("http://localhost/api/v3/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password: NEW_PASSWORD }),
      }),
    );
    expect(reset.status).toBe(200);
    expect((await row(user.id)).auth_provider).toBe("password");

    const signedIn = await login(
      new NextRequest("http://localhost/api/v3/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: user.email, password: NEW_PASSWORD }),
      }),
    );
    expect(signedIn.status).toBe(200);
    const { rows } = await pool.query(
      "SELECT 1 FROM sessions WHERE user_id = $1",
      [user.id],
    );
    expect(rows).toHaveLength(1);
  }, 60_000);
});

describeIntegration("the notice job", () => {
  beforeEach(async () => {
    sent.length = 0;
    await setSettings({ FEATURE_EMAIL_NOTIFICATIONS: true });
  });

  it("claims each Google-only account once, and a second pass sends it nothing", async () => {
    const user = await account({});
    const unverified = await account({ verified: false });
    await pool.query(GOOGLE_REMOVAL_SQL);

    await runGoogleRemovedNotice();
    await runGoogleRemovedNotice();

    const toUser = sent.filter((m) => m.to === user.email);
    expect(toUser).toHaveLength(1);
    expect(toUser[0].template).toBe("googleRemovedNotice");
    expect(sent.some((m) => m.to === unverified.email)).toBe(false);
    const { rows } = await pool.query(
      `SELECT kind, subject_key FROM lifecycle_emails WHERE user_id = $1`,
      [user.id],
    );
    expect(rows).toEqual([{ kind: "google_removed", subject_key: "notice" }]);
  });

  it("claims nothing while mail is off, so turning it on later still sends", async () => {
    await setSettings({ FEATURE_EMAIL_NOTIFICATIONS: false });
    const user = await account({});
    await pool.query(GOOGLE_REMOVAL_SQL);

    await runGoogleRemovedNotice();

    const { rows } = await pool.query(
      "SELECT 1 FROM lifecycle_emails WHERE user_id = $1",
      [user.id],
    );
    expect(rows).toHaveLength(0);
    expect(sent.some((m) => m.to === user.email)).toBe(false);
  });
});
