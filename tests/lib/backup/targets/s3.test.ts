import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockLookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: mockLookup }));

const { createS3Client, S3_SINGLE_PUT_LIMIT } =
  await import("@/lib/backup/targets/s3");
const { probeTarget, uploadBodyFromBuffer } =
  await import("@/lib/backup/targets");

/**
 * A mocked-fetch S3 that keeps objects in a Map and checks what a real one
 * checks: the signed body hash, Content-MD5 and Content-Length.
 */
function fakeS3() {
  const objects = new Map<string, Buffer>();
  const calls: { method: string; url: URL; headers: Record<string, string> }[] =
    [];
  const handler = async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const headers = init.headers as Record<string, string>;
    calls.push({ method, url, headers });
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\//,
    );
    // Path-style in these tests: /bucket/key
    const key = decodeURIComponent(url.pathname.replace(/^\/bucket\/?/, ""));
    if (method === "PUT") {
      const body = Buffer.from(await new Response(init.body).arrayBuffer());
      if (
        createHash("sha256").update(body).digest("hex") !==
          headers["x-amz-content-sha256"] ||
        createHash("md5").update(body).digest("base64") !==
          headers["content-md5"] ||
        Number(headers["content-length"]) !== body.length
      ) {
        return new Response("<Error><Code>BadDigest</Code></Error>", {
          status: 400,
        });
      }
      objects.set(key, body);
      return new Response(null, { status: 200 });
    }
    if (method === "HEAD") {
      const b = objects.get(key);
      return b
        ? new Response(null, {
            status: 200,
            headers: { "content-length": String(b.length) },
          })
        : new Response(null, { status: 404 });
    }
    if (method === "DELETE") {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    if (url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const token = url.searchParams.get("continuation-token");
      const all = [...objects.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort();
      // One object per page, to exercise continuation.
      const start = token ? Number(token) : 0;
      const page = all.slice(start, start + 1);
      const more = start + 1 < all.length;
      const xml =
        `<ListBucketResult>` +
        page
          .map(
            (k) =>
              `<Contents><Key>${k.replace(/&/g, "&amp;")}</Key><LastModified>2026-12-01T00:00:00.000Z</LastModified><Size>${objects.get(k)!.length}</Size></Contents>`,
          )
          .join("") +
        `<IsTruncated>${more}</IsTruncated>` +
        (more
          ? `<NextContinuationToken>${start + 1}</NextContinuationToken>`
          : "") +
        `</ListBucketResult>`;
      return new Response(xml, { status: 200 });
    }
    const b = objects.get(key);
    return b
      ? new Response(new Uint8Array(b), {
          status: 200,
          headers: { "content-length": String(b.length) },
        })
      : new Response(
          "<Error><Code>NoSuchKey</Code><Message>gone</Message></Error>",
          { status: 404 },
        );
  };
  return { objects, calls, handler };
}

const config = {
  preset: "custom",
  endpoint: "https://s3.example.com",
  region: "eu-central-1",
  bucket: "bucket",
  pathStyle: true,
  accessKeyId: "AKIAEXAMPLE",
};
const secrets = { secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };

let fake: ReturnType<typeof fakeS3>;
beforeEach(() => {
  mockLookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  fake = fakeS3();
  vi.stubGlobal("fetch", vi.fn(fake.handler));
});
afterEach(() => vi.unstubAllGlobals());

