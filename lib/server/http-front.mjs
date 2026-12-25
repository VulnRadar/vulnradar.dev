/**
 * What server.mjs and the bundled app have to agree on.
 *
 * Plain JavaScript with no path aliases, because server.mjs runs under bare
 * node before Next is loaded, and there is no compiler in front of it. The IP
 * helpers live here for the same reason: lib/api/request-utils.ts imports them
 * too, so the code that decides a peer is trusted and the code that reads the
 * header it leaves behind cannot parse an address differently.
 */
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";

/**
 * @param {string} ip
 * @returns {number | null}
 */
export function ipv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let acc = 0;
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    acc = acc * 256 + n;
  }
  return acc;
}

/**
 * @param {string} ip
 * @returns {bigint | null}
 */
export function ipv6ToBigInt(ip) {
  // Expand :: shorthand.
  const doubleColonIdx = ip.indexOf("::");
  let head;
  let tail;
  if (doubleColonIdx === -1) {
    head = ip.split(":");
    tail = [];
  } else {
    head = ip.slice(0, doubleColonIdx).split(":");
    tail = ip.slice(doubleColonIdx + 2).split(":");
    if (head.length === 1 && head[0] === "") head = [];
    if (tail.length === 1 && tail[0] === "") tail = [];
  }
  if (head.length + tail.length > 8) return null;
  const fillCount = 8 - (head.length + tail.length);
  const groups = [
    ...head,
    ...Array.from({ length: fillCount }, () => "0"),
    ...tail,
  ];
  if (groups.length !== 8) return null;
  let acc = BigInt(0);
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    acc = (acc << BigInt(16)) | BigInt(parseInt(g, 16));
  }
  return acc;
}

/**
 * @param {string} ip
 * @param {string} base
 * @param {number} prefix
 * @param {4 | 6} version
 * @returns {boolean}
 */
function ipInCidr(ip, base, prefix, version) {
  if (prefix === 0) return true;
  if (version === 4) {
    const ipN = ipv4ToInt(ip);
    const baseN = ipv4ToInt(base);
    if (ipN === null || baseN === null) return false;
    const mask = prefix === 32 ? -1 : (0xffffffff << (32 - prefix)) >>> 0;
    return (ipN & mask) === (baseN & mask);
  }
  const ipB = ipv6ToBigInt(ip);
  const baseB = ipv6ToBigInt(base);
  if (ipB === null || baseB === null) return false;
  const shift = BigInt(128 - prefix);
  return ipB >> shift === baseB >> shift;
}

/**
 * Returns true if `ip` falls within any of the comma-separated CIDR ranges
 * listed in `cidrList` (e.g. "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16").
 *
 * Used to walk `x-forwarded-for` from the right and skip trusted hops when
 * TRUSTED_PROXY_CIDR is configured, and by the front server to decide whether
 * a connection's peer may set that header at all. An entry that does not parse
 * matches nothing, so a typo trusts less rather than more.
 *
 * @param {string} ip
 * @param {string} cidrList
 * @returns {boolean}
 */
export function ipInCidrList(ip, cidrList) {
  const version = isIP(ip);
  if (version !== 4 && version !== 6) return false;

  const cidrs = cidrList
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  for (const cidr of cidrs) {
    const [base, prefixStr] = cidr.split("/");
    if (!base || !prefixStr) continue;
    if (isIP(base) !== version) continue;
    const prefix = Number(prefixStr);
    if (
      !Number.isInteger(prefix) ||
      prefix < 0 ||
      prefix > (version === 4 ? 32 : 128)
    ) {
      continue;
    }
    if (ipInCidr(ip, base, prefix, version)) return true;
  }
  return false;
}

