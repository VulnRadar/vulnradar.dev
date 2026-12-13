import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * The recipient's language, never the sender's. Mocked at the pool: what is
 * proven here is which key the lookup uses and what an answer becomes, not the
 * SQL itself (tests/integration covers the users table).
 */
const query = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => query(...args) },
}));

const { resolveRecipientLocale, normalizeLocale } =
  await import("@/lib/i18n/recipient-locale");

beforeEach(() => {
  query.mockReset();
});

describe("resolveRecipientLocale", () => {
  it("reads the account by id when the caller has one", async () => {
    query.mockResolvedValueOnce({ rows: [{ locale: "de" }] });
    await expect(
      resolveRecipientLocale({ userId: 7, email: "someone@example.com" }),
    ).resolves.toBe("de");
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain("WHERE id = $1");
    expect(query.mock.calls[0][1]).toEqual([7]);
  });

  it("reads the account by address when there is no id, ignoring case", async () => {
    query.mockResolvedValueOnce({ rows: [{ locale: "ja" }] });
    await expect(
      resolveRecipientLocale({ email: "  Sam@Example.com " }),
    ).resolves.toBe("ja");
    expect(query.mock.calls[0][0]).toContain("lower(email) = lower($1)");
    expect(query.mock.calls[0][1]).toEqual(["Sam@Example.com"]);
  });

  it("gives an address with no account English", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await expect(
      resolveRecipientLocale({ email: "nobody@example.com" }),
    ).resolves.toBe("en");
  });

  it("gives an account that never chose English", async () => {
    query.mockResolvedValueOnce({ rows: [{ locale: null }] });
    await expect(resolveRecipientLocale({ userId: 3 })).resolves.toBe("en");
  });

  it("maps a stored value we do not ship to the closest language, else English", async () => {
    query.mockResolvedValueOnce({ rows: [{ locale: "de-AT" }] });
    await expect(resolveRecipientLocale({ userId: 1 })).resolves.toBe("de");
    query.mockResolvedValueOnce({ rows: [{ locale: "pt" }] });
    await expect(resolveRecipientLocale({ userId: 1 })).resolves.toBe("pt-BR");
    query.mockResolvedValueOnce({ rows: [{ locale: "ko" }] });
    await expect(resolveRecipientLocale({ userId: 1 })).resolves.toBe("en");
  });

  it("does not query at all with nothing to look up", async () => {
    await expect(resolveRecipientLocale({})).resolves.toBe("en");
    await expect(resolveRecipientLocale({ email: "   " })).resolves.toBe("en");
    expect(query).not.toHaveBeenCalled();
  });

  it("falls back to English when the database cannot answer", async () => {
    query.mockRejectedValueOnce(new Error("connection reset"));
    await expect(resolveRecipientLocale({ userId: 9 })).resolves.toBe("en");
  });
});

describe("normalizeLocale", () => {
  it("keeps a shipped language and its exact tag", () => {
    expect(normalizeLocale("pt-BR")).toBe("pt-BR");
    expect(normalizeLocale("pt-br")).toBe("pt-BR");
    expect(normalizeLocale("fr")).toBe("fr");
  });

  it("turns anything that is not a string into English", () => {
    expect(normalizeLocale(undefined)).toBe("en");
    expect(normalizeLocale(42)).toBe("en");
  });
});

describe("getUserLocale", () => {
  it("negotiates a stored regional tag the same way the mail sender does", async () => {
    const { getUserLocale } = await import("@/lib/i18n/translate");
    query.mockResolvedValueOnce({ rows: [{ locale: "de-DE" }] });
    await expect(getUserLocale(7)).resolves.toBe("de");
    await expect(getUserLocale(null)).resolves.toBe("en");
    expect(query).toHaveBeenCalledTimes(1);
  });
});
