import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockLookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: mockLookup }));

const { createWebdavClient, webdavProvider, webdavRoot } =
  await import("@/lib/backup/targets/webdav");
const { probeTarget, uploadBodyFromBuffer } =
  await import("@/lib/backup/targets");

const ROOT_PATH = "/remote.php/dav/files/alice/";

/** A Nextcloud-shaped WebDAV server: folders must exist before a PUT into them. */
function fakeDav() {
  const files = new Map<string, Buffer>();
  const folders = new Set<string>([""]);
  const calls: {
    method: string;
    path: string;
    headers: Record<string, string>;
  }[] = [];
  const handler = async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const headers = init.headers as Record<string, string>;
    expect(url.pathname.startsWith(ROOT_PATH)).toBe(true);
    const path = decodeURIComponent(
      url.pathname.slice(ROOT_PATH.length),
    ).replace(/\/$/, "");
    calls.push({ method, path, headers });
    if (
      headers.authorization !==
      `Basic ${Buffer.from("alice:app-pass").toString("base64")}`
    ) {
      return new Response(null, { status: 401 });
    }
    const parent = path.includes("/")
      ? path.slice(0, path.lastIndexOf("/"))
      : "";
    if (method === "MKCOL") {
      if (folders.has(path)) return new Response(null, { status: 405 });
      if (!folders.has(parent)) return new Response(null, { status: 409 });
      folders.add(path);
      return new Response(null, { status: 201 });
    }
    if (method === "PUT") {
      if (!folders.has(parent)) return new Response(null, { status: 409 });
      files.set(path, Buffer.from(await new Response(init.body).arrayBuffer()));
      return new Response(null, { status: 201 });
    }
    if (method === "DELETE") {
      files.delete(path);
      return new Response(null, { status: 204 });
    }
    if (method === "PROPFIND") {
      const entry = (href: string, body: string) =>
        `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${body}</d:prop></d:propstat></d:response>`;
      const fileEntry = (p: string) =>
        entry(
          `${ROOT_PATH}${p.split("/").map(encodeURIComponent).join("/")}`,
          `<d:getcontentlength>${files.get(p)!.length}</d:getcontentlength><d:getlastmodified>Tue, 01 Dec 2026 00:00:00 GMT</d:getlastmodified><d:resourcetype/>`,
        );
      let responses: string;
      if (headers.depth === "0") {
        if (!files.has(path)) return new Response(null, { status: 404 });
        responses = fileEntry(path);
      } else {
        if (!folders.has(path)) return new Response(null, { status: 404 });
        const children = [...files.keys()].filter(
          (k) =>
            (k.includes("/") ? k.slice(0, k.lastIndexOf("/")) : "") === path,
        );
        const subfolders = [...folders].filter(
          (f) =>
            f &&
            (f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "") === path,
        );
        responses =
          entry(
            `${ROOT_PATH}${path}/`,
            "<d:resourcetype><d:collection/></d:resourcetype>",
          ) +
          subfolders
            .map((f) =>
              entry(
                `${ROOT_PATH}${f}/`,
                "<d:resourcetype><d:collection/></d:resourcetype>",
              ),
            )
            .join("") +
          children.map(fileEntry).join("");
      }
      return new Response(
        `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${responses}</d:multistatus>`,
        {
          status: 207,
        },
      );
    }
    const b = files.get(path);
    return b
      ? new Response(new Uint8Array(b), {
          status: 200,
          headers: { "content-length": String(b.length) },
        })
      : new Response(null, { status: 404 });
  };
  return { files, folders, calls, handler };
}

const config = {
  preset: "nextcloud",
  baseUrl: "https://cloud.example.com/",
  username: "alice",
  prefix: "VulnRadar/backups",
};
const secrets = { password: "app-pass" };

let fake: ReturnType<typeof fakeDav>;
beforeEach(() => {
  mockLookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  fake = fakeDav();
  vi.stubGlobal("fetch", vi.fn(fake.handler));
});
afterEach(() => vi.unstubAllGlobals());

describe("WebDAV client", () => {
  it("fills in the Nextcloud and ownCloud files path, and takes a generic URL as is", () => {
    expect(webdavRoot(config)).toBe(`https://cloud.example.com${ROOT_PATH}`);
    expect(webdavRoot({ ...config, preset: "owncloud" })).toBe(
      `https://cloud.example.com${ROOT_PATH}`,
    );
    expect(
      webdavRoot({
        preset: "generic",
        baseUrl: "https://dav.example.com/webdav",
      }),
    ).toBe("https://dav.example.com/webdav/");
  });

  it("creates the missing folder, uploads, checks the size, lists, downloads and deletes", async () => {
    const client = createWebdavClient({
      config,
      secrets,
      allowPrivateNetwork: false,
    });
    const bytes = Buffer.from("encrypted backup");
    await client.upload(
      uploadBodyFromBuffer(bytes),
      "VulnRadar/backups/one two.enc",
    );
    expect(fake.folders.has("VulnRadar/backups")).toBe(true);
    expect(
      fake.calls.filter(
        (c) => c.method === "PROPFIND" && c.headers.depth === "0",
      ),
    ).toHaveLength(1);

    fake.folders.add("VulnRadar/backups/nested");
    expect(await client.list("VulnRadar/backups")).toEqual([
      {
        key: "VulnRadar/backups/one two.enc",
        name: "one two.enc",
        size: bytes.length,
        modifiedAt: "2026-12-01T00:00:00.000Z",
      },
    ]);
    const { body } = await client.download("VulnRadar/backups/one two.enc");
    expect(Buffer.from(await new Response(body).arrayBuffer())).toEqual(bytes);
    await client.remove("VulnRadar/backups/one two.enc");
    expect(fake.files.size).toBe(0);
  });

  it("lists a folder that does not exist yet as empty", async () => {
    const client = createWebdavClient({
      config,
      secrets,
      allowPrivateNetwork: false,
    });
    expect(await client.list("nowhere")).toEqual([]);
  });

  it("says to check the credentials on a 401", async () => {
    const client = createWebdavClient({
      config,
      secrets: { password: "wrong" },
      allowPrivateNetwork: false,
    });
    await expect(client.list("")).rejects.toThrow(
      /401\. Check the user name and password/,
    );
  });

  it("passes the probe test and leaves nothing behind", async () => {
    fake.folders.add("VulnRadar");
    fake.folders.add("VulnRadar/backups");
    const client = createWebdavClient({
      config,
      secrets,
      allowPrivateNetwork: false,
    });
    await probeTarget(client, "VulnRadar/backups");
    expect(fake.files.size).toBe(0);
  });

  it("refuses an address with credentials in it or a user name with a colon", () => {
    expect(
      webdavProvider.validate!({
        ...config,
        baseUrl: "https://a:b@cloud.example.com",
      }),
    ).toMatch(/without a user name/);
    expect(webdavProvider.validate!({ ...config, username: "a:b" })).toMatch(
      /colon/,
    );
    expect(webdavProvider.validate!(config)).toBeNull();
  });
});