/**
 * Normalize a raw address string into a canonical IP, or null if it is not a
 * valid IP. Proxies and runtimes hand us addresses that are "an IP with
 * extra": an appended `:port`, IPv6 wrapped in `[brackets]`, or an
 * IPv4-mapped IPv6 (`::ffff:a.b.c.d`), and occasionally something that is not
 * an IP at all. Anything that persists or displays the client IP (session and
 * device rows, API-key last-seen IP) must never store one of those, so this
 * strips the wrapping and validates with `isIP` before returning.
 *
 * A syntactically valid IP, including a compressed IPv6 like `2001:db8::1`, is
 * returned unchanged: there is nothing to fix about a real address.
 *
 * @param {string} raw
 * @returns {string | null}
 */
export function normalizeIp(raw) {
  let s = raw.trim();
  if (!s) return null;

  if (s.startsWith("[")) {
    // Bracketed IPv6, optionally with a :port after the closing bracket.
    const end = s.indexOf("]");
    if (end === -1) return null;
    s = s.slice(1, end);
  } else if (s.split(":").length === 2) {
    // Exactly one colon means an IPv4 host with a :port. Unbracketed IPv6
    // always has more than one colon, so this never truncates an IPv6.
    const [host, port] = s.split(":");
    if (isIP(host) === 4 && /^\d+$/.test(port)) s = host;
  }

  // IPv4-mapped IPv6 (::ffff:a.b.c.d) -> the plain IPv4 it carries.
  if (s.toLowerCase().startsWith("::ffff:") && isIP(s.slice(7)) === 4) {
    s = s.slice(7);
  }

  return isIP(s) ? s : null;
}

/**
 * Believed whatever TRUSTED_PROXY_CIDR says, because a loopback peer can only
 * be a process on this machine. That variable predates the front server and
 * listed the hops to skip inside the header, and a same-host proxy's address
 * is never one of those: the documented example value leaves loopback out, so
 * requiring it here would have turned every visitor of such an install into
 * 127.0.0.1 and one rate-limit bucket.
 */
const LOOPBACK_CIDR = "127.0.0.0/8,::1/128";

/**
 * Who may set X-Forwarded-For when the operator has not said: the machine
 * itself, and the two ranges Docker hands bridge networks from by default. A
 * reverse proxy on the docker host reaches the container from its bridge
 * gateway, so without those a compose install behind nginx would see every
 * visitor as the gateway address and put them all in one rate-limit bucket.
 */
export const DEFAULT_TRUSTED_PROXY_CIDR = `${LOOPBACK_CIDR},172.16.0.0/12,192.168.0.0/16`;

/**
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @returns {string}
 */
export function trustedProxyCidr(env) {
  return env.TRUSTED_PROXY_CIDR?.trim() || DEFAULT_TRUSTED_PROXY_CIDR;
}

/**
 * Make the client-address headers true before Next sees them.
 *
 * Next only fills in X-Forwarded-For when it is absent, so a value the client
 * sent reached getClientIp intact, and on any deployment with no appending
 * proxy one header chose the address that rate limits, session binding and
 * audit rows recorded. Only the socket knows who actually connected.
 *
 * A trusted peer's header is left exactly as it arrived: that proxy has
 * already appended the real client, and getClientIp reads from the right.
 *
 * @param {import("node:http").IncomingMessage} req
 * @param {string} cidrList
 * @returns {void}
 */
export function enforceForwardedFor(req, cidrList) {
  const peer = normalizeIp(req.socket.remoteAddress ?? "");
  if (peer && ipInCidrList(peer, `${LOOPBACK_CIDR},${cidrList}`)) return;

  delete req.headers["x-real-ip"];
  delete req.headers["cf-connecting-ip"];
  if (peer) req.headers["x-forwarded-for"] = peer;
  else delete req.headers["x-forwarded-for"];
}

/**
 * What the operator is told when a peer enforceForwardedFor does not trust
 * sends a client-address header. Kept on globalThis so server.mjs, which fills
 * it in, and the admin health route in the Next bundle see one copy.
 */
export const FORWARDING_PEERS_SLOT = Symbol.for("vulnradar.forwardingPeers");

/** How many peers are remembered, and how many ever get a log line. */
const MAX_FORWARDING_PEERS = 8;
const MAX_FORWARDING_PEER_LOGS = 3;

