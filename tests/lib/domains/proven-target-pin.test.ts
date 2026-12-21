/**
 * Active probes connect to the server that proved itself, at the address it
 * proved from, and nowhere else (lib/domains/target-proof.ts onProvenTarget,
 * lib/scanner/safe-fetch.ts runPinnedToAddress).
 *
 * Verifying a zone proves control of its DNS, and a zone owner can repoint a
 * name at any time. A proof taken at one address and probes sent after a fresh
 * lookup would let the name move between the two, so the probes never look
 * the name up again.
 *
 * Everything from the proof to the request is real: the verified-domain
 * lookup, the proof fetch, the active-probes branch and the SSRF guard. Only
 * the edges are faked: DNS, the database and the global fetch, which records
 * the address each request's dispatcher would dial.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const TOKEN = "c".repeat(64);
const OWNER_IP = "93.184.216.34";
// Routable on purpose: a TEST-NET address would be refused by the SSRF guard
// for an unrelated reason.
const OTHER_IP = "151.101.65.10";
const HOST = "app.owner.example";
const URL_ = `https://${HOST}/`;

const h = vi.hoisted(() => ({
  aRecords: new Map<string, string[]>(),
  cnames: new Map<string, string>(),
  lookups: [] as string[],
}));

async function lookup(host: string) {
  h.lookups.push(host);
  const addrs = h.aRecords.get(host);
  if (!addrs) {
    throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), {
      code: "ENOTFOUND",
    });
  }
  return addrs.map((address) => ({ address, family: 4 }));
}
async function resolveCname(host: string) {
  const target = h.cnames.get(host);
  if (!target) {
    throw Object.assign(new Error(`queryCname ENODATA ${host}`), {
      code: "ENODATA",
    });
  }
  return [target];
}
vi.mock("node:dns/promises", () => ({ lookup, resolveCname }));
vi.mock("dns/promises", () => ({ lookup, resolveCname }));

/** The database as user 1 sees it: owner.example, verified, theirs. */
const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (sql.includes("verification_token")) {
    return { rows: params[0] === 5 ? [{ verification_token: TOKEN }] : [] };
  }
  if (sql.includes("FROM domains")) {
    const candidates = params[0] as string[];
    return params[1] === 1 && candidates.includes("owner.example")
      ? {
          rows: [{ id: 5, domain: "owner.example", user_id: 1, team_id: null }],
        }
      : { rows: [] };
  }
  return { rows: [] };
});
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
  },
}));

vi.mock("@/lib/config/runtime-config", async () => {
  const values =
    (await import("@/lib/config/config-values")) as unknown as Record<
      string,
      unknown
    >;
  return {
    getSetting: async (key: string) => values[`CONFIG_${key}`],
    getSettings: async (keys: readonly string[]) =>
      Object.fromEntries(keys.map((k) => [k, values[`CONFIG_${k}`]])),
  };
});

/** Every request fetch was handed, with the address its dispatcher dials. */
const requests: Array<{ url: string; ip: string | undefined }> = [];
const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  const dispatcher = (init as { dispatcher?: { address?: string } })
    ?.dispatcher;
  requests.push({ url, ip: dispatcher?.address });
  if (url.includes("/.well-known/vulnradar-verify/")) {
    return new Response(`vulnradar-verify=${TOKEN}\n`, { status: 200 });
  }
  return new Response("", { status: 200 });
});
vi.stubGlobal("fetch", fetchMock);

const { proveTargetControl, proveUrlTarget, onProvenTarget } =
  await import("@/lib/domains/target-proof");
const { runAsyncChecksDetailed } = await import("@/lib/scanner/async-checks");
const { safeFetch, validateScanTarget } =
  await import("@/lib/scanner/safe-fetch");

beforeEach(() => {
  h.aRecords.clear();
  h.cnames.clear();
  h.lookups.length = 0;
  requests.length = 0;
  fetchMock.mockClear();
  h.aRecords.set(HOST, [OWNER_IP]);
});

