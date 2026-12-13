import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  configs: [] as Array<Record<string, unknown>>,
  hostKey: Buffer.alloc(0),
  authenticated: false,
  ops: [] as string[],
  files: new Map<string, Buffer>(),
  /** Make the write stream fail after this many bytes. */
  failWriteAfter: null as number | null,
  /** Drop the connection on the first write, the way a network failure does. */
  drop: false,
  /** Drop the connection at the first mkdir; later requests never answer. */
  dropAtMkdir: false,
  client: null as import("node:events").EventEmitter | null,
  ended: 0,
}));

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ default: { lookup }, lookup }));

vi.mock("ssh2", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  const { Readable: R, Writable: W } = await import("node:stream");
  const missing = () => Object.assign(new Error("No such file"), { code: 2 });
  const stats = (size: number, file = true) => ({
    mode: 0,
    size,
    mtime: 1_700_000_000,
    isFile: () => file,
    isDirectory: () => !file,
  });
  const sftp = {
    mkdir(path: string, cb: (err?: Error) => void) {
      fake.ops.push(`mkdir ${path}`);
      if (fake.dropAtMkdir) {
        fake.client?.emit("close");
        return;
      }
      cb();
    },
    rename(from: string, to: string, cb: (err?: Error) => void) {
      fake.ops.push(`rename ${from} -> ${to}`);
      const data = fake.files.get(from);
      if (!data) return cb(missing());
      fake.files.delete(from);
      fake.files.set(to, data);
      cb();
    },
    stat(path: string, cb: (err: Error | undefined, s?: unknown) => void) {
      fake.ops.push(`stat ${path}`);
      const data = fake.files.get(path);
      if (!data) return cb(missing());
      cb(undefined, stats(data.length));
    },
    unlink(path: string, cb: (err?: Error) => void) {
      fake.ops.push(`unlink ${path}`);
      // ssh2 never calls back a request made after the channel closed.
      if (fake.drop) return;
      if (!fake.files.delete(path)) return cb(missing());
      cb();
    },
    readdir(path: string, cb: (err: Error | undefined, l?: unknown) => void) {
      fake.ops.push(`readdir ${path}`);
      const dir = path === "." ? "" : `${path}/`;
      const names = [...fake.files.keys()].filter(
        (k) => k.startsWith(dir) && !k.slice(dir.length).includes("/"),
      );
      if (names.length === 0 && dir) return cb(missing());
      cb(
        undefined,
        names.map((k) => ({
          filename: k.slice(dir.length),
          longname: "",
          attrs: stats(fake.files.get(k)!.length),
        })),
      );
    },
    createWriteStream(path: string) {
      fake.ops.push(`write ${path}`);
      const chunks: Buffer[] = [];
      let seen = 0;
      return new W({
        write(chunk: Buffer, _e, done) {
          if (fake.dropAtMkdir) return;
          if (fake.drop) {
            fake.client?.emit("close");
            return done(new Error("No response from server"));
          }
          seen += chunk.length;
          if (fake.failWriteAfter !== null && seen > fake.failWriteAfter) {
            fake.files.set(path, Buffer.concat(chunks));
            return done(new Error("Failure"));
          }
          chunks.push(chunk);
          done();
        },
        final(done) {
          fake.files.set(path, Buffer.concat(chunks));
          done();
        },
      });
    },
    createReadStream(path: string) {
      fake.ops.push(`read ${path}`);
      return R.from([fake.files.get(path) ?? Buffer.alloc(0)]);
    },
  };
  class Client extends Emitter {
    connect(config: Record<string, unknown>) {
      fake.configs.push(config);
      fake.client = this;
      if (config.privateKey === "unreadable") {
        throw new Error("Cannot parse privateKey: Unsupported key format");
      }
      setImmediate(() => {
        const verify = config.hostVerifier as (key: Buffer) => boolean;
        if (!verify(fake.hostKey)) {
          this.emit(
            "error",
            Object.assign(new Error("Host denied (verification failed)"), {
              level: "handshake",
            }),
          );
          this.emit("close");
          return;
        }
        // Credentials are only sent once the host key is accepted.
        fake.authenticated = true;
        this.emit("ready");
      });
      return this;
    }
    sftp(cb: (err: Error | undefined, s: typeof sftp) => void) {
      cb(undefined, sftp);
      return this;
    }
    end() {
      fake.ended++;
      return this;
    }
    destroy() {
      return this;
    }
  }
  return { Client };
});

import {
  createSftpClient,
  hostKeyFingerprint,
  SftpHostKeyNotPinnedError,
  sftpProvider,
} from "@/lib/backup/targets/sftp";
import type { TargetSettings, UploadBody } from "@/lib/backup/targets/types";

