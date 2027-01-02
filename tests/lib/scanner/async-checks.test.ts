/**
 * Tests for the async checks (DNS / TLS / live-fetch).
 *
 * The async checks perform real network I/O during a scan. These
 * tests mock the underlying `dns/promises`, `tls`, and `fetch`
 * primitives so we can exercise the check logic without touching the
 * network, while still verifying:
 *
 *   - DNS sub-checks (SPF, DMARC, DKIM, DNSSEC) produce correct findings
 *     for known-good and known-bad DNS responses
 *   - checkTLSCert parses a fake PeerCertificate correctly
 *   - checkRobotsTxt / checkSecurityTxt classify missing vs. present
 *     robots.txt / security.txt responses
 *   - runAsyncChecks correctly orchestrates the sub-tasks
 *
 * The async functions are exported from async-checks.ts (see the
 * `export` keyword on each `check*` declaration).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("dns/promises", () => ({
  resolveTxt: vi.fn(),
  resolveCaa: vi.fn(),
  resolveMx: vi.fn(),
  resolveSoa: vi.fn(),
  // Used by checkDKIM's CNAME-delegation fallback (ProtonMail, Google
  // Workspace, and others delegate DKIM via a CNAME rather than a TXT
  // record at the selector host).
  resolveCname: vi.fn(),
  // resolve4/resolve6/resolveNs: used by checkDNSResolution/checkNSCount.
  // vi.mock replaces the whole dns/promises module, so any export this
  // file doesn't list is `undefined` -- calling it throws synchronously,
  // which (depending on where it sits in a Promise.race/Promise.allSettled
  // array literal) can orphan an already-running sibling promise created
  // earlier in the same array, producing a real unhandled rejection later.
  // Every export async-checks.ts actually calls needs a stub here, even
  // ones no test in this file directly exercises.
  resolve4: vi.fn().mockRejectedValue(new Error("mock: dns disabled in tests")),
  resolve6: vi.fn().mockRejectedValue(new Error("mock: dns disabled in tests")),
  resolveNs: vi
    .fn()
    .mockRejectedValue(new Error("mock: dns disabled in tests")),
  // Used by lib/scanner/safe-fetch.ts's validateScanTarget, which the active
  // CORS/HTTP-methods/X-Forwarded-Host probes below now call to DNS-resolve
  // the target before fetching (closing a DNS-rebinding gap that the older
  // syntactic-only isPrivateHostname check missed). Defaults to a public IP
  // so those probes still run their real logic in tests instead of silently
  // no-op'ing on an unmocked rejection.
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));

vi.mock("tls", () => ({
  default: {
    connect: vi.fn(),
  },
  connect: vi.fn(),
}));

// checks/tls.ts's checkHttpUpgradeToHttps opens a raw `http.request` --
// unmocked, that's a real network connection to whatever IP
// dns.lookup's mock above resolves the hostname to, which hangs (rather
// than erroring) in a sandboxed test environment and blows the test
// timeout. Defaults every request to "connection refused" (the same
// outcome checkHttpUpgradeToHttps documents as its no-listener-on-:80
// case, i.e. no finding) since no test in this file exercises that
// function's redirect-parsing logic directly -- that's
// tests/lib/scanner/checks/tls.test.ts's job, against a real local server.
vi.mock("http", () => ({
  default: { request: vi.fn() },
  request: vi.fn(),
}));

// Runtime-config resolves settings via the database pool in production;
// mocked here at the module boundary (async-checks.ts has no other reason
// to touch the database) so these tests never attempt a real connection.
// The shipped registry defaults keep every resolved value identical to the
// old hardcoded constants (BRANCH_TIMEOUT_MS, MAX_BUCKET_LISTING_PROBES).
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  return {
    getSetting: vi.fn(
      async (key: keyof typeof SETTINGS_REGISTRY) =>
        SETTINGS_REGISTRY[key].default,
    ),
  };
});

import * as dns from "dns/promises";
import * as tls from "tls";
import * as http from "http";
import * as crypto from "crypto";
import { generateId } from "@/lib/scanner/_helpers";
import { SCANNER_UA, SCANNER_UA_PRODUCT } from "@/lib/scanner/user-agent";
import { userAgentOf } from "./_user-agent-of";
import { PinnedDispatcher } from "@/lib/scanner/safe-fetch";
import {
  checkSPF,
  readSpf,
  mailPostureOf,
  checkMX,
  checkSPFChain,
  checkDMARC,
  checkDKIM,
  checkDanglingCNAME,
  checkDanglingMX,
  checkDNSSEC,
  checkDSRecord,
  checkDNSKEYRecord,
  checkCAA,
  checkDNSSecurity,
  checkTLSCert,
  checkRobotsTxt,
  checkSecurityTxt,
  checkLiveFetch,
  checkCspNonceReuse,
  checkActiveCORS,
  checkActiveHttpMethods,
  checkXForwardedHostInjection,
  checkBucketListing,
  runAsyncChecks,
  runAsyncChecksDetailed,
  getPlannedAsyncBranches,
  checkCAAPermissive,
  checkSOASerialStale,
  checkDMARCSubdomainPolicy,
  checkBIMI,
  checkDKIMWeakKey,
  checkTLSARecord,
} from "@/lib/scanner/async-checks";

const dnsMock = vi.mocked(dns);
const tlsMock = vi.mocked(tls);
const httpMock = vi.mocked(http);
// dns.promises.lookup is overloaded (single result vs. LookupAddress[] when
// { all: true } is passed); vi.mocked's inferred type picks the single-result
// overload, which doesn't fit the array-returning mock the active-probe
// validateScanTarget calls need. Cast once here instead of fighting the
// overload at every call site.
const dnsLookupMock = dns.lookup as unknown as ReturnType<typeof vi.fn>;

/**
 * A body as a fresh stream on every access, the way each real fetch gets its
 * own. The checks read target bodies through safeReadBody, which reads the
 * stream and never calls text(), so a double that only had text() read as an
 * empty body.
 */
function streamOf(text: string): ReadableStream<Uint8Array> | null {
  return new Response(text).body;
}

function dnsError(code: string) {
  return Object.assign(new Error(code), { code });
}

beforeEach(() => {
  dnsMock.resolveTxt.mockReset();
  dnsMock.resolveCaa.mockReset();
  dnsMock.resolveMx.mockReset();
  dnsMock.resolveSoa.mockReset();
  dnsMock.resolveCname.mockReset();
  dnsMock.resolveCname.mockRejectedValue(dnsError("ENOTFOUND"));
  // Back to the module-level default, so a test that answers A or AAAA
  // lookups cannot leak that answer into whichever test runs next.
  dnsMock.resolve4.mockReset();
  dnsMock.resolve4.mockRejectedValue(new Error("mock: dns disabled in tests"));
  dnsMock.resolve6.mockReset();
  dnsMock.resolve6.mockRejectedValue(new Error("mock: dns disabled in tests"));
  dnsLookupMock.mockReset();
  dnsLookupMock.mockImplementation(async () => [
    { address: "93.184.216.34", family: 4 },
  ]);
  tlsMock.connect.mockReset();
  httpMock.request.mockReset();
  httpMock.request.mockImplementation(() => {
    const req = {
      on: vi.fn((event: string, handler: (err: Error) => void) => {
        if (event === "error") {
          queueMicrotask(() => handler(new Error("ECONNREFUSED")));
        }
        return req;
      }),
      end: vi.fn(),
      destroy: vi.fn(),
    };
    return req as unknown as ReturnType<typeof http.request>;
  });
  // Reset the global fetch to the real implementation so we can mock per-test.
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ── checkSPF ─────────────────────────────────────────────────────────

describe('the "network" async scope', () => {
  it("plans only the work that never reads an HTTP response from the site", () => {
    const branches = getPlannedAsyncBranches(
      "https://example.com/",
      null,
      "network",
    );
    expect(branches).toEqual(
      expect.arrayContaining(["dns", "tls", "reputation"]),
    );
    expect(branches).not.toContain("live-fetch");
    expect(branches).not.toContain("osv-libraries");
    expect(branches).not.toContain("active-probes");
  });
});

describe("checkSPF", () => {
  it("returns missing-SPF finding when no SPF record is present", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf2.0"]]);
    const findings = await checkSPF("example.com", "https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/SPF/i);
    expect(findings[0].category).toBe("configuration");
  });

  it("returns weak-SPF finding when SPF uses +all", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf1 +all"]]);
    const findings = await checkSPF("example.com", "https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/\+all|Weak/i);
  });

  it("returns no findings for a strict SPF record", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["v=spf1 include:_spf.google.com -all"],
    ]);
    const findings = await checkSPF("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("swallows DNS resolution failures (returns no findings)", async () => {
    dnsMock.resolveTxt.mockRejectedValueOnce(new Error("ENOTFOUND"));
    const findings = await checkSPF("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("reports a name with no TXT records at all as Missing SPF", async () => {
    // ENODATA is an answer ("nothing there"), not a failure to get one.
    dnsMock.resolveTxt.mockRejectedValueOnce(dnsError("ENODATA"));
    const findings = await checkSPF("example.com", "https://example.com");
    expect(findings.map((f) => f.title)).toEqual(["Missing SPF Record"]);
  });

  it("says nothing when the lookup never got an answer", async () => {
    dnsMock.resolveTxt.mockRejectedValueOnce(dnsError("ETIMEOUT"));
    expect(await checkSPF("example.com", "https://example.com")).toEqual([]);
    dnsMock.resolveTxt.mockRejectedValueOnce(dnsError("ESERVFAIL"));
    expect(await checkSPF("example.com", "https://example.com")).toEqual([]);
  });

  it("stays quiet on v=spf1 -all, the record of a domain that sends no mail", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf1 -all"]]);
    expect(await checkSPF("example.com", "https://example.com")).toEqual([]);
  });
});

describe("checkSPF soft fail severity follows the DMARC policy", () => {
  const SPF = "v=spf1 include:_spf.google.com ~all";
  /** Answer TXT queries by name; a name not listed does not exist. */
  async function softFail(
    domain: string,
    dmarc: Record<string, string[] | Error>,
  ) {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === domain) return [[SPF]];
      const answer = dmarc[name];
      if (answer instanceof Error) throw answer;
      if (!answer) throw dnsError("ENODATA");
      return answer.map((r) => [r]);
    });
    const findings = await checkSPF(domain, `https://${domain}`);
    expect(findings.map((f) => f.title)).toEqual([
      "SPF Record Uses Soft Fail (~all)",
    ]);
    return findings[0];
  }

  it.each([
    "v=DMARC1; p=quarantine",
    "v=DMARC1; p=reject; pct=100; sp=none",
    "v=DMARC1;p=REJECT;rua=mailto:a@example.com",
  ])("is info with nothing to change under %s", async (record) => {
    const finding = await softFail("example.com", {
      "_dmarc.example.com": [record],
    });
    expect(finding.severity).toBe("info");
    expect(finding.evidence).toContain(SPF);
    expect(finding.evidence).toContain(record);
    expect(finding.fixSteps.join(" ")).toMatch(/nothing needs changing/i);
    expect(finding.fixSteps.join(" ")).not.toMatch(/change ~all to -all/i);
    expect(finding.codeExamples).toEqual([]);
  });

  it("is info when a subdomain inherits an enforcing policy", async () => {
    for (const record of [
      "v=DMARC1; p=reject",
      "v=DMARC1; p=none; sp=reject",
    ]) {
      const finding = await softFail("mail.example.com", {
        "_dmarc.example.com": [record],
      });
      expect(finding.severity).toBe("info");
      expect(finding.evidence).toContain("_dmarc.example.com");
      expect(finding.evidence).toContain(record);
    }
  });

  it.each([
    ["no record", {}],
    ["p=none", { "_dmarc.mail.example.com": ["v=DMARC1; p=none"] }],
    [
      "its own p=none under an enforcing parent",
      {
        "_dmarc.mail.example.com": ["v=DMARC1; p=none"],
        "_dmarc.example.com": ["v=DMARC1; p=reject"],
      },
    ],
    ["pct=50", { "_dmarc.mail.example.com": ["v=DMARC1; p=reject; pct=50"] }],
    ["test mode", { "_dmarc.mail.example.com": ["v=DMARC1; p=reject; t=y"] }],
    [
      "an inherited sp=none",
      { "_dmarc.example.com": ["v=DMARC1; p=reject; sp=none"] },
    ],
    [
      "an inherited pct=10",
      { "_dmarc.example.com": ["v=DMARC1; p=reject; pct=10"] },
    ],
    [
      "two records, which receivers ignore",
      {
        "_dmarc.mail.example.com": ["v=DMARC1; p=reject", "v=DMARC1; p=reject"],
      },
    ],
    [
      "a lookup that failed",
      {
        "_dmarc.mail.example.com": dnsError("ESERVFAIL"),
        "_dmarc.example.com": ["v=DMARC1; p=reject"],
      },
    ],
  ])("stays low with %s", async (_name, dmarc) => {
    const finding = await softFail(
      "mail.example.com",
      dmarc as Record<string, string[] | Error>,
    );
    expect(finding.severity).toBe("low");
    const steps = finding.fixSteps;
    const enforce = steps.findIndex((s) => /enforcing DMARC policy/i.test(s));
    const hardFail = steps.findIndex((s) => /~all to -all/.test(s));
    expect(enforce).toBeGreaterThanOrEqual(0);
    expect(hardFail).toBeGreaterThan(enforce);
  });

  it("asks for the DMARC record once per scan", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) =>
      name === "example.com" ? [[SPF]] : [["v=DMARC1; p=reject"]],
    );
    const findings = await checkDNSSecurity(
      "example.com",
      "https://example.com",
    );
    expect(findings.find((f) => /Soft Fail/.test(f.title))?.severity).toBe(
      "info",
    );
    expect(
      dnsMock.resolveTxt.mock.calls.filter(
        ([name]: string[]) => name === "_dmarc.example.com",
      ),
    ).toHaveLength(1);
  });
});

describe("readSpf", () => {
  it("is present and authorizing for a record that names a sender", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["google-site-verification=abc"],
      ["v=spf1 include:_spf.google.com ~all"],
    ]);
    expect(await readSpf("example.com")).toEqual({
      state: "present",
      record: "v=spf1 include:_spf.google.com ~all",
      authorizes: true,
    });
  });

  it("is present but not authorizing for a bare -all", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf1 -all"]]);
    const read = await readSpf("vercel.app");
    expect(read.state).toBe("present");
    expect(read.authorizes).toBe(false);
  });

  it("is absent for TXT records without a v=spf1, for ENODATA and for NXDOMAIN", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf2.0"]]);
    expect((await readSpf("a.example")).state).toBe("absent");
    dnsMock.resolveTxt.mockRejectedValueOnce(dnsError("ENODATA"));
    expect((await readSpf("b.example")).state).toBe("absent");
    dnsMock.resolveTxt.mockRejectedValueOnce(dnsError("ENOTFOUND"));
    expect((await readSpf("c.example")).state).toBe("absent");
  });

  it("is unknown for a timeout, a refusal or an error with no code", async () => {
    dnsMock.resolveTxt.mockRejectedValueOnce(dnsError("ETIMEOUT"));
    expect((await readSpf("a.example")).state).toBe("unknown");
    dnsMock.resolveTxt.mockRejectedValueOnce(dnsError("EREFUSED"));
    expect((await readSpf("b.example")).state).toBe("unknown");
    dnsMock.resolveTxt.mockRejectedValueOnce(new Error("boom"));
    expect((await readSpf("c.example")).state).toBe("unknown");
  });

  it("does not take a record that merely starts with the letters v=spf1", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf10 include:x -all"]]);
    expect((await readSpf("example.com")).state).toBe("absent");
  });
});

describe("mailPostureOf", () => {
  const present = (authorizes: boolean) =>
    ({ state: "present", record: "v=spf1", authorizes }) as const;
  const absent = { state: "absent", record: null, authorizes: false } as const;
  const unknown = {
    state: "unknown",
    record: null,
    authorizes: false,
  } as const;

  it("is null-mx for a null MX whatever SPF says", () => {
    expect(mailPostureOf("null", absent)).toBe("null-mx");
    expect(mailPostureOf("null", present(true))).toBe("null-mx");
  });

  it("is active for a real MX", () => {
    expect(mailPostureOf("present", absent)).toBe("active");
  });

  it("is active for no MX but an SPF that names a sender", () => {
    expect(mailPostureOf("none", present(true))).toBe("active");
  });

  it("is none for no MX and an SPF that is absent or a bare -all", () => {
    expect(mailPostureOf("none", absent)).toBe("none");
    expect(mailPostureOf("none", present(false))).toBe("none");
  });

  it("is unknown whenever a lookup did not answer", () => {
    expect(mailPostureOf("unknown", absent)).toBe("unknown");
    expect(mailPostureOf("none", unknown)).toBe("unknown");
  });
});

