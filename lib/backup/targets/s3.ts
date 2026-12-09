/**
 * S3-compatible storage: AWS and every provider in ./presets.ts.
 *
 * An upload is one PUT whose x-amz-content-sha256 is the file's real SHA-256
 * (the server hashes what arrives and refuses a mismatch, so a body corrupted
 * in transit is never stored) plus Content-MD5, then a HEAD that must report
 * the same size. One PUT takes at most 5 GB; a larger backup is refused with a
 * message naming the limit, since multipart upload is not built yet.
 */

import { signV4, EMPTY_SHA256 } from "./sigv4";
import { resolveS3Location, S3_PRESETS } from "./presets";
import {
  errorText,
  targetFetch,
  TRANSFER_TIMEOUT_MS,
  xmlElements,
  xmlText,
} from "./target-fetch";
import {
  BackupTargetError,
  type BackupTargetProvider,
  type RemoteObject,
  type TargetClient,
  type TargetSettings,
  type UploadBody,
} from "./types";

export const S3_SINGLE_PUT_LIMIT = 5 * 1024 ** 3;

const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const MAX_LIST_PAGES = 1000;

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function s3Error(res: Response, action: string): Promise<never> {
  const body = await errorText(res, 2000);
  const code = /<Code>([^<]{1,100})<\/Code>/.exec(body)?.[1];
  const message = /<Message>([^<]{1,300})<\/Message>/.exec(body)?.[1];
  throw new BackupTargetError(
    `${action} failed: the storage answered ${res.status}${code ? ` (${code})` : ""}${message ? `: ${message}` : "."}`,
  );
}

export function createS3Client({
  config,
  secrets,
  allowPrivateNetwork,
}: TargetSettings): TargetClient {
  const location = resolveS3Location(config);
  const bucket = str(config.bucket);
  const creds = {
    accessKeyId: str(config.accessKeyId),
    secretAccessKey: secrets.secretAccessKey ?? "",
  };
  const origin = location.pathStyle
    ? location.origin
    : location.origin.replace("://", `://${bucket}.`);

  async function send(
    method: string,
    key: string | null,
    opts: {
      query?: [string, string][];
      headers?: Record<string, string>;
      payloadHash?: string;
      body?: ReadableStream<Uint8Array>;
      timeoutMs?: number;
    } = {},
  ): Promise<Response> {
    const path = location.pathStyle
      ? `/${bucket}${key === null ? "" : `/${key}`}`
      : `/${key ?? ""}`;
    const payloadHash = opts.payloadHash ?? EMPTY_SHA256;
    const signed = signV4(
      {
        method,
        origin,
        path,
        query: opts.query,
        headers: { ...opts.headers, "x-amz-content-sha256": payloadHash },
        payloadHash,
      },
      creds,
      { region: location.region, service: "s3" },
    );
    return targetFetch(signed.url, {
      method,
      headers: signed.headers,
      body: opts.body,
      // fetch needs this for a streamed body; RequestInit's type predates it.
      ...(opts.body ? ({ duplex: "half" } as RequestInit) : {}),
      allowPrivateNetwork,
      timeoutMs: opts.timeoutMs,
    });
  }

  return {
    async upload(body: UploadBody, key: string) {
      if (body.size > S3_SINGLE_PUT_LIMIT) {
        throw new BackupTargetError(
          `This backup is ${(body.size / 1024 ** 3).toFixed(1)} GB, and one upload to S3-compatible storage is limited to 5 GB.`,
        );
      }
      const put = await send("PUT", key, {
        headers: {
          "content-length": String(body.size),
          "content-md5": body.md5.toString("base64"),
          "content-type": "application/octet-stream",
        },
        payloadHash: body.sha256.toString("hex"),
        body: body.open(),
        timeoutMs: TRANSFER_TIMEOUT_MS,
      });
      if (!put.ok) await s3Error(put, "The upload");
      await put.body?.cancel().catch(() => {});

      const head = await send("HEAD", key);
      if (!head.ok) await s3Error(head, "Checking the upload");
      const stored = Number(head.headers.get("content-length"));
      if (stored !== body.size) {
        throw new BackupTargetError(
          `The upload finished but the stored object is ${stored} bytes, not ${body.size}.`,
        );
      }
    },

    async list(prefix: string) {
      const out: RemoteObject[] = [];
      let token: string | null = null;
      for (let page = 0; page < MAX_LIST_PAGES; page++) {
        const query: [string, string][] = [
          ["list-type", "2"],
          ["prefix", prefix ? `${prefix}/` : ""],
        ];
        if (token) query.push(["continuation-token", token]);
        const res = await send("GET", null, { query });
        if (!res.ok) await s3Error(res, "Listing the bucket");
        const xml = await res.text();
        for (const item of xmlElements(xml, "Contents")) {
          const key = xmlText(item, "Key") ?? "";
          out.push({
            key,
            name: key.slice(key.lastIndexOf("/") + 1),
            size: Number(xmlText(item, "Size") ?? 0),
            modifiedAt: xmlText(item, "LastModified"),
          });
        }
        token =
          xmlText(xml, "IsTruncated") === "true"
            ? xmlText(xml, "NextContinuationToken")
            : null;
        if (!token) break;
      }
      return out;
    },

    async download(key: string) {
      const res = await send("GET", key, { timeoutMs: TRANSFER_TIMEOUT_MS });
      if (!res.ok || !res.body) await s3Error(res, "The download");
      const size = res.headers.get("content-length");
      return { body: res.body!, size: size === null ? null : Number(size) };
    },

    async remove(key: string) {
      const res = await send("DELETE", key);
      if (!res.ok && res.status !== 404) await s3Error(res, "Deleting");
      await res.body?.cancel().catch(() => {});
    },
  };
}

export const s3Provider: BackupTargetProvider = {
  id: "s3",
  label: "S3-compatible storage",
  configFields: [
    {
      name: "preset",
      label: "Provider",
      kind: "select",
      required: true,
      options: S3_PRESETS.map((p) => ({ value: p.id, label: p.label })),
    },
    {
      name: "endpoint",
      label: "Endpoint",
      kind: "text",
      help: "Only for MinIO, IDrive e2 and Custom: https://host[:port], no path.",
    },
    {
      name: "region",
      label: "Region",
      kind: "text",
      help: "The region or location your provider shows for the bucket.",
    },
    {
      name: "accountId",
      label: "Account ID",
      kind: "text",
      help: "Cloudflare R2 only.",
    },
    { name: "bucket", label: "Bucket", kind: "text", required: true },
    {
      name: "prefix",
      label: "Folder in the bucket",
      kind: "text",
      help: "Backups go under this folder. Leave empty for the bucket's root.",
    },
    {
      name: "pathStyle",
      label: "Path-style addressing",
      kind: "boolean",
      help: "Custom endpoints only. Most self-hosted servers need it on.",
    },
    {
      name: "accessKeyId",
      label: "Access key ID",
      kind: "text",
      required: true,
    },
  ],
  secretFields: [
    {
      name: "secretAccessKey",
      label: "Secret access key",
      kind: "secret",
      required: true,
    },
  ],
  validate(config) {
    if (!BUCKET_RE.test(str(config.bucket))) {
      return "Enter a bucket name: 3 to 63 lowercase letters, digits, dots or hyphens.";
    }
    try {
      resolveS3Location(config);
    } catch (err) {
      return err instanceof Error ? err.message : "The endpoint is not valid.";
    }
    return null;
  },
  connect: createS3Client,
};
