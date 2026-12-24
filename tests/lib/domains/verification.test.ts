import { describe, it, expect, vi, beforeEach } from "vitest";

const mockResolveTxt = vi.fn();
vi.mock("dns/promises", () => ({
  resolveTxt: (...args: unknown[]) => mockResolveTxt(...args),
}));

const {
  normalizeDomainInput,
  generateVerificationToken,
  verificationRecordName,
  verificationRecordValue,
  checkDnsVerification,
} = await import("@/lib/domains/verification");

beforeEach(() => {
  mockResolveTxt.mockReset();
});

describe("normalizeDomainInput", () => {
  it("accepts a bare domain", () => {
    expect(normalizeDomainInput("example.com")).toEqual({
      ok: true,
      domain: "example.com",
    });
  });

  it("lowercases", () => {
    expect(normalizeDomainInput("Example.COM")).toEqual({
      ok: true,
      domain: "example.com",
    });
  });

  it("strips a leading www.", () => {
    expect(normalizeDomainInput("www.example.com")).toEqual({
      ok: true,
      domain: "example.com",
    });
  });

  it("extracts the hostname from a pasted full URL", () => {
    expect(
      normalizeDomainInput("https://app.example.com/dashboard?x=1"),
    ).toEqual({ ok: true, domain: "app.example.com" });
  });

  it("accepts a scheme-less input by assuming https", () => {
    expect(normalizeDomainInput("example.com/some/path")).toEqual({
      ok: true,
      domain: "example.com",
    });
  });

  it("does NOT collapse a subdomain down to its registrable root", () => {
    // A caller who only controls blog.example.com must be able to verify
    // exactly that, not be forced into proving control of example.com.
    expect(normalizeDomainInput("blog.example.com")).toEqual({
      ok: true,
      domain: "blog.example.com",
    });
  });

  it("strips a trailing dot", () => {
    expect(normalizeDomainInput("example.com.")).toEqual({
      ok: true,
      domain: "example.com",
    });
  });

  it("rejects empty input", () => {
    expect(normalizeDomainInput("   ").ok).toBe(false);
  });

  it("rejects a single-label input (no TLD)", () => {
    const result = normalizeDomainInput("localdomain");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/real domain/i);
  });

  it("rejects a bare IPv4 address", () => {
    const result = normalizeDomainInput("192.168.1.1");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/ip address/i);
  });

  it("rejects localhost and .internal/.local/.lan suffixes", () => {
    expect(normalizeDomainInput("localhost").ok).toBe(false);
    expect(normalizeDomainInput("printer.local").ok).toBe(false);
    expect(normalizeDomainInput("app.internal").ok).toBe(false);
    expect(normalizeDomainInput("nas.lan").ok).toBe(false);
  });

  it("rejects a label with invalid characters", () => {
    expect(normalizeDomainInput("exa mple.com").ok).toBe(false);
    expect(normalizeDomainInput("exa_mple.com").ok).toBe(false);
  });

  it("rejects a label starting or ending with a hyphen", () => {
    expect(normalizeDomainInput("-example.com").ok).toBe(false);
    expect(normalizeDomainInput("example-.com").ok).toBe(false);
  });

  it("rejects a domain longer than 253 characters", () => {
    const long = "a".repeat(250) + ".com";
    expect(normalizeDomainInput(long).ok).toBe(false);
  });

  it("rejects an unparseable value", () => {
    expect(normalizeDomainInput("http://").ok).toBe(false);
  });
});

describe("generateVerificationToken", () => {
  it("generates a 64-char hex token", () => {
    const token = generateVerificationToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });

  it("generates a distinct token on every call", () => {
    const a = generateVerificationToken();
    const b = generateVerificationToken();
    expect(a).not.toBe(b);
  });
});