describe("checkMX", () => {
  const spf = (record: string) =>
    ({
      state: "present",
      record,
      authorizes: !/^v=spf1\s+[-~?]all$/i.test(record),
    }) as const;

  it("fires for a domain whose SPF names a sender but that has no MX", async () => {
    dnsMock.resolveMx.mockRejectedValueOnce(dnsError("ENODATA"));
    const findings = await checkMX(
      "example.com",
      "https://example.com",
      spf("v=spf1 include:_spf.google.com ~all"),
    );
    expect(findings.map((f) => f.title)).toEqual(["MX Record Missing"]);
  });

  it("is quiet for a domain with no TXT records at all (SPF absent)", async () => {
    const findings = await checkMX("example.com", "https://example.com", {
      state: "absent",
      record: null,
      authorizes: false,
    });
    expect(findings).toEqual([]);
    expect(dnsMock.resolveMx).not.toHaveBeenCalled();
  });

  it("is quiet for v=spf1 -all, which declares that the domain sends no mail", async () => {
    dnsMock.resolveMx.mockRejectedValueOnce(dnsError("ENODATA"));
    const findings = await checkMX(
      "vercel.app",
      "https://vercel.app",
      spf("v=spf1 -all"),
    );
    expect(findings).toEqual([]);
  });

  it("is quiet when the SPF could not be read", async () => {
    const findings = await checkMX("example.com", "https://example.com", {
      state: "unknown",
      record: null,
      authorizes: false,
    });
    expect(findings).toEqual([]);
  });

  it("is quiet when the MX lookup itself failed", async () => {
    dnsMock.resolveMx.mockRejectedValueOnce(dnsError("ETIMEOUT"));
    const findings = await checkMX(
      "example.com",
      "https://example.com",
      spf("v=spf1 include:_spf.google.com ~all"),
    );
    expect(findings).toEqual([]);
  });
});

// ── Finding ids ───────────────────────────────────────────────────────
//
// The async layer used to carry its own copy of the id hash. Ids key stored
// feedback rows and regression-alert baselines, so the output has to stay
// byte-for-byte what it was, and has to be the same function the sync checks
// call. The literals below were produced by the old private copy.

describe("async finding ids", () => {
  it("are <checkId>--<FNV-1a of the canonical url>", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf2.0"]]);
    const [finding] = await checkSPF("example.com", "https://example.com/");
    expect(finding.id).toBe("async-missing-spf-record--1qfat2s");
  });

  it("come from the shared generateId", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf1 +all"]]);
    const [finding] = await checkSPF(
      "example.com",
      "https://sub.example.org/path?q=1",
    );
    expect(finding.id).toBe(
      generateId(
        "async-weak-spf-record-all-",
        "https://sub.example.org/path?q=1",
      ),
    );
    expect(finding.id).toBe("async-weak-spf-record-all---13ervfc");
  });

  // One site, one set of ids, whichever spelling of it the scan was given.
  it("are the same for two spellings of one address", async () => {
    dnsMock.resolveTxt.mockResolvedValue([["v=spf2.0"]]);
    const [bare] = await checkSPF("example.com", "https://example.com");
    const [slash] = await checkSPF("example.com", "https://example.com/");
    expect(bare.id).toBe(slash.id);
    expect(slash.id).toBe("async-missing-spf-record--1qfat2s");
  });

  it("differ when the page differs", async () => {
    dnsMock.resolveTxt.mockResolvedValue([["v=spf2.0"]]);
    const [root] = await checkSPF("example.com", "https://example.com/");
    const [page] = await checkSPF("example.com", "https://example.com/a");
    expect(root.id).not.toBe(page.id);
  });
});

// ── Lookup deadlines ──────────────────────────────────────────────────
//
// Every lookup is raced against withDeadline (lib/scanner/_helpers.ts), which
// replaced eleven withDnsTimeout calls and twenty-one inline copies of the
// same race. Fake timers: the deadline itself is what is under test, and a
// real four-second wait would only prove that the suite is slow.

describe("lookup deadlines", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("abandons a lookup that never answers once its 4s deadline passes", async () => {
    vi.useFakeTimers();
    dnsMock.resolveTxt.mockReturnValue(new Promise(() => {}));
    let settled = false;
    const pending = checkSPF("example.com", "https://example.com");
    void pending.then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(3999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    // A lookup nobody answered says nothing about the record: no finding.
    await expect(pending).resolves.toEqual([]);
  });

  it("still reports a probe that hit its own deadline as unanswered, not as absent", async () => {
    vi.useFakeTimers();
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mail.example.com", priority: 10 },
    ]);
    dnsMock.resolveTxt.mockImplementation((name: string) => {
      if (
        typeof name === "string" &&
        (name.startsWith("_mta-sts.") || name.startsWith("_smtp._tls."))
      ) {
        return new Promise(() => {}); // the resolver never answers
      }
      return Promise.reject(dnsError("ENOTFOUND"));
    });
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });

    const pending = checkDNSSecurity("example.com", "https://example.com");
    // The probes hit their 4s deadline first, then the packs' own lookups (the
    // never-answered _smtp._tls among them) hit theirs.
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(5000);
    const titles = (await pending).map((f) => f.title);

    expect(titles).toContain("MTA-STS Check Did Not Complete");
    expect(titles).toContain("TLS-RPT Check Did Not Complete");
    expect(titles).not.toContain("MTA-STS Record Missing");
    expect(titles).not.toContain("TLS-RPT Record Missing");
  });

  it("leaves no deadline timer pending once every lookup has answered", async () => {
    vi.useFakeTimers();
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mail.example.com", priority: 10 },
    ]);
    dnsMock.resolveSoa.mockRejectedValue(dnsError("ENOTFOUND"));
    // Answer every record type with a rejection, not the bare vi.fn()
    // `undefined`: lib/scanner/dns-records.ts keeps its own timer and does
    // not clear it when handed a non-promise, which is not what is measured.
    dnsMock.resolveCaa.mockRejectedValue(dnsError("ENOTFOUND"));
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (typeof name === "string" && name.includes("._domainkey."))
        return [["v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCg"]];
      throw dnsError("ENOTFOUND");
    });
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });

    await checkDNSSecurity("example.com", "https://example.com");

    // Each copied race used to leave its timer (up to six seconds) running
    // behind an answer that arrived in a millisecond: dozens per scan.
    expect(vi.getTimerCount()).toBe(0);
  });
});

// ── checkSPFChain (10-lookup limit) ───────────────────────────────────

describe("checkSPFChain", () => {
  /** `include:leafN.example` repeated `n` times. Each leaf costs 0 lookups. */
  function includes(n: number): string {
    return Array.from({ length: n }, (_, i) => `include:leaf${i}.example`).join(
      " ",
    );
  }

  const LEAF = "v=spf1 ip4:198.51.100.7 -all";

  it("does not count an `a:`-shaped fragment of an ip6: literal as a lookup mechanism", async () => {
    // `ip6:2a00:1450:4000::a:0/112` contains the substring `a:0/112`. The
    // mechanism regex was unanchored, so that counted as an `a:` mechanism
    // and pushed a record sitting exactly on the RFC limit over it.
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "example.com")
        return [[`v=spf1 ip6:2a00:1450:4000::a:0/112 ${includes(10)} -all`]];
      if (/^leaf\d+\.example$/.test(name)) return [[LEAF]];
      throw new Error("NXDOMAIN");
    });
    const findings = await checkSPFChain("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("counts bare a and mx, which RFC 7208 counts with or without a domain", async () => {
    // `v=spf1 a mx include:...` is the textbook record, and the mechanism
    // regex required a colon, so bare a and mx cost nothing. Nine includes
    // plus a and mx is eleven lookups: a permerror for every receiver.
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "example.com") return [[`v=spf1 a mx ${includes(9)} -all`]];
      if (/^leaf\d+\.example$/.test(name)) return [[LEAF]];
      throw new Error("NXDOMAIN");
    });
    const findings = await checkSPFChain("example.com", "https://example.com");
    expect(findings.length).toBe(1);
    expect(findings[0].title).toMatch(/lookup/i);
  });

  it("stays quiet at exactly ten lookups with bare a, mx and an a/24 form", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "example.com")
        return [[`v=spf1 a mx a/24 ${includes(7)} -all`]];
      if (/^leaf\d+\.example$/.test(name)) return [[LEAF]];
      throw new Error("NXDOMAIN");
    });
    const findings = await checkSPFChain("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("still reports a chain that genuinely exceeds the 10-lookup limit", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "example.com") return [[`v=spf1 ${includes(11)} -all`]];
      if (/^leaf\d+\.example$/.test(name)) return [[LEAF]];
      throw new Error("NXDOMAIN");
    });
    const findings = await checkSPFChain("example.com", "https://example.com");
    expect(findings.length).toBe(1);
    expect(findings[0].title).toMatch(/lookup/i);
  });

  it("ignores redirect= when the record also carries an all mechanism (RFC 7208 §6.1)", async () => {
    // A receiver never evaluates that redirect, so attributing its whole
    // sub-chain to this domain counted lookups nobody performs.
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "example.com")
        return [["v=spf1 ip4:198.51.100.1 redirect=spfbig.example -all"]];
      if (name === "spfbig.example") return [[`v=spf1 ${includes(10)} -all`]];
      if (/^leaf\d+\.example$/.test(name)) return [[LEAF]];
      throw new Error("NXDOMAIN");
    });
    const findings = await checkSPFChain("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("still follows redirect= on a record with no all mechanism, where the spec says it applies", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "example.com") return [["v=spf1 redirect=spfbig.example"]];
      if (name === "spfbig.example") return [[`v=spf1 ${includes(10)} -all`]];
      if (/^leaf\d+\.example$/.test(name)) return [[LEAF]];
      throw new Error("NXDOMAIN");
    });
    const findings = await checkSPFChain("example.com", "https://example.com");
    expect(findings.length).toBe(1);
    expect(findings[0].title).toMatch(/lookup/i);
  });
});

// ── checkDMARC ───────────────────────────────────────────────────────

describe("checkDMARC", () => {
  it("returns missing-DMARC finding when no _dmarc TXT record exists", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf1 -all"]]);
    const findings = await checkDMARC("example.com", "https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/DMARC/i);
  });

  it("returns weak-DMARC finding when policy is p=none", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=DMARC1; p=none"]]);
    const findings = await checkDMARC("example.com", "https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/None|policy/i);
  });

  it("returns no findings for a strict DMARC policy", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["v=DMARC1; p=reject; rua=mailto:dmarc@example.com"],
    ]);
    const findings = await checkDMARC("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("does not flag a subdomain as missing DMARC when its organizational domain has a policy (RFC 7489 inheritance)", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "_dmarc.sandbox.vulnradar.dev") throw dnsError("ENOTFOUND");
      if (name === "_dmarc.vulnradar.dev") {
        return [["v=DMARC1; p=quarantine; rua=mailto:dmarc@vulnradar.dev"]];
      }
      throw new Error(`unexpected lookup: ${name}`);
    });
    const findings = await checkDMARC(
      "sandbox.vulnradar.dev",
      "https://sandbox.vulnradar.dev",
    );
    expect(findings).toEqual([]);
  });

  it("still flags missing DMARC when neither the subdomain nor its organizational domain has a record", async () => {
    dnsMock.resolveTxt.mockImplementation(async () => {
      throw dnsError("ENOTFOUND");
    });
    const findings = await checkDMARC(
      "sandbox.vulnradar.dev",
      "https://sandbox.vulnradar.dev",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/DMARC/i);
  });

  it("silently swallows transient DNS errors (SERVFAIL) for DMARC", async () => {
    // Transient errors (SERVFAIL, ETIMEOUT) are no longer treated as
    // "missing DMARC" to avoid false positives during DNS outages.
    dnsMock.resolveTxt.mockRejectedValueOnce(new Error("SERVFAIL"));
    const findings = await checkDMARC("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });
});

// ── checkDMARCSubdomainPolicy ────────────────────────────────────────

describe("checkDMARCSubdomainPolicy", () => {
  it("flags sp= weaker than p=", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["v=DMARC1; p=reject; sp=none; rua=mailto:dmarc@example.com"],
    ]);
    const findings = await checkDMARCSubdomainPolicy(
      "example.com",
      "https://example.com",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/subdomain/i);
  });

  it("does not flag when sp= is at least as strong as p= (real-world: cloudflare.com)", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["v=DMARC1; p=reject; sp=reject; adkim=r; aspf=r; pct=100"],
    ]);
    const findings = await checkDMARCSubdomainPolicy(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });

  it("does not flag when sp= is absent (subdomains inherit p=, real-world: paypal.com)", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["v=DMARC1; p=reject; rua=mailto:d@rua.agari.com"],
    ]);
    const findings = await checkDMARCSubdomainPolicy(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });

  it("does not evaluate sp= on a subdomain of the scanned domain", async () => {
    const findings = await checkDMARCSubdomainPolicy(
      "sandbox.vulnradar.dev",
      "https://sandbox.vulnradar.dev",
    );
    expect(findings).toEqual([]);
    expect(dnsMock.resolveTxt).not.toHaveBeenCalled();
  });
});

// ── checkCAA ─────────────────────────────────────────────────────────