/**
 * Requests a peer sends before the health view mentions it. A proxy passes
 * this in one page load; one stray outside request used to be enough.
 */
const FORWARDING_PEER_MIN_REQUESTS = 20;

const FORWARDING_HEADERS = ["x-forwarded-for", "x-real-ip", "cf-connecting-ip"];

/**
 * @typedef {object} ForwardingPeers
 * @property {boolean} trustedProxySeen a trusted peer has delivered the header
 * @property {number} untrustedRequests every request from an untrusted peer
 * @property {string[]} logged
 * @property {Map<string, number>} peers untrusted senders, with their requests
 */

/** @returns {ForwardingPeers} */
function forwardingPeers() {
  return (globalThis[FORWARDING_PEERS_SLOT] ??= {
    trustedProxySeen: false,
    untrustedRequests: 0,
    logged: [],
    peers: new Map(),
  });
}

/**
 * The one message for the log and the panel. The address is the socket's, so
 * it cannot be forged, but it can be a stranger's: anyone who reaches the port
 * can send the header to get their own address in here. So the line to paste is
 * offered only while no trusted proxy is delivering, and it always comes with
 * the check to make first. The header's content is never repeated.
 *
 * @param {string} peer
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @returns {string}
 */
function forwardingPeerMessage(peer, env) {
  if (forwardingPeers().trustedProxySeen) {
    return `${peer} sent a client-address header (X-Forwarded-For or similar) and it was ignored. Your trusted proxy is already delivering visitors' addresses, so this is most likely someone connecting straight to the app. Leave TRUSTED_PROXY_CIDR alone unless ${peer} is a second proxy of your own, and close the app's port to everything but the proxy.`;
  }
  // The variable replaces the list, so what is already in it has to stay.
  const current = env.TRUSTED_PROXY_CIDR?.trim();
  const entry = `${peer}/${isIP(peer) === 6 ? 128 : 32}`;
  return `${peer} sends a client-address header (X-Forwarded-For or similar) and it is ignored, because that address is not a trusted proxy. If ${peer} is your own reverse proxy, which is often this server's own public address, every visitor is being counted as that one address for rate limits and the audit log: set TRUSTED_PROXY_CIDR=${current ? `${current},` : ""}${entry} and restart. Check it against your own server's address first. If you do not recognise it, change nothing: anyone who can reach the app can send this header, and trusting their address would let them choose the one the app records.`;
}

/**
 * Remember who sends a client-address header without being trusted to, and say
 * so once per peer. Without this an install behind a proxy on an unlisted
 * address put every visitor in one rate-limit bucket and logged nothing.
 *
 * @param {import("node:http").IncomingMessage} req
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @returns {void}
 */
export function noteForwardingPeer(req, env) {
  const peer = normalizeIp(req.socket.remoteAddress ?? "");
  if (!peer) return;
  const state = forwardingPeers();
  const sentHeader = FORWARDING_HEADERS.some((h) => req.headers[h]);
  if (ipInCidrList(peer, `${LOOPBACK_CIDR},${trustedProxyCidr(env)}`)) {
    if (sentHeader) state.trustedProxySeen = true;
    return;
  }
  state.untrustedRequests += 1;
  if (!sentHeader) return;

  const { peers, logged } = state;
  if (!peers.has(peer) && peers.size >= MAX_FORWARDING_PEERS) {
    // The quietest one goes, so a flood of new addresses cannot push out the
    // peer that carries the traffic, which is what a proxy looks like.
    const [quietest] = [...peers].sort((a, b) => a[1] - b[1])[0];
    peers.delete(quietest);
  }
  peers.set(peer, (peers.get(peer) ?? 0) + 1);
  if (logged.length < MAX_FORWARDING_PEER_LOGS && !logged.includes(peer)) {
    logged.push(peer);
    console.warn(forwardingPeerMessage(peer, env));
  }
}

