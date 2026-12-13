/**
 * SFTP: any server that takes an SSH login and runs the SFTP subsystem.
 *
 * The host key is pinned. Without a pin the first connection would hand the
 * password or key, and then the database backup, to whatever answered on that
 * address. The target stores the key's SHA-256 fingerprint the way
 * `ssh-keygen -lf` prints it, and the connection refuses every other key
 * during key exchange, before a credential is sent. There is no "accept an
 * unknown key" path: a target with no fingerprint saved reads the server's,
 * refuses it, and reports it, so the admin can check it against the server
 * and save it. Nothing is uploaded until then.
 *
 * The address is resolved once with the same rule as the HTTP providers
 * (./target-fetch.ts) and the socket goes to that address, not to the name
 * again. An upload goes to <key>.partial and is renamed only once every byte
 * is written, so a broken transfer never leaves a file that looks like a
 * finished backup, and the renamed file's size is checked afterwards.
 */

import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { pipeline as pipelineCallback, Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import {
  Client,
  type FileEntry,
  type SFTPWrapper,
  type SftpCallback,
  type Stats,
} from "ssh2";
import { resolveTargetAddress } from "./target-fetch";
import {
  BackupTargetError,
  type BackupTargetProvider,
  type TargetClient,
  type TargetSettings,
  type UploadBody,
} from "./types";

const CONNECT_TIMEOUT_MS = 20_000;
/** No byte and no answer for this long ends the session. */
export const IDLE_TIMEOUT_MS = 60_000;
const NO_SUCH_FILE = 2;

const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A host key's fingerprint, as `ssh-keygen -lf` prints it. */
export function hostKeyFingerprint(key: Buffer): string {
  const digest = createHash("sha256").update(key).digest("base64");
  return `SHA256:${digest.replace(/=+$/, "")}`;
}

/** The saved fingerprint without the base64 padding some tools print. */
function pinnedFingerprint(config: Record<string, unknown>): string {
  return str(config.hostKeyFingerprint).replace(/=+$/, "");
}

/** The target has no fingerprint saved yet; carries the one the server sent. */
export class SftpHostKeyNotPinnedError extends BackupTargetError {
  readonly fingerprint: string;
  constructor(fingerprint: string) {
    super(
      `The server's host key is ${fingerprint}. Check it against the server (ssh-keygen -lf on its host key file) and save it as the host key fingerprint. Nothing is uploaded until it is saved.`,
    );
    this.name = "SftpHostKeyNotPinnedError";
    this.fingerprint = fingerprint;
  }
}

interface Session {
  sftp: SFTPWrapper;
  /** Rejects once the connection closes. */
  gone: Promise<never>;
  /** Restart the idle timer: something moved. */
  touch: () => void;
  close: () => void;
}

async function openSession({
  config,
  secrets,
  allowPrivateNetwork,
}: TargetSettings): Promise<Session> {
  const host = str(config.host);
  const port = typeof config.port === "number" ? config.port : 22;
  const pinned = pinnedFingerprint(config);
  const address = await resolveTargetAddress(
    `https://${isIP(host) === 6 ? `[${host}]` : host}/`,
    allowPrivateNetwork,
  );

  const client = new Client();
  let offered: string | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => client.destroy(), IDLE_TIMEOUT_MS);
  };
  const close = () => {
    clearTimeout(idle);
    client.end();
  };
  // ssh2 never calls back a request made after the channel closed, so every
  // request also waits on this and a dropped connection cannot hang it.
  const gone = new Promise<never>((_, reject) =>
    client.once("close", () =>
      reject(new BackupTargetError("The connection to the server closed.")),
    ),
  );
  gone.catch(() => {});

  return new Promise<Session>((resolve, reject) => {
    let settled = false;
    const fail = (err: Error & { level?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(idle);
      client.destroy();
      if (offered !== null && !pinned) {
        reject(new SftpHostKeyNotPinnedError(offered));
      } else if (offered !== null && offered !== pinned) {
        reject(
          new BackupTargetError(
            `The server's host key is ${offered}, not the saved ${pinned}. Nothing was sent. If the server's key was changed on purpose, save the new fingerprint.`,
          ),
        );
      } else if (err.level === "client-authentication") {
        reject(
          new BackupTargetError(
            "The server refused the login. Check the user name and the password or private key.",
          ),
        );
      } else if (err.level === "client-timeout") {
        reject(
          new BackupTargetError(
            `${host}:${port} did not complete the SSH handshake within ${CONNECT_TIMEOUT_MS / 1000} seconds.`,
          ),
        );
      } else {
        reject(
          new BackupTargetError(
            `Connecting to ${host}:${port} failed: ${err.message}`,
          ),
        );
      }
    };

    client.on("error", fail);
    client.on("close", () => fail(new Error("the connection closed.")));
    client.on("ready", () => {
      client.sftp((err, sftp) => {
        if (err) return fail(err);
        settled = true;
        touch();
        resolve({ sftp, gone, touch, close });
      });
    });
    // A private key that cannot be read throws here rather than emitting.
    try {
      client.connect({
        host: address,
        port,
        username: str(config.username),
        password: secrets.password || undefined,
        privateKey: secrets.privateKey || undefined,
        passphrase: secrets.passphrase || undefined,
        readyTimeout: CONNECT_TIMEOUT_MS,
        keepaliveInterval: 15_000,
        keepaliveCountMax: 4,
        hostVerifier: (key) => {
          offered = hostKeyFingerprint(key);
          return pinned !== "" && offered === pinned;
        },
      });
    } catch (err) {
      fail(err as Error);
    }
  });
}

