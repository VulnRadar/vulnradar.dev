/**
 * The one way a backup target makes an HTTP request.
 *
 * A target's address is typed by an admin, and the request carries the
 * instance's database backup and its storage credentials, so it gets the same
 * treatment as a scan: the name is resolved once, every answer is checked, and
 * the socket is pinned to the checked address (lib/scanner/safe-fetch.ts's
 * PinnedDispatcher), so a nameserver cannot answer the check with a public
 * address and the connection with an internal one.
 *
 * A self-hoster's MinIO or Nextcloud often lives on the LAN, so a private,
 * loopback or unique-local address is allowed when the target carries
 * allow_private_network, which only a super admin can switch on (owner
 * decision B3). Link-local and cloud metadata addresses are refused with or
 * without it: nothing a backup is stored on lives there, and they answer with
 * the host's own credentials.
 *
 * Redirects are not followed. A storage API that answers a PUT with a
 * redirect is either misconfigured or pointing the backup somewhere else.
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import {
  isBlockedHostname,
  isPrivateIP,
  pinToResolvedIp,
} from "@/lib/scanner/safe-fetch";
import { BackupTargetError } from "./types";

/** A bodiless call: listing, a probe, a delete. */
const DEFAULT_TIMEOUT_MS = 60_000;
/** Moving a whole backup. Generous because a multi-gigabyte dump is normal. */
export const TRANSFER_TIMEOUT_MS = 4 * 60 * 60 * 1000;

const METADATA_V4 = new Set(["100.100.100.200", "168.63.129.16"]);

function v4RefusedAlways(ip: string): boolean {
  return ip.startsWith("169.254.") || METADATA_V4.has(ip);
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0];
  const dotted = s.match(/^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number);
    s = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...tail].map((g) =>
    parseInt(g, 16),
  );
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

function dottedFrom(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

/**
 * Link-local or a cloud metadata service, in any spelling a resolver can hand
 * back: an IPv6 address that carries an IPv4 one (mapped, compatible,
 * translated, NAT64, 6to4) is checked by the IPv4 it reaches.
 */
export function isAlwaysRefusedAddress(ip: string): boolean {
  if (isIP(ip) === 4) return v4RefusedAlways(ip);
  const g = v6Groups(ip);
  if (!g) return true;
  if (g[0] >= 0xfe80 && g[0] <= 0xfebf) return true;
  // fd00:ec2::254, the AWS instance metadata service over IPv6.
  if (
    g[0] === 0xfd00 &&
    g[1] === 0x0ec2 &&
    g.slice(2, 7).every((x) => x === 0) &&
    g[7] === 0x254
  ) {
    return true;
  }
  const zeros = (from: number, to: number) =>
    g.slice(from, to).every((x) => x === 0);
  const embedded =
    zeros(0, 5) && (g[5] === 0 || g[5] === 0xffff)
      ? dottedFrom(g[6], g[7])
      : zeros(0, 4) && g[4] === 0xffff && g[5] === 0
        ? dottedFrom(g[6], g[7])
        : g[0] === 0x64 && g[1] === 0xff9b
          ? dottedFrom(g[6], g[7])
          : g[0] === 0x2002
            ? dottedFrom(g[1], g[2])
            : null;
  return embedded !== null && v4RefusedAlways(embedded);
}

/**
 * Resolve the host of `url` and decide whether a target may reach it. Returns
 * the address to pin the connection to.
 */
export async function resolveTargetAddress(
  url: string,
  allowPrivateNetwork: boolean,
): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new BackupTargetError("The target's address is not a valid URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new BackupTargetError("The target's address must use https.");
  }
  if (parsed.username || parsed.password) {
    throw new BackupTargetError(
      "Put the user name and password in their own fields, not in the address.",
    );
  }
  const host = parsed.hostname.replace(/^\[(.*)\]$/, "$1");

  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      addresses = [];
    }
    if (addresses.length === 0) {
      throw new BackupTargetError(`${host} does not resolve to an address.`);
    }
  }

  if (addresses.some(isAlwaysRefusedAddress)) {
    throw new BackupTargetError(
      `${host} resolves to a link-local or cloud metadata address, which a backup target can never use.`,
    );
  }
  const internal = addresses.some(isPrivateIP) || isBlockedHostname(host);
  if (internal && !allowPrivateNetwork) {
    throw new BackupTargetError(
      `${host} is on a private network. A super admin can allow private network addresses for this target.`,
    );
  }
  // Plain http would carry a WebDAV password and the backup in the clear, so
  // it is only for a server on the instance's own network.
  if (parsed.protocol === "http:" && !internal) {
    throw new BackupTargetError(
      "Plain http is only allowed for a target on your own network. Use https.",
    );
  }
  return addresses[0];
}

export interface TargetFetchInit extends RequestInit {
  allowPrivateNetwork: boolean;
  timeoutMs?: number;
}

export async function targetFetch(
  url: string,
  { allowPrivateNetwork, timeoutMs, ...init }: TargetFetchInit,
): Promise<Response> {
  const address = await resolveTargetAddress(url, allowPrivateNetwork);
  const pinned = pinToResolvedIp(url, address, {
    ...init,
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });
  const res = await fetch(pinned.url, pinned.init);
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => {});
    throw new BackupTargetError(
      `The target answered with a redirect (${res.status}), which is not followed. Check the address.`,
    );
  }
  return res;
}

/** The first `max` characters of an error body, for a message an admin reads. */
export async function errorText(res: Response, max = 300): Promise<string> {
  const text = await res.text().catch(() => "");
  return text.slice(0, max);
}

function decodeXml(value: string): string {
  return value.replace(
    /&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi,
    (_, e: string) => {
      const named: Record<string, string> = {
        amp: "&",
        lt: "<",
        gt: ">",
        quot: '"',
        apos: "'",
      };
      if (e[0] !== "#") return named[e.toLowerCase()];
      const code =
        e[1] === "x" || e[1] === "X"
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
      // fromCodePoint throws past U+10FFFF, and one bad entity from the
      // remote end must not fail the whole listing.
      return code <= 0x10ffff ? String.fromCodePoint(code) : `&${e};`;
    },
  );
}

/** A remote timestamp as ISO, or null when the remote sent something unreadable. */
export function isoTime(value: string | null): string | null {
  const t = value ? Date.parse(value) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * The elements named `tag` in an XML document, any namespace prefix, as raw
 * inner XML. The storage APIs answer with flat, well-known documents, so this
 * is enough and keeps an XML parser out of the dependencies.
 */
export function xmlElements(xml: string, tag: string): string[] {
  // The closing tag is found with indexOf rather than a lazy [\s\S]*? group:
  // the document comes from the remote end, and a lazy group rescans the rest
  // of it from every opening tag that is never closed.
  const open = new RegExp(`<([A-Za-z][\\w.-]*:)?${tag}(?:\\s[^>]*)?>`, "g");
  const out: string[] = [];
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    // <NextMarker />: empty, and searching on for its closing tag would take
    // in whatever element of the same name comes next.
    if (m[0].endsWith("/>")) {
      out.push("");
      continue;
    }
    const close = xml.indexOf(`</${m[1] ?? ""}${tag}>`, open.lastIndex);
    if (close === -1) break;
    out.push(xml.slice(open.lastIndex, close));
    open.lastIndex = close;
  }
  return out;
}

/** The decoded text of the first `tag` element, or null. */
export function xmlText(xml: string, tag: string): string | null {
  const [inner] = xmlElements(xml, tag);
  return inner === undefined ? null : decodeXml(inner.trim());
}