describe("verificationRecordName / verificationRecordValue", () => {
  it("builds the dedicated verification subdomain, not the apex", () => {
    expect(verificationRecordName("example.com")).toBe(
      "_vulnradar-verify.example.com",
    );
  });

  it("builds the expected TXT record value", () => {
    expect(verificationRecordValue("abc123")).toBe("vulnradar-verify=abc123");
  });
});

/** A resolver error shaped like node's: the c-ares code on `.code` and in the text. */
function dnsError(code: string): Error {
  return Object.assign(
    new Error(`queryTxt ${code} _vulnradar-verify.example.com`),
    { code },
  );
}

describe("checkDnsVerification", () => {
  it("verifies when a TXT record matches the token exactly", async () => {
    mockResolveTxt.mockResolvedValueOnce([["vulnradar-verify=abc123"]]);
    const result = await checkDnsVerification("example.com", "abc123");
    expect(result).toEqual({ outcome: "verified" });
    expect(mockResolveTxt).toHaveBeenCalledWith(
      "_vulnradar-verify.example.com",
    );
  });

  it("joins a multi-chunk TXT record before comparing", async () => {
    // DNS TXT records are split into <=255-byte chunks by the protocol;
    // resolveTxt returns each record as an array of its chunks.
    mockResolveTxt.mockResolvedValueOnce([["vulnradar-verify=", "abc123"]]);
    const result = await checkDnsVerification("example.com", "abc123");
    expect(result.outcome).toBe("verified");
  });

  it("reports not_found when the token doesn't match", async () => {
    mockResolveTxt.mockResolvedValueOnce([["vulnradar-verify=wrong-token"]]);
    const result = await checkDnsVerification("example.com", "abc123");
    expect(result).toMatchObject({ outcome: "not_found" });
    expect((result as { error: string }).error).toMatch(/doesn't match/i);
  });

  it("ignores unrelated TXT records at the same name and still matches the right one", async () => {
    mockResolveTxt.mockResolvedValueOnce([
      ["v=spf1 include:_spf.example.com ~all"],
      ["vulnradar-verify=abc123"],
    ]);
    const result = await checkDnsVerification("example.com", "abc123");
    expect(result.outcome).toBe("verified");
  });

  describe("an answer that the record is absent is not_found", () => {
    // These are the only two outcomes that mean DNS answered and the token is
    // not there. The re-verification worker downgrades a domain on exactly
    // these, so each is pinned by its real code and by text alone.
    it("when no TXT record exists (ENODATA)", async () => {
      mockResolveTxt.mockRejectedValueOnce(dnsError("ENODATA"));
      const result = await checkDnsVerification("example.com", "abc123");
      expect(result).toMatchObject({ outcome: "not_found" });
      expect((result as { error: string }).error).toMatch(
        /no txt record found/i,
      );
    });

    it("when the name doesn't exist (ENOTFOUND)", async () => {
      mockResolveTxt.mockRejectedValueOnce(dnsError("ENOTFOUND"));
      const result = await checkDnsVerification("example.com", "abc123");
      expect(result).toMatchObject({ outcome: "not_found" });
    });

    it("when only the message carries the code, as with a wrapped error", async () => {
      mockResolveTxt.mockRejectedValueOnce(
        new Error("queryTxt ENODATA _vulnradar-verify.example.com"),
      );
      const result = await checkDnsVerification("example.com", "abc123");
      expect(result.outcome).toBe("not_found");
    });
  });

  describe("a hostname that spells a not-found code is not an answer", () => {
    // The resolver's message names the host it was asked about. These pin that
    // the classifier does not read it, because not_found downgrades a domain.
    it("keeps a SERVFAIL for enotfound.example.com a lookup_error", async () => {
      mockResolveTxt.mockRejectedValueOnce(
        Object.assign(
          new Error(
            "queryTxt ESERVFAIL _vulnradar-verify.enotfound.example.com",
          ),
          { code: "ESERVFAIL" },
        ),
      );
      const result = await checkDnsVerification(
        "enotfound.example.com",
        "abc123",
      );
      expect(result.outcome).toBe("lookup_error");
    });

    it("keeps a code-less failure for enodata.example.com a lookup_error", async () => {
      mockResolveTxt.mockRejectedValueOnce(
        new Error("queryTxt ESERVFAIL _vulnradar-verify.enodata.example.com"),
      );
      const result = await checkDnsVerification(
        "enodata.example.com",
        "abc123",
      );
      expect(result.outcome).toBe("lookup_error");
    });

    it("still reads not_found from the code for such a hostname", async () => {
      mockResolveTxt.mockRejectedValueOnce(
        Object.assign(
          new Error("queryTxt ENODATA _vulnradar-verify.enodata.example.com"),
          { code: "ENODATA" },
        ),
      );
      const result = await checkDnsVerification(
        "enodata.example.com",
        "abc123",
      );
      expect(result.outcome).toBe("not_found");
    });
  });

  describe("no answer at all is lookup_error, never a verdict", () => {
    // Every one of these used to come back as `verified: false`, which the
    // worker could not tell from a domain that had changed hands.
    it.each([
      "ESERVFAIL",
      "ETIMEOUT",
      "ECONNREFUSED",
      "EREFUSED",
      "ECONNRESET",
    ])("for a %s from the resolver", async (code) => {
      const cause = dnsError(code);
      mockResolveTxt.mockRejectedValueOnce(cause);
      const result = await checkDnsVerification("example.com", "abc123");
      expect(result.outcome).toBe("lookup_error");
      // The original error rides along so the caller can log its stack.
      expect((result as { cause: unknown }).cause).toBe(cause);
      expect((result as { error: string }).error).toContain(code);
    });

    it("when the lookup times out", async () => {
      vi.useFakeTimers();
      try {
        mockResolveTxt.mockReturnValueOnce(new Promise(() => {}));
        const pending = checkDnsVerification("example.com", "abc123");
        await vi.advanceTimersByTimeAsync(8000);
        const result = await pending;
        expect(result.outcome).toBe("lookup_error");
        expect((result as { error: string }).error).toMatch(/timed out/i);
      } finally {
        vi.useRealTimers();
      }
    });

    it("without throwing, whatever the resolver rejects with", async () => {
      mockResolveTxt.mockRejectedValueOnce("not even an Error");
      const result = await checkDnsVerification("example.com", "abc123");
      expect(result.outcome).toBe("lookup_error");
    });
  });
});

describe("checkDnsVerification says which mistake was made", () => {
  const token = "b".repeat(64);
  const value = `vulnradar-verify=${token}`;
  const name = "_vulnradar-verify.example.com";
  const absent = Object.assign(new Error("queryTxt ENOTFOUND"), {
    code: "ENOTFOUND",
  });

  function zone(records: Record<string, string>) {
    mockResolveTxt.mockImplementation(async (host: string) => {
      if (records[host] === undefined) throw absent;
      return [[records[host]]];
    });
  }

  async function error() {
    const result = await checkDnsVerification("example.com", token);
    expect(result.outcome).toBe("not_found");
    const message = result.outcome === "not_found" ? result.error : "";
    // Stored in last_check_error, which teammates read and the worker logs.
    expect(message).not.toContain(token);
    expect(message).not.toContain(" -- ");
    return message;
  }

  it("the value is published on the domain itself", async () => {
    zone({ "example.com": value });
    expect(await error()).toContain("The record is on the wrong name.");
  });

  it("the name was pasted as the value, on the domain itself", async () => {
    zone({ "example.com": name });
    expect(await error()).toContain("The name was pasted as the value.");
  });

  it("the name was pasted as the value, at the record name", async () => {
    zone({ [name]: name });
    expect(await error()).toContain("The name was pasted as the value.");
  });

  it("keeps the plain message when the domain's records are unrelated", async () => {
    zone({ "example.com": "v=spf1 -all" });
    expect(await error()).toBe(
      `No TXT record found at ${name}. Add it and try again. DNS changes can take a few minutes to propagate.`,
    );
  });
});