describe("checkCAA", () => {
  it("returns no findings when a CAA record exists", async () => {
    dnsMock.resolveCaa.mockResolvedValueOnce([
      { critical: 0, issue: "letsencrypt.org" },
    ]);
    const findings = await checkCAA("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("returns a missing-CAA finding when no record exists anywhere", async () => {
    dnsMock.resolveCaa.mockRejectedValue(dnsError("ENOTFOUND"));
    const findings = await checkCAA("example.com", "https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/CAA/i);
  });

  it("does not flag a subdomain as missing CAA when its organizational domain has a record (RFC 8659 inheritance)", async () => {
    dnsMock.resolveCaa.mockImplementation(async (hostname: string) => {
      if (hostname === "sandbox.vulnradar.dev") throw dnsError("ENOTFOUND");
      if (hostname === "vulnradar.dev") {
        return [{ critical: 0, issue: "letsencrypt.org" }];
      }
      throw new Error(`unexpected lookup: ${hostname}`);
    });
    const findings = await checkCAA(
      "sandbox.vulnradar.dev",
      "https://sandbox.vulnradar.dev",
    );
    expect(findings).toEqual([]);
  });

  it("still flags missing CAA when neither the subdomain nor its organizational domain has a record", async () => {
    dnsMock.resolveCaa.mockRejectedValue(dnsError("ENOTFOUND"));
    const findings = await checkCAA(
      "sandbox.vulnradar.dev",
      "https://sandbox.vulnradar.dev",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/CAA/i);
  });

  it("silently swallows transient DNS errors (timeout) for CAA", async () => {
    dnsMock.resolveCaa.mockRejectedValue(new Error("timeout"));
    const findings = await checkCAA("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });
});

// ── checkCAAPermissive ───────────────────────────────────────────────

describe("checkCAAPermissive", () => {
  it("flags a CAA record set with only an iodef tag (no issue/issuewild) as unrestricted (real-world: microsoft.com's apex CAA)", async () => {
    dnsMock.resolveCaa.mockResolvedValueOnce([
      { critical: 0, contactemail: "caarecordaware@example.com" },
    ]);
    const findings = await checkCAAPermissive(
      "example.com",
      "https://example.com",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/restricts no certificate authority/i);
  });

  it("flags issuewild present with no issue tag as wildcard-only restriction", async () => {
    dnsMock.resolveCaa.mockResolvedValueOnce([
      { critical: 0, issuewild: "letsencrypt.org" },
    ]);
    const findings = await checkCAAPermissive(
      "example.com",
      "https://example.com",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/wildcard certificates only/i);
  });

  it("does not flag when an issue tag is present, even alongside issuewild (real-world: github.com)", async () => {
    dnsMock.resolveCaa.mockResolvedValueOnce([
      { critical: 0, issue: "letsencrypt.org" },
      { critical: 0, issuewild: "letsencrypt.org" },
    ]);
    const findings = await checkCAAPermissive(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });

  it("does not flag when issue alone is present (real-world: google.com)", async () => {
    dnsMock.resolveCaa.mockResolvedValueOnce([
      { critical: 0, issue: "pki.goog" },
    ]);
    const findings = await checkCAAPermissive(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });

  it("does not flag when no CAA record exists at all (checkCAA's job)", async () => {
    dnsMock.resolveCaa.mockRejectedValue(dnsError("ENOTFOUND"));
    const findings = await checkCAAPermissive(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });
});

// ── checkDKIM ────────────────────────────────────────────────────────

describe("checkDKIM", () => {
  it("returns missing-DKIM finding when no selectors resolve", async () => {
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND"));
    const findings = await checkDKIM("example.com", "https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/DKIM/i);
  });

  it("returns no findings when a DKIM record is found", async () => {
    // checkDKIM probes a list of common selectors via Promise.race.
    // First resolver wins. Mock one of them to succeed.
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCg"],
    ]);
    const findings = await checkDKIM("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("recognizes ProtonMail's own DKIM selectors, delegated via CNAME, not a TXT record", async () => {
    // ProtonMail's custom-domain DKIM is a CNAME delegation
    // (protonmail._domainkey.<domain> -> protonmail.domainkey.<hash>.domains.proton.ch),
    // never a TXT record -- resolveTxt must fail for every selector, and
    // only resolveCname for the protonmail*._domainkey hosts should hit.
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND"));
    dnsMock.resolveCname.mockImplementation(async (host: string) => {
      if (host.startsWith("protonmail._domainkey.")) {
        return [
          "protonmail.domainkey.d24en2rliofosuczdjj6ktt4ba7rs7qlnz4hapvyg2adgitkevaoa.domains.proton.ch",
        ];
      }
      throw dnsError("ENOTFOUND");
    });
    const findings = await checkDKIM("vulnradar.dev", "https://vulnradar.dev");
    expect(findings).toEqual([]);
  });
});

describe("checkDKIM confidence", () => {
  it("reports missing DKIM at low confidence, since selectors can only be guessed", async () => {
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND"));
    dnsMock.resolveCname.mockRejectedValue(dnsError("ENOTFOUND"));
    const [finding] = await checkDKIM("example.com", "https://example.com");
    expect(finding.confidence).toBe(60);
    expect(finding.explanation).toMatch(/custom selector/);
  });
});

// ── checkDanglingCNAME ───────────────────────────────────────────────

describe("checkDanglingCNAME", () => {
  function cnameTo(target: string) {
    dnsMock.resolveCname.mockImplementation(async (host: string) => {
      if (host === "shop.example.com") return [target];
      throw dnsError("ENODATA");
    });
  }

  it("reports a potential takeover when a platform target does not exist", async () => {
    cnameTo("old-shop.herokuapp.com");
    dnsMock.resolve4.mockRejectedValue(dnsError("ENOTFOUND"));
    const [finding] = await checkDanglingCNAME(
      "shop.example.com",
      "https://shop.example.com",
    );
    expect(finding.title).toMatch(/Takeover/i);
    expect(finding.evidence).toContain("NXDOMAIN");
    // The name is gone; claimability was never tested.
    expect(finding.confidence).toBe(80);
  });

  it.each([
    "acme.z6.web.core.windows.net",
    "acme.azurefd.net",
    "acme.eastus.azurecontainer.io",
    "acme.azure-api.net",
    "acme.trydiscourse.com",
  ])("names %s as one that hands out free names", async (target) => {
    cnameTo(target);
    dnsMock.resolve4.mockRejectedValue(dnsError("ENOTFOUND"));
    const [finding] = await checkDanglingCNAME(
      "shop.example.com",
      "https://shop.example.com",
    );
    expect(finding.title).toMatch(/Takeover/i);
  });

  it("does not call a SERVFAIL dangling: the nameserver failed, not the target", async () => {
    cnameTo("old-shop.herokuapp.com");
    dnsMock.resolve4.mockRejectedValue(dnsError("ESERVFAIL"));
    expect(
      await checkDanglingCNAME("shop.example.com", "https://shop.example.com"),
    ).toEqual([]);
  });

  it("does not report a target reachable over IPv6 only", async () => {
    cnameTo("v6only.example.net");
    dnsMock.resolve4.mockRejectedValue(dnsError("ENODATA"));
    dnsMock.resolve6.mockResolvedValue(["2001:db8::1"]);
    expect(
      await checkDanglingCNAME("shop.example.com", "https://shop.example.com"),
    ).toEqual([]);
  });

  it("reports a target that exists with no addresses as stale DNS, never as a takeover", async () => {
    cnameTo("parked.herokuapp.com");
    dnsMock.resolve4.mockRejectedValue(dnsError("ENODATA"));
    dnsMock.resolve6.mockRejectedValue(dnsError("ENODATA"));
    const [finding] = await checkDanglingCNAME(
      "shop.example.com",
      "https://shop.example.com",
    );
    expect(finding.title).not.toMatch(/Takeover/i);
    expect(finding.evidence).toContain("no A or AAAA records");
    expect(finding.evidence).not.toContain("NXDOMAIN");
  });

  it("stays quiet when the IPv6 lookup cannot answer either", async () => {
    cnameTo("parked.example.net");
    dnsMock.resolve4.mockRejectedValue(dnsError("ENODATA"));
    dnsMock.resolve6.mockRejectedValue(dnsError("ETIMEOUT"));
    expect(
      await checkDanglingCNAME("shop.example.com", "https://shop.example.com"),
    ).toEqual([]);
  });
});

// ── checkDanglingMX ──────────────────────────────────────────────────

describe("checkDanglingMX", () => {
  function hosts(existing: Record<string, "v4" | "v6">) {
    dnsMock.resolve4.mockImplementation(async (host: string) => {
      if (existing[host] === "v4") return ["192.0.2.10"];
      throw dnsError(existing[host] === "v6" ? "ENODATA" : "ENOTFOUND");
    });
    dnsMock.resolve6.mockImplementation(async (host: string) => {
      if (existing[host] === "v6") return ["2001:db8::10"];
      throw dnsError(existing[host] === "v4" ? "ENODATA" : "ENOTFOUND");
    });
  }

  it("reports a missing host under another domain as high, since someone could register it", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mx.gone-provider.example", priority: 10 },
      { exchange: "mail.example.com", priority: 20 },
    ]);
    hosts({ "mail.example.com": "v4" });
    const [finding] = await checkDanglingMX(
      "example.com",
      "https://example.com",
    );
    expect(finding.title).toBe("Mail Server Host Does Not Exist");
    expect(finding.severity).toBe("high");
    expect(finding.description).toContain("mx.gone-provider.example");
    expect(finding.description).toContain("under another domain");
  });

  it("reports a missing host under the domain itself as medium", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "old-mail.example.com.", priority: 10 },
    ]);
    hosts({});
    const [finding] = await checkDanglingMX(
      "example.com",
      "https://example.com",
    );
    expect(finding.severity).toBe("medium");
    expect(finding.description).toContain("cannot be delivered");
  });

  it("does not count an IPv6-only mail server as missing", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mx6.example.net", priority: 10 },
    ]);
    hosts({ "mx6.example.net": "v6" });
    expect(await checkDanglingMX("example.com", "https://example.com")).toEqual(
      [],
    );
  });

  it("does not treat a lookup that timed out as a missing host", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "slow.example.net", priority: 10 },
    ]);
    dnsMock.resolve4.mockRejectedValue(dnsError("ETIMEOUT"));
    dnsMock.resolve6.mockRejectedValue(dnsError("ENOTFOUND"));
    expect(await checkDanglingMX("example.com", "https://example.com")).toEqual(
      [],
    );
  });
});

// ── checkDKIMWeakKey ─────────────────────────────────────────────────

describe("checkDKIMWeakKey", () => {
  function spkiBase64(bits: number): string {
    const { publicKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: bits,
    });
    return publicKey.export({ type: "spki", format: "der" }).toString("base64");
  }

  it("flags a real 512-bit RSA DKIM key as high-severity (below 1024 bits)", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "default._domainkey.example.com") {
        return [[`v=DKIM1; k=rsa; p=${spkiBase64(512)}`]];
      }
      throw dnsError("ENOTFOUND");
    });
    const findings = await checkDKIMWeakKey(
      "example.com",
      "https://example.com",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/weak rsa key size/i);
    expect(findings[0].severity).toBe("high");
  });

  it("flags a real 1024-bit RSA DKIM key as medium-severity (deprecated, not yet practically breakable)", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "default._domainkey.example.com") {
        return [[`v=DKIM1; k=rsa; p=${spkiBase64(1024)}`]];
      }
      throw dnsError("ENOTFOUND");
    });
    const findings = await checkDKIMWeakKey(
      "example.com",
      "https://example.com",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/weak rsa key size/i);
    expect(findings[0].severity).toBe("medium");
  });

  it("does not flag a real 2048-bit RSA DKIM key", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "default._domainkey.example.com") {
        return [[`v=DKIM1; k=rsa; p=${spkiBase64(2048)}`]];
      }
      throw dnsError("ENOTFOUND");
    });
    const findings = await checkDKIMWeakKey(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });

  it("does not flag a k=ed25519 selector (fixed 256-bit key by design)", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "default._domainkey.example.com") {
        // Raw 32-byte ed25519 key material, base64-encoded -- not RSA DER.
        return [
          [
            "v=DKIM1; k=ed25519; p=MC4CAQAwBQYDK2VwBCIEIBTEST0000000000000000000000000000000000",
          ],
        ];
      }
      throw dnsError("ENOTFOUND");
    });
    const findings = await checkDKIMWeakKey(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });

  it("does not crash on unparsable/truncated key material", async () => {
    dnsMock.resolveTxt.mockResolvedValue([
      ["v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCg"],
    ]);
    const findings = await checkDKIMWeakKey(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });
});

// ── checkDNSSEC ──────────────────────────────────────────────────────

/**
 * The DNSSEC family reports one state, once.
 *
 * These three checks used to answer the same question from three angles, and
 * an ordinary domain that has never enabled DNSSEC came back with all three:
 * an informational "not enabled" note plus two medium findings saying the DS
 * and DNSKEY records were absent, which is what "not enabled" means. Three
 * findings, one fact, and the two mediums outranked the note that actually
 * explained it.
 *
 * DNSKEY (does the zone sign itself) and DS (does the parent delegate trust
 * to it) have four combinations, and each check now owns exactly one.
 */

/**
 * Answer DoH queries the way a validating resolver does.
 *
 * `bogus` is a zone whose signatures do not validate: without checking
 * disabled (cd) every query for it is SERVFAIL with no records, including the
 * DNSKEY query itself; with cd the resolver answers what the zone publishes.
 * `unreachable` is a SERVFAIL that disabling validation does not fix.
 */
function mockDoh({
  ad = false,
  dnskey = false,
  ds = false,
  bogus = false,
  unreachable = false,
}: {
  ad?: boolean;
  dnskey?: boolean;
  ds?: boolean;
  bogus?: boolean;
  unreachable?: boolean;
}) {
  const answer = [{ name: "example.com.", type: 1, data: "x" }];
  vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    async (input: unknown) => {
      const u = String(input);
      const cd = /[?&]cd=(1|true)\b/i.test(u);
      if (unreachable || (bogus && !cd)) {
        return { json: async () => ({ Status: 2, AD: false }) };
      }
      const present = /type=DNSKEY/i.test(u)
        ? dnskey
        : /type=DS/i.test(u)
          ? ds
          : !/type=(DNSKEY|DS)/i.test(u);
      return {
        json: async () => ({
          Status: 0,
          AD: ad && !cd,
          ...(present ? { Answer: answer } : {}),
        }),
      };
    },
  );
}

describe("the DNSSEC chain", () => {
  it("reports an unsigned zone once, as the informational note", async () => {
    mockDoh({ ad: false, dnskey: false, ds: false });
    const [notEnabled, dsMissing, dnskeyMissing] = await Promise.all([
      checkDNSSEC("example.com", "https://example.com"),
      checkDSRecord("example.com", "https://example.com"),
      checkDNSKEYRecord("example.com", "https://example.com"),
    ]);
    expect(notEnabled).toHaveLength(1);
    expect(notEnabled[0].title).toMatch(/DNSSEC/i);
    // The two records really are absent. Saying so adds nothing to the note
    // above it, and says it twice at a severity the note does not carry.
    expect(dsMissing).toEqual([]);
    expect(dnskeyMissing).toEqual([]);
  });

  it("says nothing about a domain whose chain is complete", async () => {
    mockDoh({ ad: true, dnskey: true, ds: true });
    const [notEnabled, dsMissing, dnskeyMissing] = await Promise.all([
      checkDNSSEC("example.com", "https://example.com"),
      checkDSRecord("example.com", "https://example.com"),
      checkDNSKEYRecord("example.com", "https://example.com"),
    ]);
    expect([...notEnabled, ...dsMissing, ...dnskeyMissing]).toEqual([]);
  });

  it("reports a signed zone the parent never delegated to, and only that", async () => {
    mockDoh({ ad: false, dnskey: true, ds: false });
    const [notEnabled, dsMissing, dnskeyMissing] = await Promise.all([
      checkDNSSEC("example.com", "https://example.com"),
      checkDSRecord("example.com", "https://example.com"),
      checkDNSKEYRecord("example.com", "https://example.com"),
    ]);
    expect(dsMissing).toHaveLength(1);
    expect(dsMissing[0].description).toMatch(/is signed with DNSSEC/i);
    // "DNSSEC is not enabled" is the wrong sentence to show someone who has
    // signed their zone: the work is done, one step at the registrar is not.
    expect(notEnabled).toEqual([]);
    expect(dnskeyMissing).toEqual([]);
  });

  it("reports a delegated zone that publishes no keys, and only that", async () => {
    // The worst of the four and the one nothing used to distinguish: the
    // parent promises signatures, the zone has none, and every validating
    // resolver SERVFAILs the domain rather than answering.
    mockDoh({ ad: false, dnskey: false, ds: true });
    const [notEnabled, dsMissing, dnskeyMissing] = await Promise.all([
      checkDNSSEC("example.com", "https://example.com"),
      checkDSRecord("example.com", "https://example.com"),
      checkDNSKEYRecord("example.com", "https://example.com"),
    ]);
    expect(dnskeyMissing).toHaveLength(1);
    expect(dnskeyMissing[0].riskImpact).toMatch(/SERVFAIL/);
    expect(notEnabled).toEqual([]);
    expect(dsMissing).toEqual([]);
  });

  it("reports a signed, delegated zone that does not validate, and only that", async () => {
    // Both halves of the chain are published, and validating resolvers still
    // refuse to answer. The DNSKEY lookup used to go through validation too,
    // so this zone read as publishing no keys and was told to sign itself.
    mockDoh({ dnskey: true, ds: true, bogus: true });
    const [notEnabled, dsMissing, dnskeyMissing] = await Promise.all([
      checkDNSSEC("example.com", "https://example.com"),
      checkDSRecord("example.com", "https://example.com"),
      checkDNSKEYRecord("example.com", "https://example.com"),
    ]);
    expect(notEnabled).toHaveLength(1);
    expect(notEnabled[0].title).toBe("DNSSEC Validation Failing");
    expect(notEnabled[0].severity).toBe("high");
    expect(notEnabled[0].evidence).toMatch(/SERVFAIL/);
    expect(dsMissing).toEqual([]);
    expect(dnskeyMissing).toEqual([]);
  });

  it("reads what a zone publishes with checking disabled", async () => {
    mockDoh({ dnskey: true, ds: true, bogus: true });
    const calls = vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>);
    calls.mockClear();
    await checkDNSKEYRecord("example.com", "https://example.com");
    const recordQueries = calls.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => /type=(DNSKEY|DS)/i.test(u));
    expect(recordQueries.length).toBeGreaterThan(0);
    for (const u of recordQueries) expect(u).toMatch(/[?&]cd=(1|true)/);
  });

  it("does not blame DNSSEC for a SERVFAIL that disabling validation does not fix", async () => {
    // A nameserver that is down also produces SERVFAIL. The chain reads as
    // unknown here (no resolver answered), so nothing in the family fires.
    mockDoh({ dnskey: true, ds: true, unreachable: true });
    const [notEnabled, dsMissing, dnskeyMissing] = await Promise.all([
      checkDNSSEC("example.com", "https://example.com"),
      checkDSRecord("example.com", "https://example.com"),
      checkDNSKEYRecord("example.com", "https://example.com"),
    ]);
    expect([...notEnabled, ...dsMissing, ...dnskeyMissing]).toEqual([]);
  });

  it("says nothing about a signed zone whose answer is simply not authenticated", async () => {
    // No SERVFAIL: an unsigned CNAME target, for one, leaves AD unset on a
    // signed zone without anything being broken.
    mockDoh({ ad: false, dnskey: true, ds: true });
    expect(await checkDNSSEC("example.com", "https://example.com")).toEqual([]);
  });

  it("stays quiet when the resolvers do not answer at all", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("network down"),
    );
    const [notEnabled, dsMissing, dnskeyMissing] = await Promise.all([
      checkDNSSEC("example.com", "https://example.com"),
      checkDSRecord("example.com", "https://example.com"),
      checkDNSKEYRecord("example.com", "https://example.com"),
    ]);
    expect([...notEnabled, ...dsMissing, ...dnskeyMissing]).toEqual([]);
  });

  it("asks each resolver about each record once, however many checks want it", async () => {
    // Four checks in the same Promise.allSettled ask about DNSKEY and DS.
    // Before the in-flight map that was nine pairs of DoH requests per scan
    // to answer two questions.
    mockDoh({ ad: false, dnskey: true, ds: true });
    const calls = vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>);
    calls.mockClear();
    await Promise.all([
      checkDNSSEC("example.com", "https://example.com"),
      checkDSRecord("example.com", "https://example.com"),
      checkDNSKEYRecord("example.com", "https://example.com"),
    ]);
    const urls = calls.mock.calls.map((c) => String(c[0]));
    expect(urls.filter((u) => /type=DNSKEY/i.test(u))).toHaveLength(2);
    expect(urls.filter((u) => /type=DS(&|$)/i.test(u))).toHaveLength(2);
  });
});

