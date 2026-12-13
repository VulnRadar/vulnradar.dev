/**
 * POST /api/v3/webhooks/[id]/rotate-secret answers with the webhook row and
 * its new secret. Once the address is encrypted at rest (enc-2) the url
 * column is '', so the answer opens url_encrypted rather than echoing the
 * emptied column, and never carries the ciphertext itself.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { decryptApiKey, encryptApiKey } from "@/lib/auth/crypto";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
  getUserAgent: vi.fn(async () => "vitest"),
}));

vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(async () => undefined),
}));

const { POST } =
  await import("@/app/api/internal/webhooks/[id]/rotate-secret/route");

const SECRET_URL = "https://discord.com/api/webhooks/1/s3cr3t-token";
let previous: string | undefined;

function rotate(id: string) {
  return POST(
    new NextRequest(`http://localhost/api/v3/webhooks/${id}/rotate-secret`, {
      method: "POST",
    }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 7, email: "owner@example.com" });
  previous = process.env.API_KEY_ENCRYPTION_KEY;
  process.env.API_KEY_ENCRYPTION_KEY = "a".repeat(64);
});

afterEach(() => {
  if (previous === undefined) delete process.env.API_KEY_ENCRYPTION_KEY;
  else process.env.API_KEY_ENCRYPTION_KEY = previous;
});

describe("POST /api/v3/webhooks/[id]/rotate-secret", () => {
  it("answers with the opened URL and the new secret, never the ciphertext", async () => {
    const ciphertext = encryptApiKey(SECRET_URL);
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 10,
          url: "",
          url_encrypted: ciphertext,
          name: "Ops",
          type: "discord",
          active: true,
        },
      ],
    });

    const res = await POST(
      new NextRequest("http://localhost/api/v3/webhooks/10/rotate-secret", {
        method: "POST",
      }),
      { params: Promise.resolve({ id: "10" }) },
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[0][0]).toContain("url_encrypted");
    expect(json.url).toBe(SECRET_URL);
    expect(json.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(json).not.toHaveProperty("url_encrypted");
    expect(JSON.stringify(json)).not.toContain(ciphertext);
  });

  it("answers 401 to a caller who is not signed in, before any query", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await rotate("10");

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it.each(["abc", "1.5", "-3", "0", "10abc"])(
    "answers 400 to the id %s, before any query",
    async (id) => {
      const res = await rotate(id);

      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it("answers 404 for a webhook that is not the caller's, scoping the UPDATE to them", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await rotate("10");

    expect(res.status).toBe(404);
    const [sql, values] = mockQuery.mock.calls[0];
    expect(sql).toContain("WHERE id = $2 AND user_id = $3");
    expect(values.slice(1)).toEqual([10, 7]);
  });

  it("stores a different form of the secret than it returns, and a fresh one each time", async () => {
    const row = {
      id: 10,
      url: "https://example.com/hook",
      url_encrypted: null,
      name: "Ops",
      type: "generic",
      active: true,
    };
    mockQuery.mockResolvedValue({ rows: [row] });

    const first = await (await rotate("10")).json();
    const second = await (await rotate("10")).json();

    expect(first.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(first.secret).not.toBe(second.secret);
    const stored = mockQuery.mock.calls[0][1][0] as string;
    // Encrypted at rest, so the stored value is not the secret the caller sees,
    // and it opens to exactly that secret.
    expect(stored).not.toBe(first.secret);
    expect(decryptApiKey(stored)).toBe(first.secret);
  });
});