/**
 * The same message for the admin health view, about the busiest such peer, or
 * null when none has sent enough to be a proxy, or a trusted proxy is
 * delivering: then the rest are strangers at the port, and nothing about the
 * configuration is wrong.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @returns {string | null}
 */
export function untrustedProxyWarning(env) {
  const { peers, trustedProxySeen, untrustedRequests } = forwardingPeers();
  if (peers.size === 0 || trustedProxySeen) return null;
  const [peer, count] = [...peers].sort((a, b) => b[1] - a[1])[0];
  if (count < FORWARDING_PEER_MIN_REQUESTS) return null;
  const seen = `It sent ${count} of the ${untrustedRequests} requests that came from an untrusted address since the app started; your own proxy would send nearly all of them.`;
  const crowd =
    peers.size > 1
      ? " Other addresses sent one too, which is what visitors reaching the app without a proxy look like."
      : "";
  return `${forwardingPeerMessage(peer, env)} ${seen}${crowd}`;
}

/**
 * lib/api/request-limits.ts holds the real one; this file cannot import
 * TypeScript, so it keeps a copy that tests/lib/server pins equal to it.
 */
export const MAX_REQUEST_BODY_BYTES = 1 * 1024 * 1024;

/**
 * How long a refused connection stays open, draining and dropping what the
 * client is still sending, before it is destroyed. Closing a socket with
 * unread data in it sends a reset, and a reset can reach the client before
 * it has read the 413, which would then never be seen.
 */
const REFUSED_LINGER_MS = 2000;

/**
 * The path Next will route, resolved the way it resolves one: dot segments,
 * backslashes and the absolute form are the URL parser's, and the decode is
 * there because the middleware treats /%61pi/... as /api/....
 *
 * One escape at a time rather than decodeURIComponent over the whole path,
 * because that is how the middleware unescapes the prefix: a malformed escape
 * further along (/%61pi/v3/x/%zz) makes a whole-path decode throw and see a
 * page, while the middleware still judges, and can rewrite, an API path. Only
 * the ASCII prefix is compared, so decoding each byte on its own is enough.
 *
 * @param {string | undefined} url
 * @returns {boolean}
 */