// ── checkBIMI ────────────────────────────────────────────────────────

describe("checkBIMI", () => {
  it("flags a non-HTTPS logo URL", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["v=BIMI1; l=http://example.com/logo.svg; a=https://example.com/vmc.pem"],
    ]);
    const findings = await checkBIMI("example.com", "https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/BIMI/i);
  });

  it("flags a raster (PNG) logo URL", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["v=BIMI1; l=https://example.com/logo.png"],
    ]);
    const findings = await checkBIMI("example.com", "https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/BIMI/i);
  });

  it("does not flag a valid HTTPS SVG logo URL (real-world: cloudflare.com)", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      [
        "v=BIMI1; l=https://www.cloudflare.com/cloudflare_1171114652.svg; a=https://www.cloudflare.com/cloudflare_1171114652.pem",
      ],
    ]);
    const findings = await checkBIMI("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("does not flag when no BIMI record exists (opt-in, not a vulnerability)", async () => {
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND"));
    const findings = await checkBIMI("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });

  it("does not flag an extensionless logo URL (ambiguous -- could still be SVG)", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([
      ["v=BIMI1; l=https://cdn.example.com/brand/logo"],
    ]);
    const findings = await checkBIMI("example.com", "https://example.com");
    expect(findings).toEqual([]);
  });
});

// ── checkSOASerialStale ──────────────────────────────────────────────

describe("checkSOASerialStale", () => {
  it("flags a date-based serial that decodes to several years in the past", async () => {
    dnsMock.resolveSoa.mockResolvedValueOnce({
      nsname: "ns1.example.com",
      hostmaster: "hostmaster.example.com",
      serial: 2015060501,
      refresh: 3600,
      retry: 900,
      expire: 604800,
      minttl: 300,
    });
    const findings = await checkSOASerialStale(
      "example.com",
      "https://example.com",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/serial/i);
    expect(findings[0].severity).toBe("info");
  });

  it("does not flag a recent date-based serial", async () => {
    const today = new Date();
    const recentSerial = Number(
      `${today.getUTCFullYear()}${String(today.getUTCMonth() + 1).padStart(2, "0")}${String(today.getUTCDate()).padStart(2, "0")}01`,
    );
    dnsMock.resolveSoa.mockResolvedValueOnce({
      nsname: "ns1.example.com",
      hostmaster: "hostmaster.example.com",
      serial: recentSerial,
      refresh: 3600,
      retry: 900,
      expire: 604800,
      minttl: 300,
    });
    const findings = await checkSOASerialStale(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });

  it("does not flag a non-date-shaped serial (real-world: github.com/cloudflare.com managed-DNS style)", async () => {
    dnsMock.resolveSoa.mockResolvedValueOnce({
      nsname: "ns1.example.com",
      hostmaster: "hostmaster.example.com",
      serial: 1656468023,
      refresh: 3600,
      retry: 900,
      expire: 604800,
      minttl: 300,
    });
    const findings = await checkSOASerialStale(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });
});

// ── checkDNSSecurity (orchestrator) ─────────────────────────────────

describe("checkDNSSecurity", () => {
  it("runs all sub-checks and returns combined findings", async () => {
    // Each sub-check is mocked to produce one finding.
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf2.0"]]); // SPF missing
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf1 -all"]]); // DMARC missing
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND")); // DKIM missing
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ Status: 0, AD: false }),
    });
    const findings = await checkDNSSecurity(
      "example.com",
      "https://example.com",
    );
    expect(findings.length).toBeGreaterThanOrEqual(3);
    const titles = findings.map((f) => f.title);
    expect(titles.some((t) => /SPF/i.test(t))).toBe(true);
    expect(titles.some((t) => /DMARC/i.test(t))).toBe(true);
    expect(titles.some((t) => /DKIM/i.test(t))).toBe(true);
    expect(titles.some((t) => /DNSSEC/i.test(t))).toBe(true);
  });

  it("returns no findings when all sub-checks pass", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (typeof name === "string" && name.startsWith("_dmarc."))
        return [["v=DMARC1; p=reject; rua=mailto:dmarc@example.com"]];
      if (typeof name === "string" && !name.startsWith("_dmarc."))
        return [["v=spf1 -all"]];
      throw new Error("NXDOMAIN");
    });
    // DKIM must resolve at least one selector
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (typeof name !== "string") throw new Error("NXDOMAIN");
      if (name.startsWith("_dmarc."))
        return [["v=DMARC1; p=reject; rua=mailto:dmarc@example.com"]];
      if (name.includes("._domainkey."))
        return [["v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCg"]];
      if (name === "example.com")
        return [["v=spf1 include:_spf.google.com -all"]];
      throw new Error("NXDOMAIN");
    });
    // Also satisfies checkDSRecord/checkDNSKEYRecord/checkTLSARecord (DoH
    // queries), which require a non-empty Answer section in addition to
    // checkDNSSEC's AD flag for a domain to count as fully DNSSEC-covered.
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () =>
        Promise.resolve({
          AD: true,
          Answer: [{ name: "example.com.", type: 1, data: "x" }],
        }),
    });
    const findings = await checkDNSSecurity(
      "example.com",
      "https://example.com",
    );
    expect(findings).toEqual([]);
  });

  // AUDIT-014#magic-01: a probe whose own deadline fires returned [], exactly
  // like a probe that ran and found nothing, so a slow resolver silently
  // turned into "this domain's MTA-STS and TLS-RPT are fine".
  it("reports MTA-STS and TLS-RPT as not completed when their lookup times out", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mail.example.com", priority: 10 },
    ]);
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (
        typeof name === "string" &&
        (name.startsWith("_mta-sts.") || name.startsWith("_smtp._tls."))
      ) {
        throw new Error("timeout");
      }
      throw dnsError("ENOTFOUND");
    });
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });

    const findings = await checkDNSSecurity(
      "example.com",
      "https://example.com",
    );
    const titles = findings.map((f) => f.title);
    expect(titles).toContain("MTA-STS Check Did Not Complete");
    expect(titles).toContain("TLS-RPT Check Did Not Complete");
    // ...and it must not ALSO claim the record is missing, which it does not
    // know: the lookup never answered.
    expect(titles).not.toContain("MTA-STS Record Missing");
    expect(titles).not.toContain("TLS-RPT Record Missing");
  });

  // AUDIT-012#perf-09: the 28 sub-checks each resolved the same records
  // independently (resolveMx(domain) four times, resolveSoa/resolveNs twice
  // each, _mta-sts.<domain> twice, and checkDKIMWeakKey re-probing ten of the
  // selector hosts checkDKIM had just probed). The per-scan memo collapses
  // each record to one query for the length of this one fan-out.
  it("resolves each DNS record once per scan instead of once per sub-check", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mail.example.com", priority: 10 },
    ]);
    dnsMock.resolveSoa.mockRejectedValue(dnsError("ENOTFOUND"));
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (typeof name === "string" && name.includes("._domainkey."))
        return [["v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCg"]];
      throw dnsError("ENOTFOUND");
    });
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });

    await checkDNSSecurity("example.com", "https://example.com");

    const mxCalls = dnsMock.resolveMx.mock.calls.filter(
      (c) => c[0] === "example.com",
    );
    expect(mxCalls).toHaveLength(1);
    const soaCalls = dnsMock.resolveSoa.mock.calls.filter(
      (c) => c[0] === "example.com",
    );
    expect(soaCalls).toHaveLength(1);
    const mtaStsCalls = dnsMock.resolveTxt.mock.calls.filter(
      (c) => c[0] === "_mta-sts.example.com",
    );
    expect(mtaStsCalls).toHaveLength(1);
    // checkDKIM and checkDKIMWeakKey both probe default._domainkey.<domain>.
    const dkimDefaultCalls = dnsMock.resolveTxt.mock.calls.filter(
      (c) => c[0] === "default._domainkey.example.com",
    );
    expect(dkimDefaultCalls).toHaveLength(1);
  });

  // The memo is scoped to one checkDNSSecurity call, not cached globally: a
  // second scan of the same domain must re-resolve rather than replay the
  // first scan's answers.
  it("does not carry the memo across separate scans", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mail.example.com", priority: 10 },
    ]);
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND"));
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });

    await checkDNSSecurity("example.com", "https://example.com");
    const afterFirst = dnsMock.resolveMx.mock.calls.filter(
      (c) => c[0] === "example.com",
    ).length;
    await checkDNSSecurity("example.com", "https://example.com");
    const afterSecond = dnsMock.resolveMx.mock.calls.filter(
      (c) => c[0] === "example.com",
    ).length;
    expect(afterSecond).toBe(afterFirst * 2);
  });

  it("suppresses DKIM/MTA-STS/TLS-RPT findings on a null-MX domain", async () => {
    dnsMock.resolveMx.mockResolvedValue([{ exchange: ".", priority: 0 }]);
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND"));
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });
    const findings = await checkDNSSecurity(
      "sandbox.example.com",
      "https://sandbox.example.com",
    );
    const titles = findings.map((f) => f.title);
    expect(titles.some((t) => /DKIM/i.test(t))).toBe(false);
    expect(titles.some((t) => /MTA-STS/i.test(t))).toBe(false);
    expect(titles.some((t) => /TLS-RPT/i.test(t))).toBe(false);
  });

  it("does not suppress DKIM/MTA-STS/TLS-RPT findings when MX points to a real mail server", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mail.example.com", priority: 10 },
    ]);
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND"));
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });
    const findings = await checkDNSSecurity(
      "example.com",
      "https://example.com",
    );
    const titles = findings.map((f) => f.title);
    expect(titles.some((t) => /DKIM/i.test(t))).toBe(true);
    expect(titles.some((t) => /MTA-STS/i.test(t))).toBe(true);
    expect(titles.some((t) => /TLS-RPT/i.test(t))).toBe(true);
  });

  it("suppresses 'Missing SPF Record' on a null-MX (web-only) domain", async () => {
    // A subdomain with no mail activity at all (app./staging./dashboard.,
    // the common case for a scanned URL) has no SPF record by design --
    // this must not fire the same way DKIM/MTA-STS/TLS-RPT already don't.
    // The TXT lookup must resolve (not reject) with a genuinely non-SPF
    // record, matching checkSPF's own "confirmed missing" condition --
    // a rejected lookup is a transient-error no-op, not a meaningful test
    // of the null-MX gate itself.
    dnsMock.resolveMx.mockResolvedValue([{ exchange: ".", priority: 0 }]);
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (typeof name !== "string") throw new Error("NXDOMAIN");
      if (name === "sandbox.example.com") return [["some-unrelated-txt"]];
      throw new Error("NXDOMAIN");
    });
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });
    const findings = await checkDNSSecurity(
      "sandbox.example.com",
      "https://sandbox.example.com",
    );
    const titles = findings.map((f) => f.title);
    expect(titles).not.toContain("Missing SPF Record");
  });

  it("still reports 'Missing SPF Record' when MX points to a real mail server", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mail.example.com", priority: 10 },
    ]);
    // A resolved TXT lookup with no v=spf1 record is genuinely "missing" --
    // a rejected lookup (ENOTFOUND) is treated as a transient DNS error and
    // produces no finding at all, so it can't stand in for "confirmed
    // absent" here (see checkSPF's own catch block).
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (typeof name !== "string") throw new Error("NXDOMAIN");
      if (name === "example.com") return [["v=spf2.0"]];
      throw new Error("NXDOMAIN");
    });
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });
    const findings = await checkDNSSecurity(
      "example.com",
      "https://example.com",
    );
    const titles = findings.map((f) => f.title);
    expect(titles).toContain("Missing SPF Record");
  });

  it("still reports a genuinely weak SPF record (+all) even on a null-MX domain", async () => {
    // Only the "missing" case is gated -- a record that DOES exist means
    // SPF is in real use regardless of the MX declaration, so a weak
    // policy on it is still a real finding.
    dnsMock.resolveMx.mockResolvedValue([{ exchange: ".", priority: 0 }]);
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (typeof name !== "string") throw new Error("NXDOMAIN");
      if (name === "sandbox.example.com") return [["v=spf1 +all"]];
      throw new Error("NXDOMAIN");
    });
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });
    const findings = await checkDNSSecurity(
      "sandbox.example.com",
      "https://sandbox.example.com",
    );
    const titles = findings.map((f) => f.title);
    expect(titles).toContain("Weak SPF Record (+all)");
  });
});

// A DNS lookup that is the answer "there is nothing here". The orchestrator
// used to read a swallowed ENODATA as "SPF exists", which is what produced
// "SPF is configured but there is no MX" for hosts with no TXT at all.
describe("checkDNSSecurity: what the SPF and MX answers say about mail", () => {
  const doh = () =>
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });

  it("reports Missing SPF and no MX finding for a name whose TXT lookup is ENODATA", async () => {
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENODATA"));
    dnsMock.resolveMx.mockRejectedValue(dnsError("ENODATA"));
    doh();
    const titles = (
      await checkDNSSecurity("example.com", "https://example.com")
    ).map((f) => f.title);
    expect(titles).toContain("Missing SPF Record");
    expect(titles).not.toContain("MX Record Missing");
  });

  it("is quiet about SPF and MX for v=spf1 -all with no MX (the vercel.app shape)", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "example.com") return [["v=spf1 -all"]];
      throw dnsError("ENODATA");
    });
    dnsMock.resolveMx.mockRejectedValue(dnsError("ENODATA"));
    doh();
    const titles = (
      await checkDNSSecurity("example.com", "https://example.com")
    ).map((f) => f.title);
    expect(titles).not.toContain("Missing SPF Record");
    expect(titles).not.toContain("MX Record Missing");
  });

  it("reports MX Record Missing when SPF names a sender and there is no MX", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "example.com")
        return [["v=spf1 include:_spf.google.com ~all"]];
      throw dnsError("ENODATA");
    });
    dnsMock.resolveMx.mockRejectedValue(dnsError("ENODATA"));
    doh();
    const titles = (
      await checkDNSSecurity("example.com", "https://example.com")
    ).map((f) => f.title);
    expect(titles).toContain("MX Record Missing");
  });

  it("does not claim the SPF record is missing when the TXT lookup timed out", async () => {
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ETIMEOUT"));
    dnsMock.resolveMx.mockRejectedValue(dnsError("ENODATA"));
    doh();
    const titles = (
      await checkDNSSecurity("example.com", "https://example.com")
    ).map((f) => f.title);
    expect(titles).not.toContain("Missing SPF Record");
    expect(titles).not.toContain("MX Record Missing");
  });

  describe("a domain with no mail flow (no real MX, SPF absent or -all)", () => {
    it("keeps Missing SPF and Missing DMARC but drops the controls that protect a mail flow", async () => {
      dnsMock.resolveTxt.mockRejectedValue(dnsError("ENODATA"));
      dnsMock.resolveMx.mockRejectedValue(dnsError("ENODATA"));
      doh();
      const titles = (
        await checkDNSSecurity("example.com", "https://example.com")
      ).map((f) => f.title);
      expect(titles).toContain("Missing SPF Record");
      expect(titles).toContain("Missing DMARC Record");
      expect(titles).toContain("Null MX Recommended for Non-Mail Domain");
      expect(titles).not.toContain("No DKIM Records Found");
      expect(titles).not.toContain("MTA-STS Record Missing");
      expect(titles).not.toContain("TLS-RPT Record Missing");
    });
  });

  describe("a domain with a live mail flow", () => {
    it("still reports a missing DKIM, MTA-STS and TLS-RPT", async () => {
      dnsMock.resolveTxt.mockImplementation(async (name: string) => {
        if (name === "example.com")
          return [["v=spf1 include:_spf.google.com -all"]];
        throw dnsError("ENODATA");
      });
      dnsMock.resolveMx.mockResolvedValue([
        { exchange: "aspmx.l.google.com", priority: 1 },
      ]);
      doh();
      const titles = (
        await checkDNSSecurity("example.com", "https://example.com")
      ).map((f) => f.title);
      expect(titles).toContain("No DKIM Records Found");
      expect(titles).toContain("MTA-STS Record Missing");
    });

    it("treats a posture it could not read as live, so a blip cannot hide findings", async () => {
      dnsMock.resolveTxt.mockImplementation(async (name: string) => {
        if (name === "example.com") return [["v=spf1 include:x.example -all"]];
        throw dnsError("ENODATA");
      });
      dnsMock.resolveMx.mockRejectedValue(dnsError("ETIMEOUT"));
      doh();
      const titles = (
        await checkDNSSecurity("example.com", "https://example.com")
      ).map((f) => f.title);
      expect(titles).toContain("No DKIM Records Found");
    });
  });

  describe("the mail domain argument", () => {
    it("judges mail records on the mail domain and host records on the host", async () => {
      dnsMock.resolveTxt.mockRejectedValue(dnsError("ENODATA"));
      dnsMock.resolveMx.mockRejectedValue(dnsError("ENODATA"));
      doh();
      await checkDNSSecurity(
        "www.example.com",
        "https://www.example.com",
        "example.com",
      );
      const txtNames = dnsMock.resolveTxt.mock.calls.map((c) => String(c[0]));
      // SPF, DMARC and the DKIM selectors are looked up under example.com.
      expect(txtNames).toContain("example.com");
      expect(txtNames).toContain("_dmarc.example.com");
      expect(txtNames.some((n) => n.endsWith("_domainkey.example.com"))).toBe(
        true,
      );
      // Nothing mail-shaped is asked of the www name. (The bare www name is
      // read once for the structured DNS records panel, which describes the
      // scanned host.)
      expect(txtNames.filter((n) => n.endsWith(".www.example.com"))).toEqual(
        [],
      );
      // MX belongs to the mail domain too.
      expect(dnsMock.resolveMx).toHaveBeenCalledWith("example.com");
      // NS is a property of the host being scanned.
      expect(dnsMock.resolveNs).toHaveBeenCalledWith("www.example.com");
    });
  });
});

