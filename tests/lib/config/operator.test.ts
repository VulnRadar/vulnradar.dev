import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A made-up company with every operator setting filled in. */
const EXAMPLE = {
  OPERATOR_NAME: "Example Scanning LLC",
  OPERATOR_TRADE_NAME: "ExampleScan",
  OPERATOR_DESCRIPTION: "an Ohio limited liability company",
  OPERATOR_ADDRESS: "1 Example Street | Springfield, OH 00000 | United States",
  OPERATOR_GOVERNING_STATE: "Ohio",
  DMCA_AGENT_NAME: "Ada Example",
  DMCA_AGENT_ADDRESS: "2 Example Street | Springfield, OH 00000",
  DMCA_AGENT_PHONE: "212-555-0100",
  DMCA_AGENT_EMAIL: "dmca@example.com",
  DMCA_DIRECTORY_NAMES: "ExampleScan and scan.example",
  HOSTING_PROVIDER_NAME: "Example Host",
  HOSTING_PROVIDER_URL: "https://host.example",
};

function setAll(values: Record<string, string | undefined>) {
  for (const name of Object.keys(EXAMPLE)) vi.stubEnv(name, values[name]);
}

/** The modules as a server started with the stubbed environment has them. */
async function start() {
  vi.resetModules();
  const [client, server] = await Promise.all([
    import("@/lib/config/client-constants"),
    import("@/lib/config/operator"),
  ]);
  return { ...client, ...server };
}

beforeEach(() => setAll({}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("with every operator setting set", () => {
  beforeEach(() => setAll(EXAMPLE));

  it("words the operator exactly as the legal pages need it", async () => {
    const o = await start();
    expect(o.LEGAL_OPERATOR_SENTENCE).toBe(
      'VulnRadar is operated by Example Scanning LLC, an Ohio limited liability company ("VulnRadar", "we", "us"), 1 Example Street, Springfield, OH 00000, United States.',
    );
    expect(o.OPERATOR.legalParty).toBe(
      "Example Scanning LLC, doing business as ExampleScan",
    );
    expect(o.LEGAL_ENTITY.billedBy).toBe(
      "Billed by Example Scanning LLC (ExampleScan)",
    );
    expect(o.TERMS_GOVERNING_LAW).toContain(
      "laws of the State of Ohio, United States",
    );
    expect(o.DISCLAIMER_GOVERNING_LAW).toContain("courts located in Ohio.");
    expect(o.DMCA_AGENT).toEqual({
      name: "Ada Example",
      addressLines: ["2 Example Street", "Springfield, OH 00000"],
      phone: "212-555-0100",
      email: "dmca@example.com",
      directoryNames: "ExampleScan and scan.example",
    });
  });

  it("sends the browser the names and none of the private details", async () => {
    const { OPERATOR_PAGE_DATA } = await start();
    expect(JSON.parse(OPERATOR_PAGE_DATA)).toEqual({
      OPERATOR_NAME: "Example Scanning LLC",
      OPERATOR_TRADE_NAME: "ExampleScan",
      OPERATOR_GOVERNING_STATE: "Ohio",
      HOSTING_PROVIDER_NAME: "Example Host",
      HOSTING_PROVIDER_URL: "https://host.example",
    });
  });

  it("gives the browser the server's values and never its own environment", async () => {
    const { OPERATOR_PAGE_DATA } = await start();
    setAll({ OPERATOR_NAME: "Somebody Else", OPERATOR_ADDRESS: "elsewhere" });
    vi.stubGlobal("document", {
      documentElement: {
        getAttribute: (name: string) =>
          name === "data-operator" ? OPERATOR_PAGE_DATA : null,
      },
    });
    const o = await start();
    expect(o.LEGAL_ENTITY.name).toBe("Example Scanning LLC");
    expect(o.HOSTING_PROVIDER?.name).toBe("Example Host");
    expect(o.OPERATOR.addressLine).toBe("");
    expect(o.DMCA_AGENT).toBeNull();
  });
});

describe("with nothing set", () => {
  it("names nobody and leaves no dangling words", async () => {
    const o = await start();
    expect(o.LEGAL_OPERATOR_SENTENCE).toBe(
      'This instance of VulnRadar is run by its own operator ("VulnRadar", "we", "us").',
    );
    expect(o.OPERATOR.legalParty).toBe("the operator of this instance");
    expect(o.OPERATOR.sentence).toBe(
      "This instance of VulnRadar is run by its own operator.",
    );
    expect(o.LEGAL_ENTITY.billedBy).toBe("");
    expect(o.HOSTING_PROVIDER).toBeNull();
    expect(o.DMCA_AGENT).toBeNull();
    expect(o.TERMS_GOVERNING_LAW).toBe(
      "The operator of this instance has not named a governing law for these Terms.",
    );
    expect(o.OPERATOR_MESSAGE_VALUES).toEqual({
      operator: "none",
      tradeName: "none",
      state: "none",
    });
  });

  it.each([null, "", "not json", "null", '"text"'])(
    "survives a browser whose <html> carries %j",
    async (attribute) => {
      vi.stubGlobal("document", {
        documentElement: { getAttribute: () => attribute },
      });
      expect((await start()).LEGAL_ENTITY.name).toBe("");
    },
  );
});

describe("a setting on its own", () => {
  it("reads as a sentence with only the name", async () => {
    setAll({ OPERATOR_NAME: "Example Scanning LLC" });
    const o = await start();
    expect(o.LEGAL_OPERATOR_SENTENCE).toBe(
      'VulnRadar is operated by Example Scanning LLC ("VulnRadar", "we", "us").',
    );
    expect(o.OPERATOR.legalParty).toBe("Example Scanning LLC");
    expect(o.OPERATOR.sentence).toBe(
      "VulnRadar is operated by Example Scanning LLC.",
    );
    expect(o.LEGAL_ENTITY.billedBy).toBe("Billed by Example Scanning LLC");
  });

  it("does not make an agent of a name with no email", async () => {
    setAll({ DMCA_AGENT_NAME: "Ada Example" });
    expect((await start()).DMCA_AGENT).toBeNull();
  });

  it("claims no directory listing without a name to list it under", async () => {
    setAll({ ...EXAMPLE, OPERATOR_NAME: undefined });
    expect((await start()).DMCA_AGENT?.directoryNames).toBe("");
  });

  it("keeps control characters and line breaks out", async () => {
    setAll({ OPERATOR_NAME: " Example\r\nContact: x\u0007\u2028Ltd\t" });
    expect((await start()).LEGAL_ENTITY.name).toBe("Example Contact: x Ltd");
  });
});
