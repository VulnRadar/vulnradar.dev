/**
 * AWS Signature Version 4 for the S3 operations off-site backups need, on
 * node:crypto rather than the AWS SDK (owner decision B4): four operations do
 * not justify the dozens of packages @aws-sdk/client-s3 adds to the lockfile
 * and to npm audit. The algorithm is the one in the AWS General Reference,
 * "Create a signed AWS API request", and tests/lib/backup/targets/sigv4.test.ts
 * holds it to AWS's published examples.
 *
 * The signer builds the URL it signed and hands it back, so the path and
 * query on the wire are byte for byte the canonical ones. Signing a URL the
 * WHATWG parser had normalised would not be: it leaves "$" and "'" unencoded
 * where SigV4 encodes them, and the signature would then cover a different
 * path than the one sent.
 */

import { createHash, createHmac } from "node:crypto";

export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface SigV4Request {
  method: string;
  /** Scheme, host and port only, for example https://bucket.s3.us-east-1.amazonaws.com */
  origin: string;
  /** The path as plain text ("/folder/a file.gz"); the signer encodes it. */
  path: string;
  query?: readonly (readonly [string, string])[];
  /** Headers to send and sign. Host is added from the origin. */
  headers?: Record<string, string>;
  /** Hex SHA-256 of the body, or UNSIGNED-PAYLOAD. */
  payloadHash: string;
}

export interface SigV4Scope {
  region: string;
  service: string;
  date?: Date;
}

/** Hex SHA-256 of an empty body, which every bodiless S3 request signs. */
export const EMPTY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** RFC 3986 encoding as SigV4 defines it: everything but A-Z a-z 0-9 - _ . ~ */
export function uriEncode(value: string, encodeSlash = true): string {
  const encoded = encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return encodeSlash ? encoded : encoded.replace(/%2F/g, "/");
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

/** 20130524T000000Z */
export function amzDate(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

export function canonicalQuery(
  query: readonly (readonly [string, string])[] = [],
): string {
  return query
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([ak, av], [bk, bv]) =>
      ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0,
    )
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
}

/**
 * Sign a request. Returns the URL to fetch and the headers to send with it
 * (the caller's, plus x-amz-date and Authorization; Host is left to fetch,
 * which sends the same value the signature covers).
 */
export function signV4(
  req: SigV4Request,
  creds: SigV4Credentials,
  scope: SigV4Scope,
): { url: string; headers: Record<string, string> } {
  const stamp = amzDate(scope.date ?? new Date());
  const day = stamp.slice(0, 8);
  const host = new URL(req.origin).host;

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers ?? {})) {
    headers[name.toLowerCase()] = value;
  }
  headers["x-amz-date"] ??= stamp;

  const signing: Record<string, string> = { ...headers, host };
  const names = Object.keys(signing).sort();
  const canonicalHeaders = names
    .map((n) => `${n}:${signing[n].trim().replace(/\s+/g, " ")}\n`)
    .join("");
  const signedHeaders = names.join(";");

  const path = uriEncode(req.path || "/", false);
  const query = canonicalQuery(req.query);
  const canonicalRequest = [
    req.method.toUpperCase(),
    path,
    query,
    canonicalHeaders,
    signedHeaders,
    req.payloadHash,
  ].join("\n");

  const credentialScope = `${day}/${scope.region}/${scope.service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    headers["x-amz-date"],
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${creds.secretAccessKey}`, day);
  const kRegion = hmac(kDate, scope.region);
  const kService = hmac(kRegion, scope.service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url: `${req.origin.replace(/\/$/, "")}${path}${query ? `?${query}` : ""}`,
    headers,
  };
}