describe("S3 client", () => {
  it("uploads, lists across pages, downloads and deletes", async () => {
    const client = createS3Client({
      config,
      secrets,
      allowPrivateNetwork: false,
    });
    const bytes = Buffer.from("encrypted backup bytes");
    await client.upload(uploadBodyFromBuffer(bytes), "backups/a & b.enc");
    await client.upload(
      uploadBodyFromBuffer(Buffer.from("x")),
      "backups/c.enc",
    );

    const listed = await client.list("backups");
    expect(listed).toEqual([
      {
        key: "backups/a & b.enc",
        name: "a & b.enc",
        size: bytes.length,
        modifiedAt: "2026-12-01T00:00:00.000Z",
      },
      {
        key: "backups/c.enc",
        name: "c.enc",
        size: 1,
        modifiedAt: "2026-12-01T00:00:00.000Z",
      },
    ]);

    const { body, size } = await client.download("backups/a & b.enc");
    expect(size).toBe(bytes.length);
    expect(Buffer.from(await new Response(body).arrayBuffer())).toEqual(bytes);

    await client.remove("backups/a & b.enc");
    expect([...fake.objects.keys()]).toEqual(["backups/c.enc"]);
  });

  it("sends the real body hash and Content-MD5 on a PUT, then checks the size with a HEAD", async () => {
    const client = createS3Client({
      config,
      secrets,
      allowPrivateNetwork: false,
    });
    const bytes = Buffer.from("hello");
    await client.upload(uploadBodyFromBuffer(bytes), "k");
    const [put, head] = fake.calls;
    expect(put.method).toBe("PUT");
    expect(put.url.href).toBe("https://s3.example.com/bucket/k");
    expect(put.headers["x-amz-content-sha256"]).toBe(
      createHash("sha256").update(bytes).digest("hex"),
    );
    expect(put.headers["content-md5"]).toBe(
      createHash("md5").update(bytes).digest("base64"),
    );
    expect(put.headers.authorization).toContain(
      "/eu-central-1/s3/aws4_request",
    );
    expect(put.headers.authorization).toContain("content-md5");
    expect(head.method).toBe("HEAD");
  });

  it("uses the bucket as a subdomain with virtual-hosted addressing", async () => {
    const client = createS3Client({
      config: { ...config, preset: "aws", region: "us-west-2" },
      secrets,
      allowPrivateNetwork: false,
    });
    await client.remove("x").catch(() => {});
    expect(fake.calls[0].url.href).toBe(
      "https://bucket.s3.us-west-2.amazonaws.com/x",
    );
  });

  it("fails when the stored size does not match", async () => {
    const client = createS3Client({
      config,
      secrets,
      allowPrivateNetwork: false,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) =>
        init.method === "HEAD"
          ? new Response(null, {
              status: 200,
              headers: { "content-length": "1" },
            })
          : fake.handler(input, init),
      ),
    );
    await expect(
      client.upload(uploadBodyFromBuffer(Buffer.from("abc")), "k"),
    ).rejects.toThrow(/1 bytes, not 3/);
  });

  it("names the 5 GB single-PUT limit instead of trying", async () => {
    const client = createS3Client({
      config,
      secrets,
      allowPrivateNetwork: false,
    });
    await expect(
      client.upload(
        {
          size: S3_SINGLE_PUT_LIMIT + 1,
          sha256: Buffer.alloc(32),
          md5: Buffer.alloc(16),
          open: () => new ReadableStream(),
        },
        "big",
      ),
    ).rejects.toThrow(/limited to 5 GB/);
    expect(fake.calls).toHaveLength(0);
  });

  it("reports the storage's error code, never the secret", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            "<Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match</Message></Error>",
            { status: 403 },
          ),
      ),
    );
    const client = createS3Client({
      config,
      secrets,
      allowPrivateNetwork: false,
    });
    const err = await client.list("").catch((e: Error) => e);
    expect(String(err)).toMatch(/403 \(SignatureDoesNotMatch\)/);
    expect(String(err)).not.toContain(secrets.secretAccessKey);
  });

  it("passes the probe test and leaves nothing behind", async () => {
    const client = createS3Client({
      config,
      secrets,
      allowPrivateNetwork: false,
    });
    await probeTarget(client, "backups");
    expect(fake.objects.size).toBe(0);
    const put = fake.calls.find((c) => c.method === "PUT")!;
    expect(put.url.pathname).toMatch(
      /^\/bucket\/backups\/vulnradar-probe-[0-9a-f]{16}$/,
    );
  });
});
