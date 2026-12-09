/**
 * Azure Blob Storage through its REST API, no SDK: Put Blob, List Blobs, Get
 * Blob and Delete Blob, signed with SharedKey (HMAC-SHA256 over the canonical
 * string Microsoft documents in "Authorize with Shared Key") or carried by a
 * SAS token. Put Blob sends Content-MD5, which the service checks against the
 * body it received and refuses on a mismatch.
 */

import { createHmac } from "node:crypto";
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

export const AZURE_API_VERSION = "2021-08-06";
/** The largest body one Put Blob accepts on this API version: 5000 MiB. */
export const AZURE_SINGLE_PUT_LIMIT = 5000 * 1024 ** 2;

const ACCOUNT_RE = /^[a-z0-9]{3,24}$/;
const CONTAINER_RE = /^(?!.*--)[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const MAX_LIST_PAGES = 1000;

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function encodePath(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

/**
 * The string SharedKey signs, exported so the test can hold it to the layout
 * in Microsoft's documentation line by line.
 */
export function azureStringToSign(req: {
  method: string;
  account: string;
  /** The encoded path as sent: /container/blob */
  path: string;
  query: [string, string][];
  headers: Record<string, string>;
}): string {
  const h = (name: string) => req.headers[name] ?? "";
  const length = h("content-length");
  const msHeaders = Object.keys(req.headers)
    .filter((n) => n.startsWith("x-ms-"))
    .sort()
    .map((n) => `${n}:${req.headers[n].trim()}\n`)
    .join("");
  const grouped = new Map<string, string[]>();
  for (const [k, v] of req.query) {
    const name = k.toLowerCase();
    grouped.set(name, [...(grouped.get(name) ?? []), v]);
  }
  const resourceParams = [...grouped.keys()]
    .sort()
    .map((k) => `\n${k}:${grouped.get(k)!.sort().join(",")}`)
    .join("");
  return [
    req.method,
    h("content-encoding"),
    h("content-language"),
    length === "0" ? "" : length,
    h("content-md5"),
    h("content-type"),
    "", // Date: x-ms-date is sent instead
    h("if-modified-since"),
    h("if-match"),
    h("if-none-match"),
    h("if-unmodified-since"),
    h("range"),
    `${msHeaders}/${req.account}${req.path}${resourceParams}`,
  ].join("\n");
}

async function azureError(res: Response, action: string): Promise<never> {
  const body = await errorText(res, 2000);
  const code = /<Code>([^<]{1,100})<\/Code>/.exec(body)?.[1];
  throw new BackupTargetError(
    `${action} failed: Azure answered ${res.status}${code ? ` (${code})` : "."}`,
  );
}

export function createAzureBlobClient({
  config,
  secrets,
  allowPrivateNetwork,
}: TargetSettings): TargetClient {
  const account = str(config.account);
  const container = str(config.container);
  const accountKey = secrets.accountKey ?? "";
  const sas = (secrets.sasToken ?? "").replace(/^\?/, "");
  const origin = `https://${account}.blob.core.windows.net`;

  async function send(
    method: string,
    key: string | null,
    opts: {
      query?: [string, string][];
      headers?: Record<string, string>;
      body?: ReadableStream<Uint8Array>;
      timeoutMs?: number;
    } = {},
  ): Promise<Response> {
    const path = `/${container}${key === null ? "" : `/${encodePath(key)}`}`;
    const query = opts.query ?? [];
    const headers: Record<string, string> = {
      ...opts.headers,
      "x-ms-date": new Date().toUTCString(),
      "x-ms-version": AZURE_API_VERSION,
    };
    const search = query
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");
    let url = `${origin}${path}${search ? `?${search}` : ""}`;
    if (accountKey) {
      const signature = createHmac("sha256", Buffer.from(accountKey, "base64"))
        .update(
          azureStringToSign({ method, account, path, query, headers }),
          "utf8",
        )
        .digest("base64");
      headers.authorization = `SharedKey ${account}:${signature}`;
    } else {
      url += `${search ? "&" : "?"}${sas}`;
    }
    return targetFetch(url, {
      method,
      headers,
      body: opts.body,
      ...(opts.body ? ({ duplex: "half" } as RequestInit) : {}),
      allowPrivateNetwork,
      timeoutMs: opts.timeoutMs,
    });
  }

  return {
    async upload(body: UploadBody, key: string) {
      if (body.size > AZURE_SINGLE_PUT_LIMIT) {
        throw new BackupTargetError(
          `This backup is ${(body.size / 1024 ** 3).toFixed(1)} GB, and one upload to Azure Blob Storage is limited to 5000 MiB.`,
        );
      }
      const res = await send("PUT", key, {
        headers: {
          "content-length": String(body.size),
          "content-md5": body.md5.toString("base64"),
          "content-type": "application/octet-stream",
          "x-ms-blob-type": "BlockBlob",
        },
        body: body.open(),
        timeoutMs: TRANSFER_TIMEOUT_MS,
      });
      if (!res.ok) await azureError(res, "The upload");
      await res.body?.cancel().catch(() => {});
    },

    async list(prefix: string) {
      const out: RemoteObject[] = [];
      let marker: string | null = null;
      for (let page = 0; page < MAX_LIST_PAGES; page++) {
        const query: [string, string][] = [
          ["restype", "container"],
          ["comp", "list"],
        ];
        if (prefix) query.push(["prefix", `${prefix}/`]);
        if (marker) query.push(["marker", marker]);
        const res = await send("GET", null, { query });
        if (!res.ok) await azureError(res, "Listing the container");
        const xml = await res.text();
        for (const blob of xmlElements(xml, "Blob")) {
          const key = xmlText(blob, "Name") ?? "";
          const modified = xmlText(blob, "Last-Modified");
          out.push({
            key,
            name: key.slice(key.lastIndexOf("/") + 1),
            size: Number(xmlText(blob, "Content-Length") ?? 0),
            modifiedAt: modified ? new Date(modified).toISOString() : null,
          });
        }
        marker = xmlText(xml, "NextMarker") || null;
        if (!marker) break;
      }
      return out;
    },

    async download(key: string) {
      const res = await send("GET", key, { timeoutMs: TRANSFER_TIMEOUT_MS });
      if (!res.ok || !res.body) await azureError(res, "The download");
      const size = res.headers.get("content-length");
      return { body: res.body!, size: size === null ? null : Number(size) };
    },

    async remove(key: string) {
      const res = await send("DELETE", key);
      if (!res.ok && res.status !== 404) await azureError(res, "Deleting");
      await res.body?.cancel().catch(() => {});
    },
  };
}

export const azureBlobProvider: BackupTargetProvider = {
  id: "azure_blob",
  label: "Azure Blob Storage",
  configFields: [
    { name: "account", label: "Storage account", kind: "text", required: true },
    { name: "container", label: "Container", kind: "text", required: true },
    {
      name: "prefix",
      label: "Folder in the container",
      kind: "text",
      help: "Backups go under this folder. Leave empty for the container's root.",
    },
  ],
  secretFields: [
    {
      name: "accountKey",
      label: "Account key",
      kind: "secret",
      help: "Storage account, Security + networking, Access keys. Or use a SAS token instead.",
    },
    {
      name: "sasToken",
      label: "SAS token",
      kind: "secret",
      help: "A container SAS with read, write, delete and list permissions.",
    },
  ],
  validate(config) {
    if (!ACCOUNT_RE.test(str(config.account))) {
      return "Enter the storage account name: 3 to 24 lowercase letters and digits.";
    }
    if (!CONTAINER_RE.test(str(config.container))) {
      return "Enter a container name: 3 to 63 lowercase letters, digits and single hyphens.";
    }
    return null;
  },
  secretsComplete: (s) => Boolean(s.accountKey || s.sasToken),
  connect: createAzureBlobClient,
};