// A real ed25519 public key and the fingerprint `ssh-keygen -lf` printed for it.
const HOST_KEY = Buffer.from(
  "AAAAC3NzaC1lZDI1NTE5AAAAIGCwnPq90jSXBztK6T2WV6aGCrKW0fDpgf6FRoeFbZ+n",
  "base64",
);
const HOST_FINGERPRINT = "SHA256:zldrxL2mPYH8tTUdM9u3gYBHmGuopBJ3uvaWP9GA0f0";
const OTHER_FINGERPRINT = "SHA256:" + "A".repeat(43);

function settings(
  config: Record<string, unknown> = {},
  allowPrivateNetwork = false,
): TargetSettings {
  return {
    config: {
      host: "backup.example.com",
      username: "vr",
      prefix: "backups",
      hostKeyFingerprint: HOST_FINGERPRINT,
      ...config,
    },
    secrets: { password: "hunter2" },
    allowPrivateNetwork,
  };
}

function body(bytes: Buffer, size = bytes.length): UploadBody {
  return {
    size,
    sha256: createHash("sha256").update(bytes).digest(),
    md5: createHash("md5").update(bytes).digest(),
    open: () =>
      Readable.toWeb(
        Readable.from([bytes.subarray(0, 4), bytes.subarray(4)]),
      ) as ReadableStream<Uint8Array>,
  };
}

const KEY = "backups/vulnradar-2026-12-09T03-00-00.sql.gz.enc";
const BYTES = Buffer.from("encrypted backup bytes");

beforeEach(() => {
  fake.configs = [];
  fake.hostKey = HOST_KEY;
  fake.authenticated = false;
  fake.ops = [];
  fake.files = new Map();
  fake.failWriteAfter = null;
  fake.drop = false;
  fake.dropAtMkdir = false;
  fake.client = null;
  fake.ended = 0;
  lookup.mockReset();
  lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
});

describe("hostKeyFingerprint", () => {
  it("matches what ssh-keygen -lf prints", () => {
    expect(hostKeyFingerprint(HOST_KEY)).toBe(HOST_FINGERPRINT);
  });
});

describe("the pinned host key", () => {
  it("refuses a different key before authenticating and sends nothing", async () => {
    const client = createSftpClient(
      settings({ hostKeyFingerprint: OTHER_FINGERPRINT }),
    );
    await expect(client.upload(body(BYTES), KEY)).rejects.toThrow(
      `The server's host key is ${HOST_FINGERPRINT}, not the saved ${OTHER_FINGERPRINT}`,
    );
    expect(fake.authenticated).toBe(false);
    expect(fake.ops).toEqual([]);
  });

  it("accepts the fingerprint with the base64 padding some tools print", async () => {
    await createSftpClient(
      settings({ hostKeyFingerprint: `${HOST_FINGERPRINT}=` }),
    ).upload(body(BYTES), KEY);
    expect(fake.files.get(KEY)).toEqual(BYTES);
  });

  it("on an unpinned target reads the server's key, reports it and uploads nothing", async () => {
    const client = createSftpClient(
      settings({ hostKeyFingerprint: undefined }),
    );
    const err = await client.upload(body(BYTES), KEY).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SftpHostKeyNotPinnedError);
    expect((err as SftpHostKeyNotPinnedError).fingerprint).toBe(
      HOST_FINGERPRINT,
    );
    expect((err as Error).message).toContain(HOST_FINGERPRINT);
    expect(fake.authenticated).toBe(false);
    expect(fake.ops).toEqual([]);
    expect(fake.files.size).toBe(0);
  });
});

describe("upload", () => {
  it("writes <key>.partial, renames it once complete, then checks the size", async () => {
    await createSftpClient(settings()).upload(body(BYTES), KEY);
    expect(fake.ops).toEqual([
      "mkdir backups",
      `write ${KEY}.partial`,
      `rename ${KEY}.partial -> ${KEY}`,
      `stat ${KEY}`,
    ]);
    expect(fake.files.get(KEY)).toEqual(BYTES);
    expect(fake.files.has(`${KEY}.partial`)).toBe(false);
    expect(fake.ended).toBe(1);
  });

  it("never renames a write that failed part way, and removes the partial file", async () => {
    fake.failWriteAfter = 6;
    await expect(
      createSftpClient(settings()).upload(body(BYTES), KEY),
    ).rejects.toThrow("The upload failed");
    expect(fake.ops.some((op) => op.startsWith("rename"))).toBe(false);
    expect(fake.ops).toContain(`unlink ${KEY}.partial`);
    expect(fake.files.size).toBe(0);
  });

  it("fails instead of hanging when the connection drops mid-write", async () => {
    fake.drop = true;
    await expect(
      createSftpClient(settings()).upload(body(BYTES), KEY),
    ).rejects.toThrow("The connection to the server closed.");
    expect(fake.ops.some((op) => op.startsWith("rename"))).toBe(false);
  });

  it("fails instead of hanging when the connection drops before the write", async () => {
    fake.dropAtMkdir = true;
    await expect(
      createSftpClient(settings()).upload(body(BYTES), KEY),
    ).rejects.toThrow("The connection to the server closed.");
    expect(fake.ops.some((op) => op.startsWith("rename"))).toBe(false);
  });

  it("names an unreadable private key instead of an unreachable server", async () => {
    await expect(
      createSftpClient({
        ...settings(),
        secrets: { privateKey: "unreadable" },
      }).upload(body(BYTES), KEY),
    ).rejects.toThrow(
      "Connecting to backup.example.com:22 failed: Cannot parse privateKey",
    );
  });

  it("never renames a file shorter than the backup", async () => {
    await expect(
      createSftpClient(settings()).upload(body(BYTES, BYTES.length + 10), KEY),
    ).rejects.toThrow(`stopped after ${BYTES.length} of ${BYTES.length + 10}`);
    expect(fake.ops.some((op) => op.startsWith("rename"))).toBe(false);
    expect(fake.files.has(KEY)).toBe(false);
  });
});