function call<T = void>(
  session: Session,
  run: (cb: SftpCallback<T>) => void,
): Promise<T> {
  session.touch();
  return Promise.race([
    new Promise<T>((resolve, reject) =>
      run((err, value) => {
        session.touch();
        if (err) reject(err);
        else resolve(value);
      }),
    ),
    session.gone,
  ]);
}

async function withSession<T>(
  settings: TargetSettings,
  run: (session: Session) => Promise<T>,
): Promise<T> {
  const session = await openSession(settings);
  try {
    return await run(session);
  } finally {
    session.close();
  }
}

function isMissing(err: unknown): boolean {
  return (err as { code?: unknown }).code === NO_SUCH_FILE;
}

function failed(action: string, err: unknown): BackupTargetError {
  if (err instanceof BackupTargetError) return err;
  const detail = err instanceof Error ? err.message : String(err);
  return new BackupTargetError(`${action} failed: ${detail}`);
}

export function createSftpClient(settings: TargetSettings): TargetClient {
  return {
    upload(body: UploadBody, key: string) {
      return withSession(settings, async (session) => {
        const { sftp } = session;
        const partial = `${key}.partial`;
        const folders = key.split("/").slice(0, -1);
        for (let i = 1; i <= folders.length; i++) {
          // An existing folder fails mkdir; a real problem surfaces at the write.
          await call(session, (cb) =>
            sftp.mkdir(folders.slice(0, i).join("/"), cb),
          ).catch(() => {});
        }

        let written = 0;
        const count = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            written += chunk.length;
            session.touch();
            done(null, chunk);
          },
        });
        // A connection that closed during the mkdirs never answers the open,
        // so the write waits on the close too, and the streams are torn down.
        const stop = new AbortController();
        session.gone.catch(() => stop.abort());
        try {
          await Promise.race([
            pipeline(
              Readable.fromWeb(body.open() as NodeReadableStream<Uint8Array>),
              count,
              sftp.createWriteStream(partial),
              { signal: stop.signal },
            ),
            session.gone,
          ]);
          if (written !== body.size) {
            throw new BackupTargetError(
              `The upload stopped after ${written} of ${body.size} bytes.`,
            );
          }
        } catch (err) {
          await call(session, (cb) => sftp.unlink(partial, cb)).catch(() => {});
          throw failed("The upload", err);
        }

        try {
          await call(session, (cb) => sftp.rename(partial, key, cb));
        } catch (err) {
          throw failed("Renaming the finished upload", err);
        }
        const stored = await call<Stats>(session, (cb) =>
          sftp.stat(key, cb),
        ).catch((err: unknown) => {
          throw failed("Checking the upload", err);
        });
        if (stored.size !== body.size) {
          throw new BackupTargetError(
            `The upload finished but the stored file is ${stored.size} bytes, not ${body.size}.`,
          );
        }
      });
    },

    list(prefix: string) {
      return withSession(settings, async (session) => {
        const entries = await call<FileEntry[]>(session, (cb) =>
          session.sftp.readdir(prefix || ".", cb),
        ).catch((err: unknown) => {
          if (isMissing(err)) return [];
          throw failed("Listing the folder", err);
        });
        return entries
          .filter((e) => e.attrs.isFile())
          .map((e) => ({
            key: prefix ? `${prefix}/${e.filename}` : e.filename,
            name: e.filename,
            size: e.attrs.size,
            modifiedAt: e.attrs.mtime
              ? new Date(e.attrs.mtime * 1000).toISOString()
              : null,
          }));
      });
    },

    async download(key: string) {
      const session = await openSession(settings);
      try {
        const { size } = await call<Stats>(session, (cb) =>
          session.sftp.stat(key, cb),
        );
        const body = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            session.touch();
            done(null, chunk);
          },
        });
        // Ends the session when the file is read, fails, or the reader cancels.
        pipelineCallback(session.sftp.createReadStream(key), body, () =>
          session.close(),
        );
        return {
          body: Readable.toWeb(body) as ReadableStream<Uint8Array>,
          size,
        };
      } catch (err) {
        session.close();
        throw failed("The download", err);
      }
    },

    remove(key: string) {
      return withSession(settings, async (session) => {
        await call(session, (cb) => session.sftp.unlink(key, cb)).catch(
          (err: unknown) => {
            if (!isMissing(err)) throw failed("Deleting", err);
          },
        );
      });
    },
  };
}