describe("the dns branch and hosting platforms", () => {
  function dnsCalls() {
    return [
      ...dnsMock.resolveTxt.mock.calls,
      ...dnsMock.resolveMx.mock.calls,
      ...dnsMock.resolveNs.mock.calls,
      ...dnsMock.resolveSoa.mock.calls,
      ...dnsMock.resolveCname.mock.calls,
      ...dnsMock.resolveCaa.mock.calls,
      ...dnsMock.resolve4.mock.calls,
      ...dnsMock.resolve6.mock.calls,
    ];
  }

  it("makes no DNS lookup and returns nothing for a subdomain of vercel.app", async () => {
    const findings = await runAsyncChecks(
      "https://civilian-operations.vercel.app",
      ["dns"],
    );
    expect(findings).toEqual([]);
    expect(dnsCalls()).toEqual([]);
  });

  it("still plans the dns branch for a platform host, so progress denominators do not change", () => {
    expect(
      getPlannedAsyncBranches("https://civilian-operations.vercel.app", [
        "dns",
      ]),
    ).toEqual(["dns"]);
  });

  it.each([
    "https://notvercel.app",
    "https://vercel.app.example.com",
    "https://vercel.app",
  ])("still runs for %s", async (url) => {
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENODATA"));
    dnsMock.resolveMx.mockRejectedValue(dnsError("ENODATA"));
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });
    await runAsyncChecks(url, ["dns"]);
    expect(dnsMock.resolveTxt).toHaveBeenCalled();
  });

  it("judges www.fastmail.com by fastmail.com's records, not its own", async () => {
    dnsMock.resolveTxt.mockImplementation(async (name: string) => {
      if (name === "fastmail.com")
        return [["v=spf1 include:spf.messagingengine.com ?all"]];
      if (name === "_dmarc.fastmail.com") return [["v=DMARC1; p=none"]];
      if (name === "www.fastmail.com" || name.endsWith(".www.fastmail.com"))
        throw dnsError("ENOTFOUND");
      throw dnsError("ENODATA");
    });
    dnsMock.resolveMx.mockImplementation(async (name: string) => {
      if (name === "fastmail.com")
        return [{ exchange: "in1-smtp.messagingengine.com", priority: 10 }];
      throw dnsError("ENODATA");
    });
    dnsMock.resolveCname.mockImplementation(async (name: string) => {
      if (name === "fm1._domainkey.fastmail.com")
        return ["fm1.fastmail.com.dkim.fmhosted.com"];
      throw dnsError("ENOTFOUND");
    });
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });

    const titles = (
      await runAsyncChecks("https://www.fastmail.com/", ["dns"])
    ).map((f) => f.title);

    expect(titles).not.toContain("Missing SPF Record");
    expect(titles).not.toContain("No DKIM Records Found");
    expect(titles).not.toContain("Null MX Recommended for Non-Mail Domain");
  });

  it("asks for a domain's signing keys at the domain when www is scanned", async () => {
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENODATA"));
    dnsMock.resolveMx.mockRejectedValue(dnsError("ENODATA"));
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: unknown) => {
        const query = new URL(String(input)).searchParams;
        const isZone = query.get("name") === "fastmail.com";
        return {
          json: async () =>
            isZone && query.get("type") === "DS"
              ? { Status: 0, Answer: [{ data: "2371 13 1 9F0C2A41D7B3" }] }
              : { Status: 0 },
        };
      },
    );

    const titles = (
      await runAsyncChecks("https://www.fastmail.com/", ["dns"])
    ).map((f) => f.title);

    expect(titles).toContainEqual(expect.stringMatching(/SHA-1/));
  });

  it("leaves no timer pending once the dns branch has finished", async () => {
    vi.useFakeTimers();
    try {
      dnsMock.resolveTxt.mockRejectedValue(dnsError("ENODATA"));
      dnsMock.resolveMx.mockRejectedValue(dnsError("ENODATA"));
      dnsMock.resolveSoa.mockRejectedValue(dnsError("ENODATA"));
      dnsMock.resolveCaa.mockRejectedValue(dnsError("ENODATA"));
      vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
        {
          json: () => Promise.resolve({ AD: false }),
        },
      );
      await runAsyncChecks("https://example.com", ["dns"]);
      // The branch ceiling (12s) and the extended-DNS budget (8s) each used to
      // leave a bare setTimeout behind a branch that finished in milliseconds.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ── checkTLSCert ─────────────────────────────────────────────────────

describe("checkTLSCert", () => {
  function makeFakeCert(overrides: Record<string, unknown> = {}) {
    return {
      subject: { CN: "example.com" },
      subjectaltname: "DNS:example.com, DNS:www.example.com",
      issuer: { CN: "Let's Encrypt R3", O: "Let's Encrypt" },
      valid_from: new Date(Date.now() - 30 * 86400_000).toISOString(),
      valid_to: new Date(Date.now() + 60 * 86400_000).toISOString(),
      protocol: "TLSv1.3",
      ...overrides,
    };
  }

  function mockSocket(cert: ReturnType<typeof makeFakeCert>) {
    // We don't model a real TLSSocket; the test only needs the
    // callback to fire and the getters to return the fake cert.
    // Cast through `any` because TLS's TLSSocket type is heavy and
    // we mock the same surface area the checkTLSCert implementation
    // reads from.
    const sock: Record<string, unknown> = {
      on: vi.fn(),
      once: vi.fn(),
      destroy: vi.fn(),
      authorized: true,
      authorizationError: null,
      getPeerCertificate: () => cert,
      getProtocol: () => cert.protocol,
    };
    return sock;
  }

  function setupTlsMock(cert: ReturnType<typeof makeFakeCert>) {
    tlsMock.connect.mockImplementationOnce(((
      _opts: unknown,
      cb?: () => void,
    ) => {
      if (typeof cb === "function") setImmediate(cb);
      return mockSocket(cert);
    }) as unknown as typeof tls.connect);
  }

  it("returns no findings for a healthy certificate", async () => {
    setupTlsMock(makeFakeCert());
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(findings).toEqual([]);
  });

  it("returns weak-key finding for a real 1024-bit RSA certificate", async () => {
    setupTlsMock(makeFakeCert({ bits: 1024 }));
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    const weak = findings.find((f) => /weak.*key size/i.test(f.title));
    expect(weak).toBeDefined();
    // Deprecated, not broken: no published factoring reaches 1024 bits.
    expect(weak!.severity).toBe("high");
    expect(weak!.riskImpact).not.toMatch(/within reach of published factoring/);
  });

  it("escalates an RSA key below 1024 bits to critical", async () => {
    setupTlsMock(makeFakeCert({ bits: 768 }));
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    const weak = findings.find((f) => /weak.*key size/i.test(f.title));
    expect(weak?.severity).toBe("critical");
  });

  it("does not flag a 256-bit ECDSA P-256 certificate as a weak RSA key", async () => {
    setupTlsMock(
      makeFakeCert({
        bits: 256,
        asn1Curve: "prime256v1",
        nistCurve: "P-256",
      }),
    );
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(findings.some((f) => /weak.*key size/i.test(f.title))).toBe(false);
  });

  it("returns expired finding when valid_to is in the past", async () => {
    setupTlsMock(
      makeFakeCert({
        valid_to: new Date(Date.now() - 86400_000).toISOString(),
      }),
    );
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/expir/i);
  });

  it("returns weak-protocol finding for TLSv1 (literal)", async () => {
    setupTlsMock(
      makeFakeCert({
        protocol: "TLSv1",
      }),
    );
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/protocol|TLS|deprecated/i);
  });

  it("returns self-signed finding when socket.authorized is false with DEPTH_ZERO_SELF_SIGNED_CERT", async () => {
    const sock = mockSocket(makeFakeCert());
    sock.authorized = false;
    sock.authorizationError = Object.assign(new Error("self-signed"), {
      code: "DEPTH_ZERO_SELF_SIGNED_CERT",
    });
    tlsMock.connect.mockImplementationOnce(((
      _opts: unknown,
      cb?: () => void,
    ) => {
      if (typeof cb === "function") setImmediate(cb);
      return sock;
    }) as unknown as typeof tls.connect);
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/self.?signed/i);
  });

  /**
   * The two verification failures that used to produce a failing SSL grade and
   * no finding at all. checkTLSCert handled three authorization error codes and
   * had no branch for any other, so a certificate for the wrong hostname or one
   * chaining to an unknown CA was silently dropped while ssl-grade.ts capped the
   * grade to F for the same codes.
   */
  const unauthorized = (code: string, cert = makeFakeCert()) => {
    const sock = mockSocket(cert);
    sock.authorized = false;
    sock.authorizationError = Object.assign(new Error(code), { code });
    tlsMock.connect.mockImplementationOnce(((
      _opts: unknown,
      cb?: () => void,
    ) => {
      if (typeof cb === "function") setImmediate(cb);
      return sock;
    }) as unknown as typeof tls.connect);
  };

  it("reports a certificate issued for a different hostname", async () => {
    unauthorized(
      "ERR_TLS_CERT_ALTNAME_INVALID",
      makeFakeCert({ subjectaltname: "DNS:other.example.net" }),
    );
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    const hit = findings.find((f) => /match the hostname/i.test(f.title));
    expect(hit).toBeDefined();
    expect(hit?.severity).toBe("high");
    expect(hit?.evidence).toContain("other.example.net");
    expect(hit?.evidence).toContain("example.com");
  });

  it("names a certificate that is not valid yet, and only that", async () => {
    unauthorized(
      "CERT_NOT_YET_VALID",
      makeFakeCert({
        valid_from: new Date(Date.now() + 5 * 86400_000).toUTCString(),
      }),
    );
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(findings.map((f) => [f.title, f.category])).toEqual([
      ["Certificate Is Not Yet Valid", "ssl"],
    ]);
  });

  it("reports any other verification failure instead of dropping it", async () => {
    unauthorized("UNABLE_TO_GET_ISSUER_CERT_LOCALLY");
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    const hit = findings.find((f) => /untrusted/i.test(f.title));
    expect(hit).toBeDefined();
    expect(hit?.evidence).toContain("UNABLE_TO_GET_ISSUER_CERT_LOCALLY");
  });

  it("does not double-report a code that already has its own finding", async () => {
    unauthorized("DEPTH_ZERO_SELF_SIGNED_CERT");
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(findings.some((f) => /untrusted/i.test(f.title))).toBe(false);
  });

  it("returns SAN-missing finding when subjectaltname is absent", async () => {
    setupTlsMock(makeFakeCert({ subjectaltname: undefined }));
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(
      findings.some((f) => /subject alternative name/i.test(f.title)),
    ).toBe(true);
  });

  it("flags an ECDSA certificate on a curve below P-256", async () => {
    setupTlsMock(
      makeFakeCert({ bits: 192, asn1Curve: "prime192v1", nistCurve: "P-192" }),
    );
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(findings.some((f) => /ecdsa.*p-256/i.test(f.title))).toBe(true);
  });

  it("returns expired-chain finding when an intermediate in issuerCertificate is expired", async () => {
    const expiredIntermediate = {
      subject: { CN: "Expired Intermediate CA" },
      valid_to: new Date(Date.now() - 86400_000).toISOString(),
    };
    setupTlsMock(makeFakeCert({ issuerCertificate: expiredIntermediate }));
    const findings = await checkTLSCert(
      "example.com",
      "https://example.com",
      443,
      "ssl",
    );
    expect(
      findings.some((f) => /expired certificate in ca chain/i.test(f.title)),
    ).toBe(true);
  });
});

// ── checkRobotsTxt / checkSecurityTxt ────────────────────────────────