describe("the network rule", () => {
  it("connects to the address it resolved, not to the name again", async () => {
    await createSftpClient(settings({ port: 2222 })).list("backups");
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(fake.configs[0]).toMatchObject({
      host: "93.184.216.34",
      port: 2222,
      username: "vr",
      password: "hunter2",
    });
    expect(fake.configs[0].readyTimeout).toBeGreaterThan(0);
  });

  it("refuses a private address without the allowance", async () => {
    await expect(
      createSftpClient(settings({ host: "10.0.0.5" })).list("backups"),
    ).rejects.toThrow("private network");
    lookup.mockResolvedValue([{ address: "192.168.1.20", family: 4 }]);
    await expect(createSftpClient(settings()).list("backups")).rejects.toThrow(
      "private network",
    );
    expect(fake.configs).toEqual([]);
  });

  it("reaches a private address when the target allows it", async () => {
    await createSftpClient(settings({ host: "10.0.0.5" }, true)).list("");
    expect(fake.configs[0].host).toBe("10.0.0.5");
  });

  it("refuses link-local and metadata addresses even with the allowance", async () => {
    await expect(
      createSftpClient(settings({ host: "169.254.169.254" }, true)).list(""),
    ).rejects.toThrow("link-local or cloud metadata");
    expect(fake.configs).toEqual([]);
  });
});

describe("list, download and remove", () => {
  it("lists the files of the folder and an empty list for a missing one", async () => {
    fake.files.set(KEY, BYTES);
    fake.files.set("backups/sub/nested.enc", BYTES);
    fake.files.set("elsewhere.enc", BYTES);
    const client = createSftpClient(settings());
    expect(await client.list("backups")).toEqual([
      {
        key: KEY,
        name: KEY.slice("backups/".length),
        size: BYTES.length,
        modifiedAt: new Date(1_700_000_000_000).toISOString(),
      },
    ]);
    expect(await client.list("nothing-here")).toEqual([]);
  });

  it("streams a download and ends the session when it is read", async () => {
    fake.files.set(KEY, BYTES);
    const { body: stream, size } =
      await createSftpClient(settings()).download(KEY);
    expect(size).toBe(BYTES.length);
    const read = Buffer.from(await new Response(stream).arrayBuffer());
    expect(read).toEqual(BYTES);
    await new Promise((r) => setImmediate(r));
    expect(fake.ended).toBe(1);
  });

  it("removes a file and treats a missing one as removed", async () => {
    fake.files.set(KEY, BYTES);
    const client = createSftpClient(settings());
    await client.remove(KEY);
    await client.remove(KEY);
    expect(fake.files.size).toBe(0);
  });
});

describe("the form", () => {
  const validate = sftpProvider.validate!;
  const base = { host: "backup.example.com", username: "vr" };

  it("takes a host, an optional port and an optional fingerprint", () => {
    expect(validate(base)).toBeNull();
    expect(
      validate({ ...base, port: 2222, hostKeyFingerprint: HOST_FINGERPRINT }),
    ).toBeNull();
  });

  it("refuses a malformed host, port or fingerprint", () => {
    expect(validate({ ...base, host: "vr@backup.example.com" })).toMatch(
      /host/,
    );
    expect(validate({ ...base, port: 70000 })).toMatch(/port/);
    expect(validate({ ...base, hostKeyFingerprint: "MD5:aa:bb:cc" })).toMatch(
      /fingerprint/,
    );
  });

  it("needs a password or a private key", () => {
    const complete = sftpProvider.secretsComplete!;
    expect(complete({})).toBe(false);
    expect(complete({ passphrase: "x" })).toBe(false);
    expect(complete({ password: "x" })).toBe(true);
    expect(complete({ privateKey: "-----BEGIN" })).toBe(true);
  });
});