function isApiRequest(url) {
  let pathname;
  try {
    pathname = new URL(url ?? "/", "http://front.invalid").pathname;
  } catch {
    return false;
  }
  const unescaped = pathname.replace(/%([0-9A-Fa-f]{2})/g, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  return unescaped === "/api" || unescaped.startsWith("/api/");
}

/**
 * @param {import("node:net").Socket} socket
 * @returns {void}
 */
function answerPayloadTooLarge(socket) {
  const requestId = randomUUID();
  const body = JSON.stringify({
    error: `Request body exceeds the ${MAX_REQUEST_BODY_BYTES} byte limit.`,
    code: "PAYLOAD_TOO_LARGE",
    requestId,
  });
  // Written to the socket rather than through the ServerResponse, which stays
  // untouched for the handler that holds it. Once the socket is gone its
  // writes are dropped, where writing to a response someone else had already
  // ended would throw inside Next's error path.
  socket.end(
    [
      "HTTP/1.1 413 Payload Too Large",
      "Content-Type: application/json; charset=utf-8",
      `Content-Length: ${Buffer.byteLength(body)}`,
      "Cache-Control: no-store",
      "X-Content-Type-Options: nosniff",
      `X-Request-Id: ${requestId}`,
      "Connection: close",
      "",
      body,
    ].join("\r\n"),
  );
}

/**
 * Refuse an API request body once it passes MAX_REQUEST_BODY_BYTES.
 *
 * Middleware refuses by the declared Content-Length, which a chunked upload
 * does not send, and a route that calls request.json() itself buffers
 * whatever arrives. This is the only code that sees every body byte, so it
 * counts them as the parser hands them to the request stream and leaves the
 * stream itself to the handler: the counted bytes are pushed through
 * unchanged, and past the cap nothing more is pushed, so the handler never
 * sees an end and cannot act on a truncated body.
 *
 * A declared length is left to the middleware: Node holds a body to its
 * Content-Length exactly, so one that passed that check cannot grow past it.
 * Not when Transfer-Encoding came with it, though. The strict parser refuses
 * that pair, but the lenient one (--insecure-http-parser) reads the body as
 * chunked, and the length the middleware judged is whatever the client wrote.
 *
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 * @returns {void}
 */
export function capRequestBody(req, res) {
  if (
    req.headers["content-length"] !== undefined &&
    req.headers["transfer-encoding"] === undefined
  ) {
    return;
  }
  if (!isApiRequest(req.url)) return;

  const push = req.push;
  let received = 0;
  let refused = false;
  /**
   * @param {Buffer | string | null} chunk
   * @param {BufferEncoding} [encoding]
   * @returns {boolean}
   */
  req.push = function (chunk, encoding) {
    // Dropped, but true, so the socket keeps draining until it closes.
    if (refused) return true;
    if (chunk !== null) {
      received +=
        typeof chunk === "string"
          ? Buffer.byteLength(chunk, encoding)
          : chunk.length;
      if (received > MAX_REQUEST_BODY_BYTES) {
        refused = true;
        refuseBody(req.socket, res.headersSent);
        return true;
      }
    }
    return push.call(this, chunk, encoding);
  };
}

/**
 * Marks a socket this file has already answered on and is letting drain
 * before it destroys it. Kept on the socket rather than in a module-level
 * set, so no process-wide state lives in this module
 * (tests/repo/no-module-singletons.test.ts).
 */
const LINGERING = Symbol("vulnradar.front.lingering");

/**
 * @param {import("node:net").Socket} socket
 * @returns {void}
 */
function lingerThenDestroy(socket) {
  socket[LINGERING] = true;
  const linger = setTimeout(() => socket.destroy(), REFUSED_LINGER_MS);
  linger.unref();
  socket.once("close", () => clearTimeout(linger));
}

/**
 * @param {import("node:net").Socket} socket
 * @param {boolean} answerStarted
 * @returns {void}
 */
function refuseBody(socket, answerStarted) {
  // The path guard's 404 went out before the body was read. It stands, and
  // the rest of the body is dropped until its linger ends.
  if (socket[LINGERING] === true) return;
  // Half an answer cannot be turned into a 413, so the connection goes.
  if (answerStarted || !socket.writable) {
    socket.destroy();
    return;
  }
  answerPayloadTooLarge(socket);
  lingerThenDestroy(socket);
}

/**
 * The security headers middleware.ts sends on every response, minus its page
 * CSP, which allows the scripts, styles and frames a page needs and a
 * plain-text 404 needs none of. tests/lib/server/http-front-paths.test.ts
 * compares each value with what the middleware sends.
 */
const NOT_FOUND_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()",
  "X-Permitted-Cross-Domain-Policies": "none",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "unsafe-none",
  "X-DNS-Prefetch-Control": "off",
  "Origin-Agent-Cluster": "?1",
};

const HSTS = "max-age=63072000; includeSubDomains; preload";

/**
 * What Next serves under /_next in a production build of this app, read from
 * next 16.4.6's server/lib/router-utils/filesystem.js (getItem): the build's
 * static folder under /_next/static, and the image optimizer at exactly
 * /_next/image. Both are compared undecoded there, so they are here. The rest
 * of /_next is not served in production: /_next/data/<buildId> answers only for
 * pages-router pages with getStaticProps or getServerSideProps, which this app
 * has none of, and HMR, /_next/mcp and /_next/development/* exist in `next dev`
 * alone. With no basePath or assetPrefix in next.config.mjs, the prefix is the
 * bare /_next.
 *
 * No file name ends in a slash, and none has an empty segment or a backslash.
 * Next answers those spellings with its own 308 before middleware, which
 * sends no headers at all (router-utils/resolve-routes.js: the repeated-slash
 * check on the raw path, and the trailing-slash redirect, whose result has no
 * resHeaders), so under /_next/static they are refused here too.
 *
 * @param {string} pathname
 * @param {string} rawPath the request target before its query, as Next tests it
 * @returns {boolean}
 */
