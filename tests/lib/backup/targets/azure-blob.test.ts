import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockLookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: mockLookup }));

const { azureStringToSign, createAzureBlobClient, azureBlobProvider } =
  await import("@/lib/backup/targets/azure-blob");
const { probeTarget, uploadBodyFromBuffer } =
  await import("@/lib/backup/targets");

const ACCOUNT_KEY = Buffer.from("not-a-real-account-key-for-tests").toString(
  "base64",
);

describe("SharedKey string to sign", () => {
  it("follows Microsoft's layout: twelve standard headers, x-ms- headers, then the resource", () => {
    expect(
      azureStringToSign({
        method: "PUT",
        account: "myaccount",
        path: "/backups/folder/a%20file.enc",
        query: [],
        headers: {
          "content-length": "11",
          "content-md5": "XrY7u+Ae7tCTyyK7j1rNww==",
          "content-type": "application/octet-stream",
          "x-ms-version": "2021-08-06",
          "x-ms-date": "Wed, 09 Dec 2026 12:00:00 GMT",
          "x-ms-blob-type": "BlockBlob",
        },
      }),
    ).toBe(
      [
        "PUT",
        "",
        "",
        "11",
        "XrY7u+Ae7tCTyyK7j1rNww==",
        "application/octet-stream",
        "",
        "",
        "",
        "",
        "",
        "",
        "x-ms-blob-type:BlockBlob\n" +
          "x-ms-date:Wed, 09 Dec 2026 12:00:00 GMT\n" +
          "x-ms-version:2021-08-06\n" +
          "/myaccount/backups/folder/a%20file.enc",
      ].join("\n"),
    );
  });

  it("puts a zero length as empty and the query sorted by name in the resource", () => {
    const s = azureStringToSign({
      method: "GET",
      account: "acct",
      path: "/c",
      query: [
        ["restype", "container"],
        ["prefix", "backups/"],
        ["comp", "list"],
      ],
      headers: { "content-length": "0", "x-ms-version": "2021-08-06" },
    });
    expect(s.split("\n")[3]).toBe("");
    expect(
      s.endsWith("/acct/c\ncomp:list\nprefix:backups/\nrestype:container"),
    ).toBe(true);
  });
});

function fakeAzure(mode: "key" | "sas") {
  const blobs = new Map<string, Buffer>();
  const calls: { method: string; url: URL; headers: Record<string, string> }[] =
    [];
  const handler = async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const headers = init.headers as Record<string, string>;
    calls.push({ method, url, headers });
    expect(url.host).toBe("acct.blob.core.windows.net");
    if (mode === "key") {
      const query = [...url.searchParams.entries()];
      const expected = createHmac("sha256", Buffer.from(ACCOUNT_KEY, "base64"))
        .update(
          azureStringToSign({
            method,
            account: "acct",
            path: url.pathname,
            query,
            headers,
          }),
        )
        .digest("base64");
      if (headers.authorization !== `SharedKey acct:${expected}`) {
        return new Response(
          "<Error><Code>AuthenticationFailed</Code></Error>",
          { status: 403 },
        );
      }
    } else {
      expect(url.searchParams.get("sig")).toBe("abc");
      expect(headers.authorization).toBeUndefined();
    }
    const name = decodeURIComponent(url.pathname.replace(/^\/c\/?/, ""));
    if (method === "PUT") {
      const body = Buffer.from(await new Response(init.body).arrayBuffer());
      if (
        createHash("md5").update(body).digest("base64") !==
        headers["content-md5"]
      ) {
        return new Response("<Error><Code>Md5Mismatch</Code></Error>", {
          status: 400,
        });
      }
      expect(headers["x-ms-blob-type"]).toBe("BlockBlob");
      blobs.set(name, body);
      return new Response(null, { status: 201 });
    }
    if (method === "DELETE") {
      blobs.delete(name);
      return new Response(null, { status: 202 });
    }
    if (url.searchParams.get("comp") === "list") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const marker = url.searchParams.get("marker");
      const all = [...blobs.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = marker ? Number(marker) : 0;
      const next = start + 1 < all.length ? String(start + 1) : "";
      return new Response(
        `<EnumerationResults><Blobs>` +
          all
            .slice(start, start + 1)
            .map(
              (k) =>
                `<Blob><Name>${k}</Name><Properties><Last-Modified>Tue, 01 Dec 2026 00:00:00 GMT</Last-Modified><Content-Length>${blobs.get(k)!.length}</Content-Length></Properties></Blob>`,
            )
            .join("") +
          `</Blobs><NextMarker>${next}</NextMarker></EnumerationResults>`,
        { status: 200 },
      );
    }
    const b = blobs.get(name);
    return b
      ? new Response(new Uint8Array(b), {
          status: 200,
          headers: { "content-length": String(b.length) },
        })
      : new Response(null, { status: 404 });
  };
  return { blobs, calls, handler };
}

const config = { account: "acct", container: "c", prefix: "backups" };

beforeEach(() => {
  mockLookup.mockResolvedValue([{ address: "20.60.0.1", family: 4 }]);
});
afterEach(() => vi.unstubAllGlobals());

describe("Azure Blob client", () => {
  for (const mode of ["key", "sas"] as const) {
    it(`uploads, lists across pages, downloads and deletes (${mode})`, async () => {
      const fake = fakeAzure(mode);
      vi.stubGlobal("fetch", vi.fn(fake.handler));
      const client = createAzureBlobClient({
        config,
        secrets:
          mode === "key"
            ? { accountKey: ACCOUNT_KEY }
            : { sasToken: "?sv=2021&sig=abc" },
        allowPrivateNetwork: false,
      });
      const bytes = Buffer.from("encrypted");
      await client.upload(uploadBodyFromBuffer(bytes), "backups/one.enc");
      await client.upload(
        uploadBodyFromBuffer(Buffer.from("2")),
        "backups/two.enc",
      );
      expect(await client.list("backups")).toEqual([
        {
          key: "backups/one.enc",
          name: "one.enc",
          size: bytes.length,
          modifiedAt: "2026-12-01T00:00:00.000Z",
        },
        {
          key: "backups/two.enc",
          name: "two.enc",
          size: 1,
          modifiedAt: "2026-12-01T00:00:00.000Z",
        },
      ]);
      const { body } = await client.download("backups/one.enc");
      expect(Buffer.from(await new Response(body).arrayBuffer())).toEqual(
        bytes,
      );
      await client.remove("backups/one.enc");
      expect([...fake.blobs.keys()]).toEqual(["backups/two.enc"]);
      await probeTarget(client, "backups");
      expect([...fake.blobs.keys()]).toEqual(["backups/two.enc"]);
    });
  }

  it("needs an account key or a SAS token", () => {
    expect(azureBlobProvider.secretsComplete!({})).toBe(false);
    expect(azureBlobProvider.secretsComplete!({ sasToken: "sig=1" })).toBe(
      true,
    );
  });

  it("refuses account and container names Azure would not accept", () => {
    expect(
      azureBlobProvider.validate!({ account: "Bad_Name", container: "c1x" }),
    ).toMatch(/account/);
    expect(
      azureBlobProvider.validate!({ account: "acct", container: "a--b" }),
    ).toMatch(/container/);
    expect(
      azureBlobProvider.validate!({ account: "acct", container: "backups" }),
    ).toBeNull();
  });
});
