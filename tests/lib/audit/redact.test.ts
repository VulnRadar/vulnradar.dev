import { describe, expect, it } from "vitest";
import type { AuditFieldSpec } from "@/lib/audit/events";
import {
  UndeclaredAuditFieldError,
  maskEmail,
  redactEmailsInDetails,
  renderAuditSentence,
  sanitiseAuditMetadata,
} from "@/lib/audit/redact";

/**
 * Audit metadata is read by every staff member with the audit permission and
 * kept for a year. Each fixture below is something a caller could plausibly
 * hand the writer by mistake (an error message with a header in it, a scan
 * target with its query string, a whole object); none of it may survive, and
 * none of it may make the writer throw.
 */
const FIELDS: Record<string, AuditFieldSpec> = {
  note: { type: "string", max: 200 },
  target: { type: "string", max: 253, as: "host" },
  short: { type: "string", max: 10 },
  count: { type: "number" },
  ok: { type: "boolean" },
  tags: { type: "list", of: "string", max: 50 },
  ids: { type: "list", of: "number", max: 5 },
  counts: { type: "counts" },
};

const clean = (input: unknown) => sanitiseAuditMetadata(FIELDS, input)!;
const serialised = (value: unknown) => JSON.stringify(value);

const VR_KEY = `vr_live_${"a1b2c3d4e5".repeat(4)}`;
const JWT =
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk";

describe("sanitiseAuditMetadata: secrets in values", () => {
  it.each([
    [
      "a Bearer header",
      "Authorization: Bearer abcdef1234567890xyz",
      "abcdef1234567890xyz",
    ],
    ["this app's API key", `key ${VR_KEY} refused`, VR_KEY],
    ["a Stripe secret key", "sk_live_51H8xyzABCDEFghijklmnop", "sk_live_51H8"],
    ["a webhook secret", "whsec_abcdefghijklmnop", "whsec_abcdefghijklmnop"],
    ["a JWT", `token ${JWT}`, JWT],
    [
      "a connection string password",
      "postgres://app:hunter2secret@db.internal:5432/x",
      "hunter2secret",
    ],
    ["an email", "sent to alice.smith@example.com", "alice.smith@example.com"],
  ])("removes %s", (_name, value, secret) => {
    const out = clean({ note: value });
    expect(serialised(out)).not.toContain(secret);
  });

  it("reduces a URL to its host, path and query and all", () => {
    const out = clean({
      note: "failed on https://shop.example.com/account/reset?token=abc123&user=9",
      target: "https://shop.example.com/admin?id=4",
    });
    expect(out.note).toBe("failed on shop.example.com");
    expect(out.target).toBe("shop.example.com");
    expect(serialised(out)).not.toMatch(/reset|token=|abc123|admin\?/);
  });

  it("keeps only the host of a host field given no scheme", () => {
    expect(
      clean({ target: "shop.example.com/reset?token=abc123" }).target,
    ).toBe("shop.example.com");
  });
});

describe("sanitiseAuditMetadata: keys", () => {
  it("removes keys that name a secret, even when the event declares nothing", () => {
    const out = sanitiseAuditMetadata(
      { ...FIELDS, password: { type: "string", max: 50 } },
      {
        password: "hunter2",
        apiKey: "abc",
        Authorization: "Basic xyz",
        sessionId: "s",
        note: "kept",
      },
      { strict: true },
    )!;
    expect(out).toEqual({ note: "kept", _dropped: 4 });
  });

  it("drops an undeclared key and counts it", () => {
    expect(clean({ note: "x", extra: "y" })).toEqual({
      note: "x",
      _dropped: 1,
    });
  });

  it("throws for an undeclared key in strict mode, the caller's bug", () => {
    expect(() =>
      sanitiseAuditMetadata(FIELDS, { extra: 1 }, { strict: true }),
    ).toThrow(UndeclaredAuditFieldError);
  });

  it("does not read inherited keys as declared fields", () => {
    expect(clean({ toString: "x" })).toEqual({ _dropped: 1 });
  });
});