function isNextFile(pathname, rawPath) {
  if (pathname.endsWith("/") || /\\|\/\//.test(rawPath)) return false;
  return pathname.startsWith("/_next/static/") || pathname === "/_next/image";
}

/**
 * @param {string} pathname
 * @returns {boolean}
 */
function isUnderNext(pathname) {
  return pathname === "/_next" || pathname.startsWith("/_next/");
}

/**
 * The path Next routes, parsed the way its parseUrl does
 * (shared/lib/router/utils/parse-url.js), so dot segments and backslashes
 * resolve as they will for Next. Null when that parse fails.
 *
 * @param {string | undefined} url
 * @returns {string | null}
 */
function routedPathname(url) {
  const raw = url ?? "/";
  try {
    return raw.startsWith("/")
      ? new URL(`http://front.invalid${raw}`).pathname
      : new URL(raw).pathname;
  } catch {
    return null;
  }
}

/**
 * Whether the request is for a path Next would answer before middleware runs,
 * and so without any of its headers: a path that does not decode got Next's
 * bare 500, and a /_next address that is not one of its files got Next's
 * trailing-slash 308 or the middleware's own redirect.
 *
 * A malformed escape in the query is Next's to handle, and an encoded slash or
 * dot segment decodes fine, so those keep the answer the middleware gives them.
 *
 * @param {string | undefined} url
 * @returns {boolean}
 */
export function isUnservablePath(url) {
  const pathname = routedPathname(url);
  if (pathname === null) return true;
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  // The decoded spelling counts too: /%5Fnext/x is under /_next for anyone
  // reading it, and Next would not serve it as one of its files either.
  return (
    (isUnderNext(pathname) || isUnderNext(decoded)) &&
    !isNextFile(pathname, (url ?? "/").split("?", 1)[0])
  );
}

/**
 * Answer an unservable path with a 404 that carries the security headers.
 * The path is never logged: reset tokens and OAuth codes travel in URLs.
 *
 * Written to the socket and the connection closed after a linger, as the 413
 * is, rather than through the ServerResponse. Node closes a connection whose
 * response ended before its request body was read, at once, and closing on
 * unread bytes sends a reset that can reach the client before the 404 does.
 *
 * @param {import("node:http").IncomingMessage} req
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @returns {boolean} true when it answered and Next must not see the request
 */
export function refuseUnservablePath(req, env) {
  if (!isUnservablePath(req.url)) return false;
  const body = "Not Found";
  const headers = {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(body)),
    "Cache-Control": "no-store",
    ...NOT_FOUND_HEADERS,
    // Left off with plain HTTP on purpose, as the middleware leaves it off.
    ...(env.ALLOW_INSECURE_HTTP === "1"
      ? {}
      : { "Strict-Transport-Security": HSTS }),
    Connection: "close",
  };
  req.resume();
  req.socket.end(
    [
      "HTTP/1.1 404 Not Found",
      ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
      "",
      req.method === "HEAD" ? "" : body,
    ].join("\r\n"),
  );
  lingerThenDestroy(req.socket);
  return true;
}

/**
 * @param {string | undefined} host
 * @returns {boolean}
 */
function isLoopbackHost(host) {
  if (!host) return false;
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return (
    h === "localhost" || h === "::1" || (isIP(h) === 4 && h.startsWith("127."))
  );
}

/**
 * @param {string | undefined} host
 * @returns {boolean}
 */
function isWildcardHost(host) {
  const h = host?.trim();
  return h === "0.0.0.0" || h === "::" || h === "[::]";
}

/**
 * The line to log when clients can probably reach this process with no proxy
 * in front of it, or null. The default trust list covers the Docker bridge,
 * and a published port can present an outside client as the bridge gateway, so
 * on such a deployment X-Forwarded-For may still be the client's to choose.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @returns {string | null}
 */
