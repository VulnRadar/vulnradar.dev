/**
 * POST /api/internal/findings/translate: one check's own text in the reader's
 * language. The check id must name a real check and the locale a supported
 * non-English one; every reader is limited per user or IP; only a translation
 * that has to be generated counts against the instance's daily ceiling; and
 * whenever English has to be shown the answer is { fields: null }.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
}));

vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "198.51.100.7",
}));

const mockTranslationAvailable = vi.fn();
vi.mock("@/lib/support/translate", () => ({
  translationAvailable: () => mockTranslationAvailable(),
}));

const mockReadCached = vi.fn();
const mockGenerate = vi.fn();
vi.mock("@/lib/i18n/finding-translation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/i18n/finding-translation")>()),
  readCachedFindingTranslation: (...args: unknown[]) => mockReadCached(...args),
  generateFindingTranslation: (...args: unknown[]) => mockGenerate(...args),
}));

const { POST } = await import("@/app/api/internal/findings/translate/route");
const { getCheckDef } = await import("@/lib/scanner/registry");
const { englishFields, sourceHash } =
  await import("@/lib/i18n/finding-translation");

const FIELDS = {
  title: "Fehlender HSTS-Header",
  description: "d",
  riskImpact: "r",
  explanation: "e",
  fixSteps: ["s"],
};

function req(body: unknown) {
  return new NextRequest("http://localhost/api/internal/findings/translate", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

const call = (body: unknown = { checkId: "hsts-missing", locale: "de" }) =>
  POST(req(body));

beforeEach(() => {
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 7 });
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mockTranslationAvailable.mockReset();
  mockTranslationAvailable.mockReturnValue(true);
  mockReadCached.mockReset();
  mockReadCached.mockResolvedValue(null);
  mockGenerate.mockReset();
  mockGenerate.mockResolvedValue(FIELDS);
});

describe("what it accepts", () => {
  it.each([
    [{ checkId: "no-such-check", locale: "de" }],
    [{ checkId: 12, locale: "de" }],
    [{ locale: "de" }],
    [{ checkId: "constructor", locale: "de" }],
  ])("400s for a check id the registry does not have: %j", async (body) => {
    const res = await call(body);
    expect(res.status).toBe(400);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it.each(["en", "xx", "", null])("400s for the locale %j", async (locale) => {
    const res = await call({ checkId: "hsts-missing", locale });
    expect(res.status).toBe(400);
  });

  it("looks the check up in the registry and translates its English", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fields: FIELDS, cached: false });
    const english = englishFields(getCheckDef("hsts-missing")!);
    expect(mockGenerate).toHaveBeenCalledWith(
      "hsts-missing",
      english,
      "de",
      sourceHash(english),
    );
  });
});

describe("the cache", () => {
  it("answers from it without asking the model or spending the ceiling", async () => {
    mockReadCached.mockResolvedValue(FIELDS);
    const res = await call();
    expect(await res.json()).toEqual({ fields: FIELDS, cached: true });
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(1);
    expect(mockCheckRateLimit.mock.calls[0][0].key).toBe(
      "finding-translate:user:7",
    );
  });

  it("serves the cache even on a deployment with no provider", async () => {
    mockReadCached.mockResolvedValue(FIELDS);
    mockTranslationAvailable.mockReturnValue(false);
    expect(await (await call()).json()).toEqual({
      fields: FIELDS,
      cached: true,
    });
  });
});

describe("limits", () => {
  it("keys a signed-out reader by IP and 429s with Retry-After past 30 a minute", async () => {
    mockGetSession.mockResolvedValue(null);
    mockCheckRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 42,
    });
    const res = await call();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(mockCheckRateLimit.mock.calls[0][0]).toEqual({
      key: "finding-translate:ip:198.51.100.7",
      maxAttempts: 30,
      windowSeconds: 60,
    });
    expect(mockReadCached).not.toHaveBeenCalled();
  });

  it("counts a new translation against one daily ceiling for the instance", async () => {
    await call();
    expect(mockCheckRateLimit.mock.calls[1][0]).toEqual({
      key: "finding-translate:instance-daily",
      maxAttempts: 500,
      windowSeconds: 86_400,
    });
  });

  it("shows English once the daily ceiling is reached", async () => {
    mockCheckRateLimit
      .mockResolvedValueOnce({ allowed: true, retryAfterSeconds: 0 })
      .mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 900 });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fields: null });
    expect(mockGenerate).not.toHaveBeenCalled();
  });
});

describe("falling back to English", () => {
  it("answers { fields: null } without a provider, spending no ceiling", async () => {
    mockTranslationAvailable.mockReturnValue(false);
    expect(await (await call()).json()).toEqual({ fields: null });
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(1);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("answers { fields: null } when the model fails", async () => {
    mockGenerate.mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fields: null });
  });
});