async function prove() {
  const proved = await proveTargetControl(HOST, 1);
  if (!proved.ok) throw new Error(`proof refused: ${proved.reason}`);
  return proved.target;
}

describe("probes after a proof", () => {
  it("stay on the proven address when DNS moves after the proof, and never look the name up again", async () => {
    const proof = await prove();
    expect(proof.ip).toBe(OWNER_IP);

    // The zone owner repoints the name at someone else between the proof and
    // the probes.
    h.aRecords.set(HOST, [OTHER_IP]);
    h.lookups.length = 0;
    requests.length = 0;

    const result = await runAsyncChecksDetailed(
      URL_,
      ["active-probes:cors"],
      undefined,
      undefined,
      "all",
      proof,
    );

    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((r) => r.ip === OWNER_IP)).toBe(true);
    expect(requests.some((r) => r.ip === OTHER_IP)).toBe(false);
    expect(h.lookups).toEqual([]);
    // A normal verified run: the branch ran and reached a conclusion.
    expect(result.incomplete).not.toContain("active-probes");
  });

  it("cannot reach any other host from inside the proof", async () => {
    const proof = await prove();
    h.aRecords.set("other.example", [OTHER_IP]);
    requests.length = 0;

    const outcome = await onProvenTarget(proof, URL_, async () => ({
      check: await validateScanTarget("https://other.example/"),
      fetched: await safeFetch("https://other.example/").then(
        () => "fetched",
        (err: Error) => err.message,
      ),
    }));

    expect(outcome?.check.safe).toBe(false);
    expect(outcome?.fetched).not.toBe("fetched");
    expect(requests).toEqual([]);
  });
});

describe("probes without a proof", () => {
  it("send nothing, and the branch reports as not checked", async () => {
    const result = await runAsyncChecksDetailed(URL_, ["active-probes:cors"]);

    expect(requests).toEqual([]);
    expect(result.incomplete).toContain("active-probes");
  });

  it("do not accept a look-alike object as a proof", async () => {
    const forged = { host: HOST, ip: OTHER_IP, domainId: 5, domain: "x" };

    const result = await runAsyncChecksDetailed(
      URL_,
      ["active-probes:cors"],
      undefined,
      undefined,
      "all",
      forged,
    );

    expect(requests).toEqual([]);
    expect(result.incomplete).toContain("active-probes");
  });

  it("do not accept a proof for a different host", async () => {
    const proof = await prove();
    h.aRecords.set("www.owner.example", [OTHER_IP]);
    requests.length = 0;

    const result = await runAsyncChecksDetailed(
      "https://www.owner.example/",
      ["active-probes:cors"],
      undefined,
      undefined,
      "all",
      proof,
    );

    expect(requests).toEqual([]);
    expect(result.incomplete).toContain("active-probes");
  });
});

describe("proveUrlTarget", () => {
  it("refuses a name in the verified zone that is an alias for a third party, before any request", async () => {
    h.cnames.set("shop.owner.example", "stores.saas-vendor.example.net");
    h.aRecords.set("shop.owner.example", [OTHER_IP]);

    const proved = await proveUrlTarget("https://shop.owner.example/", 1);

    expect(proved.ok).toBe(false);
    if (!proved.ok) {
      expect(proved.code).toBe("DOMAIN_NOT_VERIFIED");
      expect(proved.reason).toContain("stores.saas-vendor.example.net");
    }
    expect(requests).toEqual([]);
  });

  it("refuses a host no verified domain covers without a request", async () => {
    h.aRecords.set("victim.example", [OTHER_IP]);

    const proved = await proveUrlTarget("https://victim.example/", 1);

    expect(proved.ok).toBe(false);
    expect(requests).toEqual([]);
  });

  it("proves a verified zone's own server", async () => {
    const proved = await proveUrlTarget(URL_, 1);

    expect(proved.ok).toBe(true);
    if (proved.ok) expect(proved.target.ip).toBe(OWNER_IP);
  });
});