export function proxyTrustWarning(env) {
  if (env.TRUSTED_PROXY_CIDR?.trim()) return null;
  const trigger = isWildcardHost(env.HOST_BIND)
    ? `HOST_BIND=${env.HOST_BIND?.trim()}`
    : env.ALLOW_INSECURE_HTTP === "1" && !isLoopbackHost(env.HOST_BIND)
      ? "ALLOW_INSECURE_HTTP=1"
      : null;
  if (!trigger) return null;
  return `${trigger} is set and TRUSTED_PROXY_CIDR is not. Loopback and Docker bridge peers are trusted by default, and a published port can make an outside client look like one, so X-Forwarded-For may be forged and rate limits, session binding and audit IPs may record the wrong address. Set TRUSTED_PROXY_CIDR to your proxy's range.`;
}

/**
 * Whether this is the compose quick start: the port is published on loopback
 * and the configured URL is plain HTTP on loopback. Compose cannot express
 * that (its interpolation has no comparison), so it passes HOST_BIND in and
 * server.mjs sets ALLOW_INSECURE_HTTP=1 before Next loads.
 *
 * Both halves are needed. A loopback bind alone is also the documented
 * production shape, nginx terminating TLS on the host, and plain HTTP there
 * would take the Secure flag off every session cookie and stop sending HSTS.
 * Without this the quick start 301s every browser to an https://localhost that
 * nothing is listening on.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @returns {boolean}
 */
export function localPlainHttpApplies(env) {
  if (env.ALLOW_INSECURE_HTTP) return false;
  if (!isLoopbackHost(env.HOST_BIND)) return false;
  try {
    const url = new URL(env.APP_URL || env.NEXT_PUBLIC_APP_URL || "");
    return url.protocol === "http:" && isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Where server.mjs leaves its http.Server for the shutdown sequence, which
 * runs inside the Next bundle and so cannot import anything from server.mjs.
 * Symbol.for because the two sides are separate module graphs in one realm.
 */
export const HTTP_SERVER_SLOT = Symbol.for("vulnradar.httpServer");

const LOCALE_VARY = ["Cookie", "Accept-Language"];

/**
 * A page's <html lang> and copy follow the vr_locale cookie and
 * Accept-Language, so a shared cache must key on both. Middleware cannot say
 * so: Next's app-page runtime replaces Vary with its own router list right
 * before rendering. That list (it always names rsc, and Next also puts it on
 * route handlers, which is harmless) is how an app response is told apart
 * here, and the two names are added as the head is written.
 */
export function varyPagesByLocale(res) {
  const writeHead = res.writeHead;
  res.writeHead = function (...args) {
    const vary = String(this.getHeader("vary") ?? "");
    const names = vary
      .toLowerCase()
      .split(",")
      .map((s) => s.trim());
    if (names.includes("rsc")) {
      const missing = LOCALE_VARY.filter(
        (n) => !names.includes(n.toLowerCase()),
      );
      if (missing.length > 0)
        this.setHeader("Vary", [vary, ...missing].join(", "));
    }
    return writeHead.apply(this, args);
  };
}

/**
 * An API response that says nothing about caching is sent with
 * Cache-Control: no-store, so a shared proxy or the browser's back/forward
 * cache never keeps account data from /auth/me, /auth/sessions or /billing.
 * A route that sets its own value keeps it: the badge, avatar, OpenAPI and
 * health responses are cacheable on purpose. This cannot live in middleware,
 * whose headers win over the handler's, so it would have overwritten those;
 * here the handler's headers are already on the response as the head is
 * written. Headers passed to writeHead itself still take precedence.
 */
export function noStoreApiByDefault(req, res) {
  const path = String(req.url ?? "").split("?")[0];
  if (path !== "/api" && !path.startsWith("/api/")) return;
  const writeHead = res.writeHead;
  res.writeHead = function (...args) {
    if (!this.hasHeader("cache-control")) {
      this.setHeader("Cache-Control", "no-store");
    }
    return writeHead.apply(this, args);
  };
}