describe("sanitiseAuditMetadata: shapes and limits", () => {
  it("truncates a 10 KB string and says so", () => {
    const out = clean({ note: "x".repeat(10_000) });
    expect((out.note as string).length).toBe(200);
    expect(out._truncated).toBe(true);
  });

  it("holds a string to its declared maximum", () => {
    expect(clean({ short: "abcdefghijklmnop" }).short).toBe("abcdefghij");
  });

  it("keeps 20 items of a 1,000 item list", () => {
    const out = clean({
      tags: Array.from({ length: 1000 }, (_, i) => `t${i}`),
    });
    expect(out.tags).toHaveLength(20);
    expect(out._truncated).toBe(true);
  });

  it("does not follow nesting past the declared depth", () => {
    const deep = { a: { b: { c: { d: { e: "secret" } } } } };
    const out = clean({ note: deep, counts: { rows: 3, nested: deep } });
    expect(out.note).toBe("[unserialisable]");
    expect(out.counts).toEqual({ rows: 3 });
    expect(serialised(out)).not.toContain("secret");
  });

  it("survives a cyclic object", () => {
    const cyclic: Record<string, unknown> = { rows: 1 };
    cyclic.self = cyclic;
    const out = clean({ note: cyclic, counts: cyclic });
    expect(out.note).toBe("[unserialisable]");
    expect(out.counts).toEqual({ rows: 1 });
  });

  it("keeps an Error's name and never its message or stack", () => {
    const err = new TypeError(
      "connect ECONNREFUSED 10.0.0.5 for bob@example.com",
    );
    const out = clean({ note: err });
    expect(out.note).toBe("TypeError");
    expect(serialised(out)).not.toMatch(/ECONNREFUSED|stack|bob/);
  });

  it("turns non-finite numbers and wrong types into a marker", () => {
    const out = clean({
      count: Number.NaN,
      ok: "yes",
      ids: [1, Infinity],
      note: () => "fn",
      target: Symbol("s"),
    });
    expect(out).toEqual({
      count: "[unserialisable]",
      ok: "[unserialisable]",
      ids: [1, "[unserialisable]"],
      note: "[unserialisable]",
      target: "[unserialisable]",
    });
  });

  it("keeps the whole object within 4,096 bytes", () => {
    const fields: Record<string, AuditFieldSpec> = {};
    const input: Record<string, string> = {};
    for (let i = 0; i < 40; i++) {
      fields[`f${i}`] = { type: "string", max: 200 };
      input[`f${i}`] = "y".repeat(200);
    }
    const out = sanitiseAuditMetadata(fields, input)!;
    expect(
      new TextEncoder().encode(JSON.stringify(out)).length,
    ).toBeLessThanOrEqual(4096);
    expect(out._truncated).toBe(true);
  });

  it("is null when nothing is left, and for input that is not an object", () => {
    expect(sanitiseAuditMetadata(FIELDS, {})).toBeNull();
    expect(sanitiseAuditMetadata(FIELDS, "text")).toBeNull();
    expect(sanitiseAuditMetadata(FIELDS, [1, 2])).toBeNull();
    expect(sanitiseAuditMetadata(undefined, undefined)).toBeNull();
  });
});

describe("the email mask", () => {
  it("masks the local part and keeps the domain", () => {
    expect(maskEmail("john.doe@example.com")).toBe("j******e@example.com");
    expect(redactEmailsInDetails("to a@b.io and carol@example.org")).toBe(
      "to a@b.io and c***l@example.org",
    );
  });
});

describe("renderAuditSentence", () => {
  it("fills placeholders, joins lists and never prints undefined", () => {
    expect(
      renderAuditSentence("Backfill {name} updated {count} rows", {
        name: "slots",
        count: 4,
      }),
    ).toBe("Backfill slots updated 4 rows");
    expect(renderAuditSentence("Steps: {steps}", { steps: ["a", "b"] })).toBe(
      "Steps: a, b",
    );
    expect(renderAuditSentence("The {worker} worker", null)).toBe(
      "The unknown worker",
    );
  });
});