describe("checkRobotsTxt", () => {
  it("returns no findings when fetch returns 404", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 404,
    });
    const findings = await checkRobotsTxt("https://example.com");
    expect(findings).toEqual([]);
  });

  it("names the scanner in the User-Agent of every request it makes", async () => {
    const fetchMock = vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>);
    fetchMock.mockResolvedValue({ ok: false, status: 404 });
    await checkRobotsTxt("https://example.com");

    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    for (const [, init] of fetchMock.mock.calls) {
      expect(userAgentOf(init as RequestInit)).toBe(SCANNER_UA);
    }
    expect(SCANNER_UA).toContain(SCANNER_UA_PRODUCT);
  });

  it("returns sensitive-paths finding when robots.txt exposes admin/internal paths", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      get body() {
        return streamOf(
          "User-agent: *\nDisallow: /admin\nDisallow: /backup\nDisallow: /.env",
        );
      },
    });
    const findings = await checkRobotsTxt("https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/sensitive|robots\.txt/i);
  });

  it("dedupes the same sensitive path repeated across multiple User-agent blocks", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      get body() {
        return streamOf(
          "User-agent: *\nDisallow: /backup\n\nUser-agent: GPTBot\nDisallow: /backup\n",
        );
      },
    });
    const findings = await checkRobotsTxt("https://example.com");
    expect(findings.length).toBe(1);
    // Reported as one distinct sensitive path, not "2 sensitive path(s)"
    // with the same line listed twice.
    expect(findings[0].evidence).toContain("found 1 sensitive path(s)");
    expect(findings[0].evidence.match(/Disallow:\s*\/backup/gi)?.length).toBe(
      1,
    );
  });

  describe("what counts as revealing", () => {
    async function robots(body: string) {
      vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
        {
          ok: true,
          status: 200,
          get body() {
            return streamOf(body);
          },
        },
      );
      return checkRobotsTxt("https://example.com");
    }

    it("stays quiet on the stock WordPress robots.txt", async () => {
      expect(
        await robots(
          "User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n",
        ),
      ).toEqual([]);
    });

    it("stays quiet on the web.config line of Drupal's stock file", async () => {
      expect(
        await robots(
          ["User-agent: *", "Disallow: /web.config", "Disallow: /admin/"].join(
            "\n",
          ),
        ),
      ).toEqual([]);
    });

    it("stays quiet on Shopify's documented default", async () => {
      expect(
        await robots(
          [
            "User-agent: *",
            "Disallow: /admin",
            "Disallow: /cart",
            "Disallow: /orders",
            "Disallow: /checkouts/",
            "Disallow: /checkout",
            "Disallow: /carts",
            "Disallow: /account",
            "Disallow: /collections/*sort_by*",
            "Disallow: /*/checkouts",
            "Disallow: /search",
          ].join("\n"),
        ),
      ).toEqual([]);
    });

    it("reads the field name case-insensitively", async () => {
      const findings = await robots("user-agent: *\ndisallow: /backup\n");
      expect(findings).toHaveLength(1);
      expect(findings[0].evidence).toContain("/backup");
    });

    it.each([
      "/backup",
      "/.env",
      "/.git/",
      "/admin-portal-2024/",
      "/db/dump.sql",
      "/staging",
      "/exports/customers.zip",
      "/private/",
    ])("flags %s", async (path) => {
      const findings = await robots(`User-agent: *\nDisallow: ${path}\n`);
      expect(findings).toHaveLength(1);
    });

    it("rates a path that only names a place as info", async () => {
      const findings = await robots(
        "User-agent: *\nDisallow: /admin-portal-2024/\nDisallow: /staging\n",
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe("info");
    });

    it.each(["/.env", "/.git/", "/backup", "/db/dump.sql", "/private/"])(
      "rates %s as low, because the line names data and not just a door",
      async (path) => {
        const findings = await robots(`User-agent: *\nDisallow: ${path}\n`);
        expect(findings).toHaveLength(1);
        expect(findings[0].severity).toBe("low");
      },
    );

    it("takes the higher tier when a place and a data path are listed together", async () => {
      const findings = await robots(
        "User-agent: *\nDisallow: /staging\nDisallow: /.env\n",
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe("low");
    });

    it("lists only the revealing lines when stock and revealing paths are mixed", async () => {
      const findings = await robots(
        "User-agent: *\nDisallow: /admin\nDisallow: /cart\nDisallow: /backup-2024/\n",
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].evidence).toContain("found 1 sensitive path(s)");
      expect(findings[0].evidence).toContain("/backup-2024/");
      expect(findings[0].evidence).not.toMatch(/Disallow:\s*\/admin\s/);
      expect(findings[0].evidence).not.toContain("/cart");
    });

    it("ignores trailing comments and wildcards when comparing against the stock list", async () => {
      expect(
        await robots("User-agent: *\nDisallow: /admin/* # keep out\n"),
      ).toEqual([]);
    });
  });

  it("returns no findings when robots.txt only blocks public paths", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      get body() {
        return streamOf("User-agent: *\nDisallow: /search?q=*\nAllow: /");
      },
    });
    const findings = await checkRobotsTxt("https://example.com");
    expect(findings).toEqual([]);
  });

  it("follows an apex-to-www redirect instead of treating it as missing", async () => {
    // Regression test: raw fetch + FETCH_OPTS's redirect: "error" used to
    // throw on this 301, which Promise/try-catch swallowed as "no findings"
    // even though the sensitive paths were reachable via the redirect.
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: unknown) => {
        const url =
          typeof input === "string" ? input : (input as URL).toString();
        if (url === "https://example.com/robots.txt") {
          return {
            ok: false,
            status: 301,
            headers: {
              get: (name: string) =>
                name.toLowerCase() === "location"
                  ? "https://www.example.com/robots.txt"
                  : null,
            },
          };
        }
        if (url === "https://www.example.com/robots.txt") {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf(
                "User-agent: *\nDisallow: /admin\nDisallow: /backup",
              );
            },
          };
        }
        return { ok: false, status: 404 };
      },
    );
    const findings = await checkRobotsTxt("https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/sensitive|robots\.txt/i);
  });

  it("does not follow an apex-to-www redirect when www resolves to a private address", async () => {
    const lookupMock = vi.mocked(dns.lookup) as unknown as ReturnType<
      typeof vi.fn
    >;
    lookupMock.mockImplementation(async (host: string) => [
      {
        address: host === "www.example.com" ? "10.0.0.9" : "93.184.216.34",
        family: 4,
      },
    ]);
    const fetchMock = vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>);
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = typeof input === "string" ? input : (input as URL).toString();
      return url === "https://example.com/robots.txt"
        ? {
            ok: false,
            status: 301,
            headers: {
              get: (name: string) =>
                name.toLowerCase() === "location"
                  ? "https://www.example.com/robots.txt"
                  : null,
            },
          }
        : { ok: false, status: 404 };
    });
    try {
      await checkRobotsTxt("https://example.com");
    } finally {
      lookupMock.mockImplementation(async () => [
        { address: "93.184.216.34", family: 4 },
      ]);
    }
    const fetched = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(fetched).toContain("https://example.com/robots.txt");
    expect(fetched).not.toContain("https://www.example.com/robots.txt");
  });
});

describe("checkSecurityTxt", () => {
  it("returns missing finding when security.txt is absent", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 404,
    });
    const findings = await checkSecurityTxt("https://example.com");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].title).toMatch(/security\.txt/i);
  });

  /** A security.txt whose body is whatever the test needs it to be. */
  function serveSecurityTxt(body: string) {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://example.com/.well-known/security.txt",
      get body() {
        return streamOf(body);
      },
      headers: { get: () => null },
    });
  }

  it("returns no findings when security.txt is present and current", async () => {
    serveSecurityTxt(
      "Contact: mailto:security@example.com\nExpires: 2099-12-31T23:59:59z",
    );
    expect(await checkSecurityTxt("https://example.com")).toEqual([]);
  });

  it("reports an expired file, which researchers are told not to rely on", async () => {
    // The check used to ask whether the response was a 200 and return, so it
    // fetched the file and never read it. RFC 9116 makes Expires required
    // precisely so the contact details cannot rot unnoticed: past that date
    // the disclosure channel is closed from the researcher's side while the
    // file is still being served.
    serveSecurityTxt(
      "Contact: mailto:security@example.com\nExpires: 2024-06-30T23:59:59.000Z",
    );
    const findings = await checkSecurityTxt("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toMatch(/expired/i);
  });

  it("reports a file with no Expires field at all", async () => {
    serveSecurityTxt("Contact: mailto:security@example.com");
    const findings = await checkSecurityTxt("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toMatch(/no expires/i);
  });

  it("suggests a date that is still ahead", async () => {
    serveSecurityTxt("Contact: mailto:security@example.com");
    const [finding] = await checkSecurityTxt("https://example.com");
    const date = /Expires: (\S+)/.exec(finding.codeExamples[0].code)?.[1];
    expect(Date.parse(date ?? "")).toBeGreaterThan(Date.now());
  });

  it("does not read a commented-out Expires as the field", async () => {
    // Every RFC 9116 comment begins with #, so prose about the field is not
    // the field, and the line anchor is what separates them.
    serveSecurityTxt(
      "Contact: mailto:security@example.com\n# Expires: see our policy page",
    );
    const findings = await checkSecurityTxt("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toMatch(/no expires/i);
  });

  describe("a 200 that is not a security.txt", () => {
    const SPA_SHELL =
      '<!doctype html><html><head><title>App</title></head><body><div id="root"></div></body></html>';

    function serve(body: string, contentType: string | null) {
      vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
        {
          ok: true,
          status: 200,
          url: "https://example.com/.well-known/security.txt",
          get body() {
            return streamOf(body);
          },
          headers: {
            get: (name: string) =>
              name.toLowerCase() === "content-type" ? contentType : null,
          },
        },
      );
    }

    it("counts an SPA shell as missing, and draws no Expires finding against markup", async () => {
      serve(SPA_SHELL, "text/html; charset=utf-8");
      const findings = await checkSecurityTxt("https://example.com");
      expect(findings).toHaveLength(1);
      expect(findings[0].title).toBe("Missing security.txt");
    });

    it("counts an HTML shell as missing even when it is served as text/plain", async () => {
      serve(SPA_SHELL, "text/plain");
      const findings = await checkSecurityTxt("https://example.com");
      expect(findings.map((f) => f.title)).toEqual(["Missing security.txt"]);
    });

    it("accepts a text/plain file that has no Contact line", async () => {
      serve("Expires: 2099-12-31T23:59:59z", "text/plain; charset=utf-8");
      expect(await checkSecurityTxt("https://example.com")).toEqual([]);
    });

    it("accepts a file with a Contact line whatever content type it was served as", async () => {
      serve(
        "Contact: mailto:security@example.com\nExpires: 2099-12-31T23:59:59z",
        "application/octet-stream",
      );
      expect(await checkSecurityTxt("https://example.com")).toEqual([]);
    });

    it("counts plain prose with no Contact line and no text/plain as missing", async () => {
      serve("Nothing to see here", "application/octet-stream");
      const findings = await checkSecurityTxt("https://example.com");
      expect(findings.map((f) => f.title)).toEqual(["Missing security.txt"]);
    });

    it("falls back to /security.txt when the .well-known path is a shell", async () => {
      vi.mocked(
        fetch as unknown as ReturnType<typeof vi.fn>,
      ).mockImplementation(async (input: unknown) => {
        const url =
          typeof input === "string" ? input : (input as URL).toString();
        return url.endsWith("/.well-known/security.txt")
          ? new Response(SPA_SHELL, {
              status: 200,
              headers: { "content-type": "text/html" },
            })
          : new Response(
              "Contact: mailto:security@example.com\nExpires: 2099-12-31T23:59:59z",
              { status: 200, headers: { "content-type": "text/plain" } },
            );
      });
      expect(await checkSecurityTxt("https://example.com")).toEqual([]);
    });
  });

  it("finds security.txt when the apex redirects to www and only www serves it (walmart.com case)", async () => {
    // Regression test for the false "Missing security.txt" finding on
    // walmart.com: the apex domain 301-redirects every path to www, and
    // only www.walmart.com/.well-known/security.txt actually serves the
    // file. With raw fetch + FETCH_OPTS's redirect: "error", both probes
    // threw on the 301 and the check reported "missing" even though a real,
    // valid security.txt existed one hop away. checkSecurityTxt now goes
    // through safeFetch, which follows this apex<->www redirect (validating
    // each hop against SSRF rules) instead of giving up on the first 3xx.
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: unknown) => {
        const url =
          typeof input === "string" ? input : (input as URL).toString();

        const redirectTo = (location: string) => ({
          ok: false,
          status: 301,
          headers: {
            get: (name: string) =>
              name.toLowerCase() === "location" ? location : null,
          },
        });

        if (url === "https://walmart.com/.well-known/security.txt") {
          return redirectTo("https://www.walmart.com/.well-known/security.txt");
        }
        if (url === "https://walmart.com/security.txt") {
          return redirectTo("https://www.walmart.com/security.txt");
        }
        if (url === "https://www.walmart.com/.well-known/security.txt") {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf(
                "Contact: https://corporate.walmart.com/article/responsible-disclosure-policy\nPreferred-Languages: en\nCanonical: https://walmart.com/.well-known/security.txt\nPolicy: https://corporate.walmart.com/privacy-security\nHiring: https://careers.walmart.com",
              );
            },
          };
        }
        // Only .well-known serves it; bare /security.txt on www is still 404.
        if (url === "https://www.walmart.com/security.txt") {
          return { ok: false, status: 404 };
        }
        return { ok: false, status: 404 };
      },
    );

    // The regression is that the file was reported MISSING when a redirect
    // stood between the apex and it. Whether that file also happens to lack
    // an Expires line is a different, correct finding.
    const findings = await checkSecurityTxt("https://walmart.com");
    expect(findings.some((f) => /missing/i.test(f.title))).toBe(false);
  });
});

// ── checkLiveFetch ───────────────────────────────────────────────────

describe("checkLiveFetch", () => {
  it("returns missing security.txt finding when security.txt is absent", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 404,
    });
    const findings = await checkLiveFetch("https://example.com");
    // robots.txt 404 → no findings. security.txt 404 → missing finding.
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.some((f) => /security\.txt/i.test(f.title))).toBe(true);
  });

  it("returns robots.txt sensitive-path finding when robots.txt exposes admin", async () => {
    const futureDate = new Date(Date.now() + 365 * 86400_000).toUTCString();
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: unknown) => {
        const url =
          typeof input === "string" ? input : (input as URL).toString();
        if (url.includes("robots.txt")) {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf(
                "User-agent: *\nDisallow: /admin\nDisallow: /backup",
              );
            },
          };
        }
        if (url.includes("security.txt")) {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf("Contact: mailto:security@example.com");
            },
            headers: {
              get: (name: string) =>
                name.toLowerCase() === "expires" ? futureDate : null,
            },
          };
        }
        return { ok: false, status: 404 };
      },
    );
    const findings = await checkLiveFetch("https://example.com");
    const titles = findings.map((f) => f.title);
    expect(titles.some((t) => /sensitive|robots/i.test(t))).toBe(true);
  });

  it("never reports CORS origin reflection, dangerous HTTP methods, or X-Forwarded-Host injection, even when every response would trigger them", async () => {
    // These three probes moved out of checkLiveFetch's bundle into the
    // active-probes branch (gated behind explicit opt-in + verified domain
    // ownership) since they send crafted requests to the target itself. A
    // mock that would trip all three if they were still wired in here
    // proves the exclusion, not just an absence of test setup.
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      get body() {
        return streamOf("reflects vulnradar-host-probe.invalid");
      },
      headers: {
        get: (name: string) => {
          const key = name.toLowerCase();
          if (key === "access-control-allow-origin")
            return "https://cors-probe.vulnradar.test";
          if (key === "access-control-allow-credentials") return "true";
          if (key === "allow") return "GET, POST, TRACE, CONNECT";
          if (key === "location") return null;
          return null;
        },
      },
    });
    const findings = await checkLiveFetch("https://example.com");
    const titles = findings.map((f) => f.title);
    expect(titles.some((t) => /cors/i.test(t))).toBe(false);
    expect(titles.some((t) => /trace|connect method/i.test(t))).toBe(false);
    expect(titles.some((t) => /host header injection/i.test(t))).toBe(false);
  });

  // AUDIT-012#perf-03: robots.txt, security.txt and the 23 exposed-file
  // probes are all questions about the ORIGIN; only the bucket-listing check
  // reads this page's own body. A crawl runs the first three once and the
  // fourth per page, so the split has to actually hold.
  describe("branch scope", () => {
    function fetchedPaths() {
      return vi
        .mocked(fetch as unknown as ReturnType<typeof vi.fn>)
        .mock.calls.map(([input]) =>
          typeof input === "string" ? input : String(input),
        );
    }

    it("fetches only the origin-level paths in the host scope", async () => {
      vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
        { ok: false, status: 404 },
      );

      await checkLiveFetch("https://example.com/deep/page", "host");
      const paths = fetchedPaths();

      expect(paths.some((p) => p.includes("robots.txt"))).toBe(true);
      expect(paths.some((p) => p.includes("security.txt"))).toBe(true);
      expect(paths.some((p) => p.includes("/.env"))).toBe(true);
      // The bucket-listing check reads the page in the page-scoped half. The
      // host half reads it once too, for the packs' referenced storage URLs,
      // and only when a pack declares one.
      expect(
        paths.filter((p) => p.endsWith("/deep/page")).length,
      ).toBeLessThanOrEqual(1);
    });

    // AUDIT-012#perf-21: all 23 exposed-file probes were dispatched at once,
    // so one scan opened 23 simultaneous connections to a single origin. The
    // burst reads as abuse to a rate limiter, and the 429 it provokes is
    // indistinguishable here from "the file is not exposed".
    it("keeps the exposed-file probes to a bounded number in flight", async () => {
      let inFlight = 0;
      let peakProbeConcurrency = 0;
      const probePaths = new Set([
        "/.git/config",
        "/.git/HEAD",
        "/.env",
        "/.env.local",
        "/.env.production",
        "/.htpasswd",
        "/phpinfo.php",
        "/info.php",
        "/docker-compose.yml",
        "/phpmyadmin/",
        "/adminer.php",
        "/backup.sql",
        "/terraform.tfstate",
        "/wp-json/wp/v2/users",
        "/metrics",
        "/.npmrc",
        "/web.config",
        "/debug.log",
        "/package-lock.json",
        "/jenkins/",
        "/consul/",
        "/minio/",
        "/rabbitmq/",
      ]);
      vi.mocked(
        fetch as unknown as ReturnType<typeof vi.fn>,
      ).mockImplementation(async (input: unknown) => {
        const href = typeof input === "string" ? input : String(input);
        const isProbe = probePaths.has(new URL(href).pathname);
        if (isProbe) {
          inFlight++;
          peakProbeConcurrency = Math.max(peakProbeConcurrency, inFlight);
        }
        // Yield twice so several probes are genuinely overlapping rather
        // than each resolving before the next is dispatched.
        await Promise.resolve();
        await Promise.resolve();
        if (isProbe) inFlight--;
        return { ok: false, status: 404, text: async () => "" };
      });

      await checkLiveFetch("https://example.com", "host");

      // At least a few probes ran (the guard would pass trivially otherwise).
      expect(peakProbeConcurrency).toBeGreaterThan(1);
      expect(peakProbeConcurrency).toBeLessThanOrEqual(6);
    });

    it("fetches only the page itself in the page scope", async () => {
      vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
        { ok: false, status: 404 },
      );

      await checkLiveFetch("https://example.com/deep/page", "page");
      const paths = fetchedPaths();

      expect(paths.some((p) => p.includes("robots.txt"))).toBe(false);
      expect(paths.some((p) => p.includes("security.txt"))).toBe(false);
      expect(paths.some((p) => p.includes("/.env"))).toBe(false);
    });

    it("never reports a missing security.txt from the page scope (it never looked)", async () => {
      vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
        { ok: false, status: 404 },
      );

      const findings = await checkLiveFetch("https://example.com", "page");
      expect(findings.some((f) => /security\.txt/i.test(f.title))).toBe(false);
    });

    it("connects every host probe to the approved address without rewriting the URL", async () => {
      vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
        new Response("", { status: 404 }),
      );

      await checkLiveFetch("http://example.com", "host");

      const calls = vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mock
        .calls;
      expect(calls.length).toBeGreaterThan(3);
      for (const [input, init] of calls) {
        const href = typeof input === "string" ? input : String(input);
        expect(new URL(href).hostname).toBe("example.com");
        const dispatcher = (init as { dispatcher?: unknown }).dispatcher;
        expect(dispatcher).toBeInstanceOf(PinnedDispatcher);
        expect((dispatcher as PinnedDispatcher).address).toBe("93.184.216.34");
        expect((dispatcher as PinnedDispatcher).hostname).toBe("example.com");
        expect(new Headers((init as RequestInit).headers).has("host")).toBe(
          false,
        );
      }
    });
  });
});

