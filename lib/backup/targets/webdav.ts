/**
 * WebDAV: Nextcloud, ownCloud or any server that speaks PUT, PROPFIND, GET
 * and DELETE with Basic authentication (an app password where the server
 * offers one). Nextcloud and ownCloud are presets that fill in the
 * remote.php/dav/files/<user>/ path, so the admin enters the server's address
 * and the folder.
 *
 * WebDAV has no checksum header every server honours, so an upload is checked
 * by asking for the stored file's size afterwards (PROPFIND depth 0).
 */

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

export const WEBDAV_PRESETS = [
  { value: "generic", label: "WebDAV" },
  { value: "nextcloud", label: "Nextcloud" },
  { value: "owncloud", label: "ownCloud" },
] as const;

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<d:propfind xmlns:d="DAV:"><d:prop>' +
  "<d:getcontentlength/><d:getlastmodified/><d:resourcetype/>" +
  "</d:prop></d:propfind>";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Keeps a trailing slash: Apache answers a folder without one with a redirect. */
function encodePath(path: string): string {
  const encoded = path
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return encoded && path.endsWith("/") ? `${encoded}/` : encoded;
}

/** The URL every key is relative to, ending in a slash. */
export function webdavRoot(config: Record<string, unknown>): string {
  const base = str(config.baseUrl).replace(/\/+$/, "");
  const preset = str(config.preset) || "generic";
  if (preset === "nextcloud" || preset === "owncloud") {
    return `${base}/remote.php/dav/files/${encodeURIComponent(str(config.username))}/`;
  }
  return `${base}/`;
}

function lastSegment(href: string): string {
  const trimmed = href.replace(/\/+$/, "");
  const raw = trimmed.slice(trimmed.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function createWebdavClient({
  config,
  secrets,
  allowPrivateNetwork,
}: TargetSettings): TargetClient {
  const root = webdavRoot(config);
  const authorization = `Basic ${Buffer.from(
    `${str(config.username)}:${secrets.password ?? ""}`,
    "utf8",
  ).toString("base64")}`;

  function send(
    method: string,
    path: string,
    opts: {
      headers?: Record<string, string>;
      body?: ReadableStream<Uint8Array> | string;
      timeoutMs?: number;
    } = {},
  ): Promise<Response> {
    return targetFetch(`${root}${encodePath(path)}`, {
      method,
      headers: { ...opts.headers, authorization },
      body: opts.body,
      ...(opts.body instanceof ReadableStream
        ? ({ duplex: "half" } as RequestInit)
        : {}),
      allowPrivateNetwork,
      timeoutMs: opts.timeoutMs,
    });
  }

  async function fail(res: Response, action: string): Promise<never> {
    const detail =
      res.status === 401 ? " Check the user name and password." : "";
    await errorText(res);
    throw new BackupTargetError(
      `${action} failed: the server answered ${res.status}.${detail}`,
    );
  }

  async function propfind(path: string, depth: "0" | "1") {
    return send("PROPFIND", path, {
      headers: { depth, "content-type": "application/xml; charset=utf-8" },
      body: PROPFIND_BODY,
    });
  }

  /** Create each folder of `folder` that does not exist yet. */
  async function makeFolders(folder: string): Promise<void> {
    const parts = folder.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const res = await send("MKCOL", `${parts.slice(0, i).join("/")}/`);
      // 405: it exists already.
      if (!res.ok && res.status !== 405) await fail(res, "Creating the folder");
      await res.body?.cancel().catch(() => {});
    }
  }

  return {
    async upload(body: UploadBody, key: string) {
      const put = () =>
        send("PUT", key, {
          headers: {
            "content-length": String(body.size),
            "content-type": "application/octet-stream",
          },
          body: body.open(),
          timeoutMs: TRANSFER_TIMEOUT_MS,
        });
      let res = await put();
      // 409: the folder is missing. Make it and send the file again.
      if (res.status === 409 && key.includes("/")) {
        await res.body?.cancel().catch(() => {});
        await makeFolders(key.slice(0, key.lastIndexOf("/")));
        res = await put();
      }
      if (!res.ok) await fail(res, "The upload");
      await res.body?.cancel().catch(() => {});

      const check = await propfind(key, "0");
      if (!check.ok) await fail(check, "Checking the upload");
      const stored = Number(xmlText(await check.text(), "getcontentlength"));
      if (stored !== body.size) {
        throw new BackupTargetError(
          `The upload finished but the stored file is ${stored} bytes, not ${body.size}.`,
        );
      }
    },

    async list(prefix: string) {
      const res = await propfind(prefix ? `${prefix}/` : "", "1");
      if (res.status === 404) return [];
      if (!res.ok) await fail(res, "Listing the folder");
      const out: RemoteObject[] = [];
      for (const entry of xmlElements(await res.text(), "response")) {
        if (/<(?:[\w.-]+:)?collection\b/.test(entry)) continue;
        const name = lastSegment(xmlText(entry, "href") ?? "");
        if (!name) continue;
        const modified = xmlText(entry, "getlastmodified");
        out.push({
          key: prefix ? `${prefix}/${name}` : name,
          name,
          size: Number(xmlText(entry, "getcontentlength") ?? 0),
          modifiedAt: modified ? new Date(modified).toISOString() : null,
        });
      }
      return out;
    },

    async download(key: string) {
      const res = await send("GET", key, { timeoutMs: TRANSFER_TIMEOUT_MS });
      if (!res.ok || !res.body) await fail(res, "The download");
      const size = res.headers.get("content-length");
      return { body: res.body!, size: size === null ? null : Number(size) };
    },

    async remove(key: string) {
      const res = await send("DELETE", key);
      if (!res.ok && res.status !== 404) await fail(res, "Deleting");
      await res.body?.cancel().catch(() => {});
    },
  };
}

export const webdavProvider: BackupTargetProvider = {
  id: "webdav",
  label: "WebDAV (Nextcloud, ownCloud)",
  configFields: [
    {
      name: "preset",
      label: "Server",
      kind: "select",
      required: true,
      options: WEBDAV_PRESETS,
    },
    {
      name: "baseUrl",
      label: "Address",
      kind: "text",
      required: true,
      help: "For Nextcloud and ownCloud, the server's address (https://cloud.example.com). For other servers, the full WebDAV URL.",
    },
    { name: "username", label: "User name", kind: "text", required: true },
    {
      name: "prefix",
      label: "Remote folder",
      kind: "text",
      help: "Backups go in this folder, created if it is missing.",
    },
  ],
  secretFields: [
    {
      name: "password",
      label: "Password or app password",
      kind: "secret",
      required: true,
      help: "Nextcloud and ownCloud: Settings, Security, Devices & sessions, Create new app password.",
    },
  ],
  validate(config) {
    const preset = str(config.preset) || "generic";
    if (!WEBDAV_PRESETS.some((p) => p.value === preset)) {
      return "Choose the server type.";
    }
    let url: URL;
    try {
      url = new URL(str(config.baseUrl));
    } catch {
      return "Enter the server's address as a URL.";
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return "The address must be an https URL.";
    }
    if (url.username || url.password || url.search || url.hash) {
      return "Enter the address without a user name, query or fragment.";
    }
    if (str(config.username).includes(":")) {
      return "The user name cannot contain a colon.";
    }
    return null;
  },
  connect: createWebdavClient,
};