export const sftpProvider: BackupTargetProvider = {
  id: "sftp",
  label: "SFTP",
  configFields: [
    { name: "host", label: "Host", kind: "text", required: true },
    {
      name: "port",
      label: "Port",
      kind: "number",
      help: "22 when left empty.",
    },
    { name: "username", label: "User name", kind: "text", required: true },
    {
      name: "prefix",
      label: "Remote folder",
      kind: "text",
      help: "Relative to the login's home folder. Created if it is missing.",
    },
    {
      name: "hostKeyFingerprint",
      label: "Host key fingerprint",
      kind: "text",
      help: "SHA256:... as ssh-keygen -lf prints it for the server's host key. Leave it empty and test the connection to read the server's, then check it and save it. Nothing is uploaded until it is saved.",
    },
  ],
  secretFields: [
    {
      name: "password",
      label: "Password",
      kind: "secret",
      help: "Or a private key below.",
    },
    {
      name: "privateKey",
      label: "Private key",
      kind: "secret",
      help: "The whole key file, OpenSSH or PEM.",
    },
    {
      name: "passphrase",
      label: "Key passphrase",
      kind: "secret",
      help: "Only for an encrypted private key.",
    },
  ],
  validate(config) {
    const host = str(config.host);
    if (
      !isIP(host) &&
      !/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(host)
    ) {
      return "Enter the host as a name or an IP address, without user or port.";
    }
    if (
      config.port !== undefined &&
      !(
        Number.isInteger(config.port) &&
        (config.port as number) >= 1 &&
        (config.port as number) <= 65535
      )
    ) {
      return "The port must be a whole number from 1 to 65535.";
    }
    const fingerprint = pinnedFingerprint(config);
    if (fingerprint && !FINGERPRINT.test(fingerprint)) {
      return "Enter the host key fingerprint as SHA256: followed by 43 characters, the way ssh-keygen -lf prints it.";
    }
    return null;
  },
  secretsComplete: (secrets) => !!secrets.password || !!secrets.privateKey,
  connect: createSftpClient,
};