describe("checkLiveFetch: service exposure probes", () => {
  /** Answers one path with a body; every other probe gets a 404. */
  function answer(path: string, status: number, body: string, ct: string) {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: unknown) => {
        const href = typeof input === "string" ? input : String(input);
        const u = new URL(href);
        if (`${u.pathname}${u.search}` === path) {
          return new Response(body, {
            status,
            headers: { "content-type": ct },
          });
        }
        return new Response("", { status: 404 });
      },
    );
  }

  const titles = async () =>
    (await checkLiveFetch("https://example.com", "host")).map((f) => f.title);

  it("reports the Go pprof index", async () => {
    answer(
      "/debug/pprof/",
      200,
      "<html><head><title>/debug/pprof/</title></head><body>/debug/pprof/<br><p>Set debug=1 as a query parameter to export in legacy text format</p><br>Types of profiles available:<table><tr><td>3</td><td><a href='goroutine?debug=1'>goroutine</a></td></tr></table></body></html>",
      "text/html; charset=utf-8",
    );
    expect(await titles()).toContain("Go pprof Debug Endpoints Exposed");
  });

  it("does not report an SPA shell that answers every path", async () => {
    answer(
      "/debug/pprof/",
      200,
      "<!doctype html><html><head><title>My App</title></head><body><div id=root></div></body></html>",
      "text/html",
    );
    expect(await titles()).not.toContain("Go pprof Debug Endpoints Exposed");
  });

  it("reports a reachable Symfony profiler", async () => {
    answer(
      "/_profiler/",
      200,
      '<!DOCTYPE html><html><head><title>Symfony Profiler</title></head><body><div class="sf-toolbar"></div></body></html>',
      "text/html; charset=UTF-8",
    );
    expect(await titles()).toContain("Symfony Profiler Exposed");
  });

  it("reports Grafana dashboards listed to an anonymous request, without their titles", async () => {
    answer(
      "/api/search?limit=5",
      200,
      JSON.stringify([
        {
          id: 1,
          uid: "abc123",
          title: "Payments production",
          type: "dash-db",
          url: "/d/abc123/payments",
        },
      ]),
      "application/json",
    );
    const findings = await checkLiveFetch("https://example.com", "host");
    const grafana = findings.find(
      (f) => f.title === "Grafana Dashboards Readable Without Login",
    );
    expect(grafana).toBeDefined();
    expect(grafana!.evidence).not.toContain("Payments production");
  });

  describe("IIS web.config", () => {
    const real =
      '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <connectionStrings><add name="Db" connectionString="Server=x;Password=y" /></connectionStrings>\n</configuration>';

    it("reports a real web.config", async () => {
      answer("/web.config", 200, real, "application/xml");
      expect(await titles()).toContain("IIS web.config File Exposed");
    });

    const severityOf = async () =>
      (await checkLiveFetch("https://example.com", "host")).find(
        (f) => f.title === "IIS web.config File Exposed",
      )?.severity;

    it("rates one that holds a connection string as high", async () => {
      answer("/web.config", 200, real, "application/xml");
      expect(await severityOf()).toBe("high");
    });

    it("rates one that holds a machine key or a password as high", async () => {
      answer(
        "/web.config",
        200,
        '<configuration><system.web><machineKey validationKey="x" /></system.web></configuration>',
        "application/xml",
      );
      expect(await severityOf()).toBe("high");
    });

    it("rates one with a populated appSettings block as high", async () => {
      answer(
        "/web.config",
        200,
        '<configuration><appSettings><add key="ApiKey" value="x" /></appSettings></configuration>',
        "application/xml",
      );
      expect(await severityOf()).toBe("high");
    });

    it("rates one that holds only rewrite rules as low", async () => {
      answer(
        "/web.config",
        200,
        '<?xml version="1.0"?><configuration><system.webServer><rewrite><rules><rule name="spa"><action type="Rewrite" url="/index.html" /></rule></rules></rewrite></system.webServer></configuration>',
        "application/xml",
      );
      expect(await severityOf()).toBe("low");
    });

    it("rates one with an empty appSettings element as low", async () => {
      answer(
        "/web.config",
        200,
        "<configuration><appSettings></appSettings></configuration>",
        "application/xml",
      );
      expect(await severityOf()).toBe("low");
    });

    it("reports one served without an XML declaration or a content type that says XML", async () => {
      answer(
        "/web.config",
        200,
        "<configuration><system.web></system.web></configuration>",
        "text/plain",
      );
      expect(await titles()).toContain("IIS web.config File Exposed");
    });

    it("does not report a catch-all HTML page that happens to mention the tags", async () => {
      answer(
        "/web.config",
        200,
        "<!doctype html><html><body><pre>&lt;configuration&gt;</pre><code><configuration></code></body></html>",
        "text/html",
      );
      expect(await titles()).not.toContain("IIS web.config File Exposed");
    });

    it("does not report HTML served without a content type", async () => {
      answer(
        "/web.config",
        200,
        "<html><body>How to edit <configuration> in IIS</body></html>",
        "text/plain",
      );
      expect(await titles()).not.toContain("IIS web.config File Exposed");
    });

    it("reports one that opens with comments before the root element", async () => {
      answer(
        "/web.config",
        200,
        '\uFEFF<?xml version="1.0"?>\n<!-- a -->\n<!---->  <configuration>\n</configuration>',
        "application/xml",
      );
      expect(await titles()).toContain("IIS web.config File Exposed");
    });

    it("reads a body of many comment pairs in linear time and rejects an unclosed one", async () => {
      answer(
        "/web.config",
        200,
        "<!--" + "--><!--".repeat(50_000),
        "application/xml",
      );
      const started = Date.now();
      expect(await titles()).not.toContain("IIS web.config File Exposed");
      expect(Date.now() - started).toBeLessThan(5_000);
    });

    it("does not report a document that has <configuration> only somewhere inside", async () => {
      answer(
        "/web.config",
        200,
        '<?xml version="1.0"?><error>unknown element <configuration> here</error>',
        "application/xml",
      );
      expect(await titles()).not.toContain("IIS web.config File Exposed");
    });
  });

  it("does not take another application's JSON at /api/search for Grafana", async () => {
    answer(
      "/api/search?limit=5",
      200,
      JSON.stringify([{ id: 1, name: "a product", type: "product" }]),
      "application/json",
    );
    expect(await titles()).not.toContain(
      "Grafana Dashboards Readable Without Login",
    );
  });
});

describe("checkCspNonceReuse", () => {
  function respondWithNonces(...nonces: (string | null)[]) {
    let call = 0;
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async () => {
        const nonce = nonces[Math.min(call++, nonces.length - 1)];
        return {
          ok: true,
          status: 200,
          text: async () => "<html></html>",
          headers: {
            get: (name: string) =>
              name.toLowerCase() === "content-security-policy" && nonce
                ? `script-src 'self' 'nonce-${nonce}'; object-src 'none'`
                : null,
          },
        };
      },
    );
  }

  it("reports a nonce that is the same on two responses, without printing it", async () => {
    respondWithNonces("c3RhdGljLW5vbmNlLTEyMw==", "c3RhdGljLW5vbmNlLTEyMw==");
    const [finding] = await checkCspNonceReuse("https://example.com/");
    expect(finding.title).toBe("CSP Nonce Is Reused Across Responses");
    expect(finding.evidence).not.toContain("c3RhdGljLW5vbmNlLTEyMw");
  });

  it("stays quiet when the nonce changes per response", async () => {
    respondWithNonces("Zmlyc3Qtbm9uY2UtdmFsdWU=", "c2Vjb25kLW5vbmNlLXZhbHVl");
    expect(await checkCspNonceReuse("https://example.com/")).toEqual([]);
  });

  it("shares one fetch of the page with the other checks that read it", async () => {
    // The bucket-listing check and this one used to fetch the page
    // separately, alongside the OSV lookup, in the same second.
    respondWithNonces(null);
    await Promise.all([
      checkCspNonceReuse("https://example.com/"),
      checkBucketListing("https://example.com/"),
    ]);
    const pageFetches = vi
      .mocked(fetch as unknown as ReturnType<typeof vi.fn>)
      .mock.calls.filter(([input]) =>
        String(input).startsWith("https://example.com/"),
      );
    expect(pageFetches).toHaveLength(1);
  });

  it("makes no second request when the page uses no nonce", async () => {
    respondWithNonces(null);
    expect(await checkCspNonceReuse("https://example.com/")).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

// ── checkActiveCORS / checkActiveHttpMethods / checkXForwardedHostInjection ──
// These moved out of checkLiveFetch's unconditional bundle and now run only
// from buildBranches' active-probes branch (see the checkLiveFetch exclusion
// test above), the same domain-ownership-gated treatment checkGraphQLIntrospection
// already got. Tested directly here since they're no longer reachable through
// checkLiveFetch.

describe("checkActiveCORS", () => {
  it("reports reflected-Origin CORS with credentials at critical severity", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => {
          const key = name.toLowerCase();
          if (key === "access-control-allow-origin")
            return "https://cors-probe.vulnradar.test";
          if (key === "access-control-allow-credentials") return "true";
          return null;
        },
      },
    });
    const findings = await checkActiveCORS("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("critical");
    expect(findings[0].title).toMatch(/credentials/i);
  });

  it("reports reflected-Origin CORS without credentials at high severity", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === "access-control-allow-origin"
            ? "https://cors-probe.vulnradar.test"
            : null,
      },
    });
    const findings = await checkActiveCORS("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("high");
  });

  it("reports nothing when the server does not reflect the probe Origin", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
    });
    const findings = await checkActiveCORS("https://example.com");
    expect(findings).toEqual([]);
  });

  it("reports nothing for a wildcard Access-Control-Allow-Origin (handled by the passive check instead)", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === "access-control-allow-origin" ? "*" : null,
      },
    });
    const findings = await checkActiveCORS("https://example.com");
    expect(findings).toEqual([]);
  });
});

describe("checkActiveHttpMethods", () => {
  it("reports confirmed TRACE at low severity when the TRACE request echoes the request", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (_input: unknown, init?: RequestInit) => {
        if (init?.method === "TRACE") {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf("TRACE / HTTP/1.1\r\nUser-Agent: test\r\n");
            },
          };
        }
        return {
          ok: true,
          status: 200,
          headers: {
            get: (name: string) => (name === "allow" ? "GET, TRACE" : null),
          },
        };
      },
    );
    const findings = await checkActiveHttpMethods("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("HTTP TRACE Method Enabled");
    expect(findings[0].severity).toBe("low");
  });

  it("reports advertised-but-unconfirmed TRACE at low severity when the TRACE request fails", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (_input: unknown, init?: RequestInit) => {
        if (init?.method === "TRACE") throw new Error("blocked");
        return {
          ok: true,
          status: 200,
          headers: {
            get: (name: string) => (name === "allow" ? "GET, TRACE" : null),
          },
        };
      },
    );
    const findings = await checkActiveHttpMethods("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("HTTP TRACE Advertised in Allow Header");
    expect(findings[0].severity).toBe("low");
  });

  it("reports CONNECT exposure separately from TRACE", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name === "allow" ? "GET, CONNECT" : null),
      },
    });
    const findings = await checkActiveHttpMethods("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("HTTP CONNECT Method Exposed");
  });

  it("reports nothing when the Allow header only lists ordinary methods", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name === "allow" ? "GET, POST, HEAD" : null),
      },
    });
    const findings = await checkActiveHttpMethods("https://example.com");
    expect(findings).toEqual([]);
  });
});

describe("checkXForwardedHostInjection", () => {
  it("reports host header injection when the probed host is reflected in the response body", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      get body() {
        return streamOf(
          '<link rel="canonical" href="https://vulnradar-host-probe.invalid/">',
        );
      },
      headers: { get: () => null },
    });
    const findings = await checkXForwardedHostInjection("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Host Header Injection Risk");
  });

  it("reports host header injection when the probed host is reflected in a Location header", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 302,
      get body() {
        return streamOf("");
      },
      headers: {
        get: (name: string) =>
          name.toLowerCase() === "location"
            ? "https://vulnradar-host-probe.invalid/reset"
            : null,
      },
    });
    const findings = await checkXForwardedHostInjection("https://example.com");
    expect(findings).toHaveLength(1);
    expect(findings[0].evidence).toMatch(/Location header/);
  });

  it("reports nothing when the probed host is not reflected anywhere", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      get body() {
        return streamOf("<html>ordinary page</html>");
      },
      headers: { get: () => null },
    });
    const findings = await checkXForwardedHostInjection("https://example.com");
    expect(findings).toEqual([]);
  });
});

// ── checkBucketListing ───────────────────────────────────────────────

describe("checkBucketListing", () => {
  it("produces a finding when a referenced S3 bucket is publicly listable", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: unknown) => {
        const url =
          typeof input === "string" ? input : (input as URL).toString();
        if (url === "https://example.com/") {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf(
                '<html><body><a href="https://leaky-bucket.s3.amazonaws.com/backup.zip">backup</a></body></html>',
              );
            },
          };
        }
        if (url === "https://leaky-bucket.s3.amazonaws.com/") {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf(
                '<?xml version="1.0"?><ListBucketResult><Name>leaky-bucket</Name><Contents><Key>backup.zip</Key></Contents></ListBucketResult>',
              );
            },
          };
        }
        return {
          ok: false,
          status: 404,
          get body() {
            return streamOf("");
          },
        };
      },
    );

    const findings = await checkBucketListing("https://example.com");
    expect(findings.length).toBe(1);
    expect(findings[0].title).toMatch(/Publicly Listable/i);
    expect(findings[0].severity).toBe("high");
    expect(findings[0].category).toBe("information-disclosure");
    expect(findings[0].evidence).toContain("leaky-bucket.s3.amazonaws.com");
  });

  it("returns no findings when the referenced bucket denies access", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: unknown) => {
        const url =
          typeof input === "string" ? input : (input as URL).toString();
        if (url === "https://example.com/") {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf(
                '<html><body><img src="https://private-bucket.s3.amazonaws.com/logo.png"></body></html>',
              );
            },
          };
        }
        if (url === "https://private-bucket.s3.amazonaws.com/") {
          return {
            ok: false,
            status: 403,
            get body() {
              return streamOf(
                '<?xml version="1.0"?><Error><Code>AccessDenied</Code></Error>',
              );
            },
          };
        }
        return {
          ok: false,
          status: 404,
          get body() {
            return streamOf("");
          },
        };
      },
    );

    const findings = await checkBucketListing("https://example.com");
    expect(findings).toEqual([]);
  });

  it("returns no findings when the page references no bucket-shaped URLs", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      get body() {
        return streamOf("<html><body>nothing here</body></html>");
      },
    });

    const findings = await checkBucketListing("https://example.com");
    expect(findings).toEqual([]);
  });

  it("applies the SSRF guard: never fetches a probe whose hostname resolves to a private IP", async () => {
    dnsLookupMock.mockImplementation(async (hostname: string) => {
      if (hostname === "internal-bucket.s3.amazonaws.com") {
        return [{ address: "10.0.0.5", family: 4 }];
      }
      return [{ address: "93.184.216.34", family: 4 }];
    });

    const fetchedUrls: string[] = [];
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: unknown) => {
        const url =
          typeof input === "string" ? input : (input as URL).toString();
        fetchedUrls.push(url);
        if (url === "https://example.com/") {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf(
                '<html><body><a href="https://internal-bucket.s3.amazonaws.com/x">x</a></body></html>',
              );
            },
          };
        }
        // Would only be reached if the SSRF guard failed to block the probe.
        return {
          ok: true,
          status: 200,
          get body() {
            return streamOf(
              "<ListBucketResult><Name>internal-bucket</Name></ListBucketResult>",
            );
          },
        };
      },
    );

    const findings = await checkBucketListing("https://example.com");
    expect(findings).toEqual([]);
    // Only the page itself was fetched — validateScanTarget rejected the
    // private-IP-resolving bucket hostname before any request reached it.
    expect(fetchedUrls).toEqual(["https://example.com/"]);
  });

  it("caps active probes to the first MAX_BUCKET_LISTING_PROBES distinct buckets", async () => {
    const bucketRefs = Array.from(
      { length: 8 },
      (_, i) => `<a href="https://bucket-${i}.s3.amazonaws.com/f">f</a>`,
    ).join("");

    const probedHosts: string[] = [];
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (input: unknown) => {
        const url =
          typeof input === "string" ? input : (input as URL).toString();
        if (url === "https://example.com/") {
          return {
            ok: true,
            status: 200,
            get body() {
              return streamOf(`<html><body>${bucketRefs}</body></html>`);
            },
          };
        }
        probedHosts.push(new URL(url).hostname);
        return {
          ok: false,
          status: 403,
          get body() {
            return streamOf("");
          },
        };
      },
    );

    await checkBucketListing("https://example.com");
    // 8 distinct bucket hostnames were referenced; only the first 5 (the
    // documented cap) should have received an active probe.
    expect(probedHosts.length).toBe(5);
  });
});

