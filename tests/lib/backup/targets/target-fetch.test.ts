import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockLookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: mockLookup }));

const {
  isAlwaysRefusedAddress,
  isoTime,
  resolveTargetAddress,
  targetFetch,
  xmlElements,
  xmlText,
} = await import("@/lib/backup/targets/target-fetch");
const { PinnedDispatcher } = await import("@/lib/scanner/safe-fetch");

const fetchMock = vi.fn();

function resolvesTo(...addresses: string[]) {
  mockLookup.mockResolvedValue(
    addresses.map((address) => ({
      address,
      family: address.includes(":") ? 6 : 4,
    })),
  );
}

beforeEach(() => {
  mockLookup.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("the private-network rule", () => {
  it("allows a public address", async () => {
    resolvesTo("93.184.216.34");
    await expect(
      resolveTargetAddress("https://s3.example.com/x", false),
    ).resolves.toBe("93.184.216.34");
  });

  it("refuses a private, loopback or unique-local address without the allowance", async () => {
    for (const ip of ["10.0.0.5", "192.168.1.20", "127.0.0.1", "fd12::1"]) {
      resolvesTo(ip);
      await expect(
        resolveTargetAddress("https://nas.example.com/", false),
      ).rejects.toThrow(/private network/);
    }
    resolvesTo("10.0.0.5");
    await expect(
      resolveTargetAddress("https://minio.lan/", false),
    ).rejects.toThrow(/private network/);
  });

  it("refuses when any answer is private, not only the first", async () => {
    resolvesTo("93.184.216.34", "10.0.0.5");
    await expect(
      resolveTargetAddress("https://mixed.example.com/", false),
    ).rejects.toThrow(/private network/);
  });

  it("allows a private address when the target carries the allowance", async () => {
    resolvesTo("192.168.1.20");
    await expect(
      resolveTargetAddress("https://nas.example.com/", true),
    ).resolves.toBe("192.168.1.20");
    await expect(
      resolveTargetAddress("http://10.0.0.5:9000/", true),
    ).resolves.toBe("10.0.0.5");
  });

  it("refuses link-local and metadata addresses with the allowance or without", async () => {
    for (const ip of [
      "169.254.169.254",
      "169.254.1.1",
      "100.100.100.200",
      "fe80::1",
      "fd00:ec2::254",
    ]) {
      for (const allow of [false, true]) {
        resolvesTo(ip);
        await expect(
          resolveTargetAddress("https://meta.example.com/", allow),
        ).rejects.toThrow(/link-local or cloud metadata/);
      }
    }
    await expect(
      resolveTargetAddress("http://169.254.169.254/latest/", true),
    ).rejects.toThrow(/link-local or cloud metadata/);
  });

  it("sees a metadata address through every IPv6 spelling that reaches it", () => {
    for (const ip of [
      "::ffff:169.254.169.254",
      "::ffff:a9fe:a9fe",
      "::ffff:0:a9fe:a9fe",
      "64:ff9b::a9fe:a9fe",
      "2002:a9fe:a9fe::1",
      "::ffff:100.100.100.200",
      "febf::1",
    ]) {
      expect(isAlwaysRefusedAddress(ip), ip).toBe(true);
    }
    for (const ip of ["10.0.0.1", "::1", "fd12::1", "2606:4700::1111"]) {
      expect(isAlwaysRefusedAddress(ip), ip).toBe(false);
    }
  });

  it("refuses plain http to a public host, where a password would travel in the clear", async () => {
    resolvesTo("93.184.216.34");
    await expect(
      resolveTargetAddress("http://dav.example.com/", true),
    ).rejects.toThrow(/Plain http/);
  });

  it("refuses credentials in the address and other schemes", async () => {
    await expect(
      resolveTargetAddress("https://user:pw@dav.example.com/", false),
    ).rejects.toThrow(/own fields/);
    await expect(
      resolveTargetAddress("ftp://x.example.com/", false),
    ).rejects.toThrow(/https/);
  });
});

describe("targetFetch", () => {
  it("pins the connection to the address it checked and never follows a redirect", async () => {
    resolvesTo("93.184.216.34");
    fetchMock.mockResolvedValue(new Response("ok", { status: 200 }));
    await targetFetch("https://s3.example.com/bucket/key", {
      method: "GET",
      allowPrivateNetwork: false,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://s3.example.com/bucket/key");
    expect(init.redirect).toBe("manual");
    expect(init.dispatcher).toBeInstanceOf(PinnedDispatcher);
    expect(init.dispatcher.address).toBe("93.184.216.34");
    expect(init.dispatcher.hostname).toBe("s3.example.com");
  });

  it("turns a redirect into an error instead of following it", async () => {
    resolvesTo("93.184.216.34");
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 307,
        headers: { location: "http://169.254.169.254/" },
      }),
    );
    await expect(
      targetFetch("https://s3.example.com/x", { allowPrivateNetwork: false }),
    ).rejects.toThrow(/redirect/);
  });

  it("sends nothing when the address is refused", async () => {
    resolvesTo("10.0.0.5");
    await expect(
      targetFetch("https://s3.example.com/x", { allowPrivateNetwork: false }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("xmlElements", () => {
  it("reads each element under any namespace prefix, and stops at one never closed", () => {
    const xml =
      "<r><Contents><Key>a&amp;b</Key></Contents>" +
      '<d:Contents x="1"><Key>c</Key></d:Contents><Contents><Key>d</Key></r>';
    const found = xmlElements(xml, "Contents");
    expect(found.map((inner) => xmlText(inner, "Key"))).toEqual(["a&b", "c"]);
  });

  it("reads a self-closing element as empty instead of running on to the next one", () => {
    const xml = "<r><NextMarker /><x><NextMarker>m2</NextMarker></x></r>";
    expect(xmlElements(xml, "NextMarker")).toEqual(["", "m2"]);
    expect(xmlText(xml, "NextMarker")).toBe("");
  });

  it("keeps an entity past U+10FFFF as written rather than failing the listing", () => {
    expect(xmlText("<Key>a&#x110000;b</Key>", "Key")).toBe("a&#x110000;b");
  });
});

describe("isoTime", () => {
  it("turns a remote date into ISO and something unreadable into null", () => {
    expect(isoTime("Wed, 09 Dec 2026 10:00:00 GMT")).toBe(
      "2026-12-09T10:00:00.000Z",
    );
    expect(isoTime("not a date")).toBeNull();
    expect(isoTime(null)).toBeNull();
  });
});
