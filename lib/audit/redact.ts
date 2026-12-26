/**
 * What an audit row may hold. The audit log is read by every staff member
 * with the audit permission and kept for a year (the staff rows for longer,
 * in the archive), so anything a caller hands the writer passes through here
 * first. The rules are closed: a value the rules do not describe is dropped,
 * never stored "just in case".
 *
 * Shared with lib/database/error-log-capture.ts, which masks the same emails.
 */
import type { AuditFieldSpec } from "./events";
import { redactSecrets } from "@/lib/logging/redact-secrets";

/**
 * Mask an email before it is persisted into admin_audit_log or any other
 * long-retention field. The mask is lossy (a***@example.com) but keeps the
 * domain for audit purposes, so a row no longer holds an old address after
 * the account changed it or was deleted.
 *
 * Callers should prefer passing a user id and looking the current email up
 * separately; this is for a sentence that has to name someone inline.
 */
export function maskEmail(email: string | null | undefined): string {
  if (!email || typeof email !== "string") return "[unknown]";
  const at = email.indexOf("@");
  if (at <= 0) return "[masked]";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const visibleLocal =
    local.length <= 2
      ? local
      : local.slice(0, 1) +
        "*".repeat(Math.max(1, local.length - 2)) +
        local.slice(-1);
  return `${visibleLocal}@${domain}`;
}

/**
 * Replace every email-like substring of `details` with its mask. Catches a
 * caller that built the sentence with a template literal like
 * `Granted admin to ${targetUser.email}` and forgot to mask. The pattern is
 * RFC-5322-lite and conservative: a false positive in an audit sentence is
 * preferable to a real address.
 */
const EMAIL_PATTERN =
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}\b/g;
export function redactEmailsInDetails(
  details: string | null | undefined,
): string | null {
  if (!details) return null;
  return details.replace(EMAIL_PATTERN, (match) => maskEmail(match));
}

/** A key that names a secret is removed whatever the event declares. */
export const SECRET_KEY_PATTERN =
  /pass|secret|token|api[_-]?key|authorization|cookie|signature|otp|totp|hash|bearer|session/i;

const MAX_STRING = 200;
const MAX_LIST = 20;
const MAX_COUNTS_KEYS = 20;
const MAX_COUNTS_KEY_LENGTH = 64;
const MAX_BYTES = 4096;
const UNSERIALISABLE = "[unserialisable]";

// Scheme, then everything up to whitespace or a quote: what a URL in an error
// message or a scan target looks like.
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;

/**
 * A URL keeps only its host. Scan targets are customers' data, and their
 * paths and query strings carry tokens and ids: the host is all an audit row
 * needs to say what was touched.
 */
function hostOnly(text: string): string {
  return text.replace(URL_IN_TEXT, (match) => {
    try {
      return new URL(match).hostname || "[url]";
    } catch {
      return "[url]";
    }
  });
}

interface Flags {
  truncated: boolean;
}

/** The order matters: a connection string's password goes before its URL is cut down. */
export function scrubAuditText(text: string): string {
  return hostOnly(redactEmailsInDetails(redactSecrets(text)) ?? "");
}

function cleanString(
  value: unknown,
  max: number,
  flags: Flags,
): string | undefined {
  let text: string;
  if (typeof value === "string") text = value;
  else if (typeof value === "number" && Number.isFinite(value))
    text = String(value);
  else if (typeof value === "boolean") text = String(value);
  // An Error keeps its name only: messages carry SQL, paths and addresses,
  // and a stack is never stored.
  else if (value instanceof Error) return value.name;
  else if (value === null || value === undefined) return undefined;
  else return UNSERIALISABLE;
  const limit = Math.min(max, MAX_STRING);
  const out = scrubAuditText(text);
  if (out.length > limit) {
    flags.truncated = true;
    return out.slice(0, limit);
  }
  return out;
}

function cleanNumber(value: unknown): number | string | undefined {
  if (value === null || value === undefined) return undefined;
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : UNSERIALISABLE;
}