// ── runAsyncChecks orchestrator ─────────────────────────────────────

describe("runAsyncChecks", () => {
  it("returns empty array for invalid URL", async () => {
    const findings = await runAsyncChecks("not a url");
    expect(findings).toEqual([]);
  });

  it("returns empty array for http URL with no TLS or live-fetch enabled", async () => {
    const findings = await runAsyncChecks("http://example.com", []);
    // 'configuration' and 'information-disclosure' still trigger checkLiveFetch.
    // DNS triggers too. We only verify the dispatcher returns an array.
    expect(Array.isArray(findings)).toBe(true);
  });

  it("respects the categories filter (empty filter still runs DNS+live-fetch)", async () => {
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf2.0"]]);
    dnsMock.resolveTxt.mockResolvedValueOnce([["v=spf1 -all"]]);
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND"));
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });
    const findings = await runAsyncChecks("https://example.com", ["dns"]);
    expect(findings.length).toBeGreaterThan(0);
  });

  it("skips dns sub-checks when 'dns' is not in the categories filter", async () => {
    dnsMock.resolveTxt.mockClear();
    const findings = await runAsyncChecks("https://example.com", [
      "configuration",
    ]);
    // No DNS sub-checks should have been invoked.
    expect(dnsMock.resolveTxt).not.toHaveBeenCalled();
    expect(Array.isArray(findings)).toBe(true);
  });
});

// ── getPlannedAsyncBranches ──────────────────────────────────────────

describe("getPlannedAsyncBranches", () => {
  it("plans dns + live-fetch + reputation + osv-libraries for a plain http URL (no tls branch)", () => {
    // reputation is always planned now (multi-source threat intel runs with no
    // API key), regardless of whether WEB_RISK_API_KEY is set.
    expect(getPlannedAsyncBranches("http://example.com")).toEqual([
      "dns",
      "live-fetch",
      "reputation",
      "osv-libraries",
    ]);
  });

  it("plans dns + tls + live-fetch + reputation + osv-libraries for an https URL", () => {
    expect(getPlannedAsyncBranches("https://example.com")).toEqual([
      "dns",
      "tls",
      "live-fetch",
      "reputation",
      "osv-libraries",
    ]);
  });

  it("only plans branches matching the categories filter", () => {
    expect(getPlannedAsyncBranches("https://example.com", ["dns"])).toEqual([
      "dns",
    ]);
  });

  it("returns nothing for an unparseable URL", () => {
    expect(getPlannedAsyncBranches("not a url")).toEqual([]);
  });

  /**
   * Regression: the branch list used to hold already-started promises, so
   * merely COUNTING the branches ran every one of them -- a full second set
   * of DNS lookups, a TLS handshake, the robots/security.txt/exposed-file
   * fetches, the reputation sources and the OSV query, all discarded. The
   * scan route, the scheduled worker and the crawl (once per page) all call
   * this purely to size a progress denominator. ref: AUDIT-011#drift-06
   */
  it("starts no network work at all: it plans, it does not run", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    dnsMock.resolveTxt.mockClear();
    dnsMock.resolveNs.mockClear();
    tlsMock.connect.mockClear();

    const planned = getPlannedAsyncBranches("https://example.com", [
      "dns",
      "ssl",
      "configuration",
      "reputation",
      "supply-chain",
      "active-probes",
    ]);

    expect(planned.length).toBeGreaterThan(0);
    expect(dnsMock.resolveTxt).not.toHaveBeenCalled();
    expect(dnsMock.resolveNs).not.toHaveBeenCalled();
    expect(tlsMock.connect).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  // AUDIT-012#perf-03: a crawl splits the branch set so the host-level work
  // (DNS, the TLS handshake, reputation, robots/security.txt, the 23
  // exposed-file probes) runs once for the whole crawl instead of once per
  // page. "all" -- what every single-URL scan uses -- must stay the union.
  describe("branch scope (crawl host/page split)", () => {
    it("puts the host-level branches in the host scope", () => {
      expect(
        getPlannedAsyncBranches("https://example.com", null, "host"),
      ).toEqual(["dns", "tls", "live-fetch", "reputation"]);
    });

    it("puts the per-page branches in the page scope", () => {
      expect(
        getPlannedAsyncBranches("https://example.com", null, "page"),
      ).toEqual(["live-fetch", "osv-libraries"]);
    });

    it("plans active probes only in the page scope, never the host one", () => {
      const selectors = ["active-probes:xss"];
      expect(
        getPlannedAsyncBranches("https://example.com", selectors, "page"),
      ).toContain("active-probes");
      expect(
        getPlannedAsyncBranches("https://example.com", selectors, "host"),
      ).not.toContain("active-probes");
    });

    it("plans no active-probes branch when only the API quality probes are named", () => {
      expect(
        getPlannedAsyncBranches(
          "https://example.com",
          ["active-probes:api-methods", "active-probes:graphql-depth"],
          "page",
        ),
      ).not.toContain("active-probes");
    });

    it("keeps the default scope identical to the union of the two halves", () => {
      const all = getPlannedAsyncBranches("https://example.com");
      const split = new Set([
        ...getPlannedAsyncBranches("https://example.com", null, "host"),
        ...getPlannedAsyncBranches("https://example.com", null, "page"),
      ]);
      expect(new Set(all)).toEqual(split);
    });
  });

  describe("reputation branch (multi-source; runs with no API key)", () => {
    const originalKey = process.env.WEB_RISK_API_KEY;

    afterEach(() => {
      if (originalKey === undefined) delete process.env.WEB_RISK_API_KEY;
      else process.env.WEB_RISK_API_KEY = originalKey;
    });

    it("is planned even when WEB_RISK_API_KEY is unset (the keyless sources still run)", () => {
      delete process.env.WEB_RISK_API_KEY;
      expect(getPlannedAsyncBranches("https://example.com")).toContain(
        "reputation",
      );
    });

    it("is planned when WEB_RISK_API_KEY is set and no category filter is given", () => {
      process.env.WEB_RISK_API_KEY = "test-key";
      expect(getPlannedAsyncBranches("https://example.com")).toContain(
        "reputation",
      );
    });

    it("is not planned when the category filter excludes it", () => {
      delete process.env.WEB_RISK_API_KEY;
      expect(
        getPlannedAsyncBranches("https://example.com", ["dns"]),
      ).not.toContain("reputation");
    });

    it("is planned when the category filter explicitly includes it, with no key", () => {
      delete process.env.WEB_RISK_API_KEY;
      expect(
        getPlannedAsyncBranches("https://example.com", ["reputation"]),
      ).toEqual(["reputation"]);
    });
  });

  describe("active-probes branch (opt-in only, never via runAll)", () => {
    it("is never planned with no category filter, unlike every other branch", () => {
      expect(getPlannedAsyncBranches("https://example.com")).not.toContain(
        "active-probes",
      );
    });

    it("is never planned even when every other category is explicitly listed", () => {
      expect(
        getPlannedAsyncBranches("https://example.com", [
          "headers",
          "ssl",
          "tls",
          "content",
          "cookies",
          "configuration",
          "information-disclosure",
          "dns",
          "email",
          "api",
          "code",
          "secrets-extended",
          "vibe-code",
          "client-side",
          "supply-chain",
          "host-validation",
          "reputation",
        ]),
      ).not.toContain("active-probes");
    });

    it("is planned only when explicitly named in the category filter", () => {
      expect(
        getPlannedAsyncBranches("https://example.com", ["active-probes"]),
      ).toEqual(["active-probes"]);
    });

    it("is planned when a single per-probe selector is named", () => {
      expect(
        getPlannedAsyncBranches("https://example.com", ["active-probes:xss"]),
      ).toEqual(["active-probes"]);
    });

    it("is planned once alongside ordinary categories that also run", () => {
      const branches = getPlannedAsyncBranches("https://example.com", [
        "dns",
        "active-probes:cors",
      ]);
      expect(branches).toContain("active-probes");
      expect(branches.filter((b) => b === "active-probes")).toHaveLength(1);
    });
  });
});

// ── runAsyncChecksDetailed progress hook ─────────────────────────────

describe("runAsyncChecksDetailed progress hook", () => {
  beforeEach(() => {
    dnsMock.resolveTxt.mockRejectedValue(dnsError("ENOTFOUND"));
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      json: () => Promise.resolve({ AD: false }),
    });
  });

  it("reports start then done for exactly the planned branch", async () => {
    const events: Array<{ label: string; phase: string }> = [];
    await runAsyncChecksDetailed(
      "https://example.com",
      ["dns"],
      (label, phase) => events.push({ label, phase }),
    );
    expect(events).toEqual([
      { label: "dns", phase: "start" },
      { label: "dns", phase: "done" },
    ]);
  });

  it("matches exactly what getPlannedAsyncBranches predicted, in order", async () => {
    const seen: string[] = [];
    await runAsyncChecksDetailed(
      "https://example.com",
      null,
      (label, phase) => {
        if (phase === "start") seen.push(label);
      },
    );
    expect(seen).toEqual(getPlannedAsyncBranches("https://example.com", null));
  });

  it("propagates a throwing hook instead of swallowing it (cancellation contract)", async () => {
    class Stop extends Error {}
    await expect(
      runAsyncChecksDetailed("https://example.com", ["dns"], () => {
        throw new Stop();
      }),
    ).rejects.toThrow(Stop);
  });
});

// ── checkTLSARecord ──────────────────────────────────────────────────
//
// DANE is checked where it is actually enforced: _25._tcp under the MX
// hosts. The check used to query _443._tcp.<domain> and fire on every web
// host, which no browser has ever been able to act on.

/**
 * Routes the two DoH calls dohHasAnswer makes (Google and Cloudflare) by the
 * record type in the query string. `true` answers with a record, `false`
 * answers with an empty Answer section, and "fail" rejects both, which is how
 * dohHasAnswer reports "could not tell".
 */
function stubDohByType(byType: Record<string, boolean | "fail" | "no-status">) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const href = String(input);
      const type = /[?&]type=([A-Z0-9]+)/i.exec(href)?.[1] ?? "";
      const entry = byType[type];
      if (entry === undefined || entry === "fail") throw new Error("network");
      // Real DoH JSON always carries Status (0 NOERROR). "no-status" is a
      // proxy or captive portal answering {} as JSON.
      if (entry === "no-status") {
        return { json: async () => ({}) } as unknown as Response;
      }
      return {
        json: async () => ({ Status: 0, Answer: entry ? [{ data: "x" }] : [] }),
      } as unknown as Response;
    }),
  );
}

describe("checkTLSARecord", () => {
  it("reports missing DANE on a signed domain whose MX hosts publish no TLSA", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mx1.dane-none.test", priority: 10 },
      { exchange: "mx2.dane-none.test", priority: 20 },
    ]);
    stubDohByType({ DNSKEY: true, TLSA: false });

    const findings = await checkTLSARecord(
      "dane-none.test",
      "https://dane-none.test",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("info");
    // The finding has to name the SMTP ports it actually probed, not 443.
    expect(findings[0].evidence).toContain("_25._tcp.mx1.dane-none.test");
    expect(findings[0].evidence).toContain("_25._tcp.mx2.dane-none.test");
    expect(findings[0].evidence).not.toContain("_443._tcp");
  });

  it("does not read a JSON body with no DNS status as the record being absent", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mx1.dane-proxy.test", priority: 10 },
    ]);
    stubDohByType({ DNSKEY: true, TLSA: "no-status" });
    expect(
      await checkTLSARecord("dane-proxy.test", "https://dane-proxy.test"),
    ).toEqual([]);
  });

  // circlebot.xyz: mail hosted by Google. The TLSA record would live in
  // google.com's zone, which the domain's owner cannot publish into.
  it("reports nothing when every mail exchanger is someone else's", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "aspmx.l.google.com", priority: 1 },
      { exchange: "alt1.aspmx.l.google.com", priority: 5 },
    ]);
    stubDohByType({ DNSKEY: true, TLSA: false });
    expect(
      await checkTLSARecord("hosted-mail.test", "https://hosted-mail.test"),
    ).toEqual([]);
  });

  it("judges only the mail exchangers inside the domain's own zone", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "aspmx.l.google.com", priority: 1 },
      { exchange: "mx.split-mail.test", priority: 10 },
    ]);
    stubDohByType({ DNSKEY: true, TLSA: false });

    const findings = await checkTLSARecord(
      "split-mail.test",
      "https://split-mail.test",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0].evidence).toContain("_25._tcp.mx.split-mail.test");
    expect(findings[0].evidence).not.toContain("google.com");
  });

  it("reports nothing when the domain accepts no mail", async () => {
    dnsMock.resolveMx.mockResolvedValue([]);
    stubDohByType({ DNSKEY: true, TLSA: false });
    expect(await checkTLSARecord("no-mx.test", "https://no-mx.test")).toEqual(
      [],
    );
  });

  it("reports nothing for an RFC 7505 null MX", async () => {
    dnsMock.resolveMx.mockResolvedValue([{ exchange: ".", priority: 0 }]);
    stubDohByType({ DNSKEY: true, TLSA: false });
    expect(
      await checkTLSARecord("null-mx.test", "https://null-mx.test"),
    ).toEqual([]);
  });

  // Publishing a TLSA record in an unsigned zone buys nothing, since the
  // record can be stripped or forged in transit. checkDNSSEC already reports
  // the missing prerequisite; this check must not stack a second finding on
  // top telling the operator to do the dependent step first.
  it("reports nothing when the zone is not DNSSEC-signed", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mx.unsigned.test", priority: 10 },
    ]);
    stubDohByType({ DNSKEY: false, TLSA: false });
    expect(
      await checkTLSARecord("unsigned.test", "https://unsigned.test"),
    ).toEqual([]);
  });

  it("reports nothing when an MX host does publish TLSA", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mx.dane-ok.test", priority: 10 },
    ]);
    stubDohByType({ DNSKEY: true, TLSA: true });
    expect(
      await checkTLSARecord("dane-ok.test", "https://dane-ok.test"),
    ).toEqual([]);
  });

  it("reports nothing when the TLSA lookup could not be completed", async () => {
    dnsMock.resolveMx.mockResolvedValue([
      { exchange: "mx.unknown.test", priority: 10 },
    ]);
    stubDohByType({ DNSKEY: true, TLSA: "fail" });
    expect(
      await checkTLSARecord("unknown.test", "https://unknown.test"),
    ).toEqual([]);
  });

  it("reports nothing when the MX lookup itself fails", async () => {
    dnsMock.resolveMx.mockRejectedValue(new Error("ENOTFOUND"));
    stubDohByType({ DNSKEY: true, TLSA: false });
    expect(await checkTLSARecord("broken.test", "https://broken.test")).toEqual(
      [],
    );
  });
});