function cleanValue(
  spec: AuditFieldSpec,
  value: unknown,
  flags: Flags,
): unknown {
  switch (spec.type) {
    case "string": {
      const text = cleanString(value, spec.max, flags);
      // A host field handed a URL without its scheme still keeps the host only.
      return spec.as === "host" && text ? text.split(/[/?#\s]/)[0] : text;
    }
    case "number":
      return cleanNumber(value);
    case "boolean":
      if (value === null || value === undefined) return undefined;
      return typeof value === "boolean" ? value : UNSERIALISABLE;
    case "list": {
      if (value === null || value === undefined) return undefined;
      if (!Array.isArray(value)) return UNSERIALISABLE;
      const limit = Math.min(spec.max, MAX_LIST);
      if (value.length > limit) flags.truncated = true;
      return value
        .slice(0, limit)
        .map((item) =>
          spec.of === "number"
            ? cleanNumber(item)
            : cleanString(item, MAX_STRING, flags),
        )
        .filter((item) => item !== undefined);
    }
    case "counts": {
      if (value === null || value === undefined) return undefined;
      if (typeof value !== "object" || Array.isArray(value))
        return UNSERIALISABLE;
      const out: Record<string, number> = {};
      const entries = Object.entries(value as Record<string, unknown>);
      if (entries.length > MAX_COUNTS_KEYS) flags.truncated = true;
      for (const [key, count] of entries.slice(0, MAX_COUNTS_KEYS)) {
        if (SECRET_KEY_PATTERN.test(key)) continue;
        // A nested object is one level too deep: only the flat counts stay.
        if (typeof count !== "number" || !Number.isFinite(count)) continue;
        out[scrubAuditText(key).slice(0, MAX_COUNTS_KEY_LENGTH)] = count;
      }
      return out;
    }
  }
}

/** Thrown in development and tests for a key the event does not declare. */
export class UndeclaredAuditFieldError extends Error {
  constructor(key: string) {
    super(`Audit metadata key "${key}" is not declared by this event.`);
    this.name = "UndeclaredAuditFieldError";
  }
}

/**
 * The metadata a row stores: only the declared keys, each value coerced to
 * its declared type and scrubbed, within the size limits. Never throws for a
 * value; `strict` throws for an undeclared key, which is a caller's bug and
 * only worth stopping in development and tests. Over a limit sets
 * `_truncated`; dropped keys are counted in `_dropped`. Null when nothing is
 * left.
 */
export function sanitiseAuditMetadata(
  fields: Readonly<Record<string, AuditFieldSpec>> | undefined,
  input: unknown,
  options: { strict?: boolean } = {},
): Record<string, unknown> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const flags: Flags = { truncated: false };
  const out: Record<string, unknown> = {};
  let dropped = 0;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (SECRET_KEY_PATTERN.test(key)) {
      dropped += 1;
      continue;
    }
    const spec =
      fields && Object.prototype.hasOwnProperty.call(fields, key)
        ? fields[key]
        : null;
    if (!spec) {
      if (options.strict) throw new UndeclaredAuditFieldError(key);
      dropped += 1;
      continue;
    }
    const clean = cleanValue(spec, value, flags);
    if (clean !== undefined) out[key] = clean;
  }
  if (dropped > 0) out._dropped = dropped;
  return capSize(out, flags);
}

/** Drops keys from the end until the serialised object fits. */
function capSize(
  out: Record<string, unknown>,
  flags: Flags,
): Record<string, unknown> | null {
  const keys = Object.keys(out);
  while (
    keys.length > 0 &&
    new TextEncoder().encode(JSON.stringify({ ...out, _truncated: true }))
      .length > MAX_BYTES
  ) {
    delete out[keys.pop() as string];
    flags.truncated = true;
  }
  if (flags.truncated) out._truncated = true;
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Fill a registry sentence from the stored metadata. A placeholder with no
 * value reads "unknown" rather than "undefined"; a list reads as its items.
 */
export function renderAuditSentence(
  sentence: string,
  metadata: Record<string, unknown> | null,
  words = { none: "none", unknown: "unknown" },
): string {
  return sentence.replace(/\{(\w+)\}/g, (_m, key: string) => {
    const value = metadata?.[key];
    if (Array.isArray(value))
      return value.length ? value.join(", ") : words.none;
    if (value === undefined || value === null || typeof value === "object")
      return words.unknown;
    return String(value);
  });
}
