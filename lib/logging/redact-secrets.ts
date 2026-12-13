/**
 * The secret shapes scrubbed from text that lands in an admin-readable table:
 * captured console.error output (lib/database/error-log-capture.ts) and audit
 * metadata (lib/audit/redact.ts). One list, so a pattern added for one of
 * them protects both.
 *
 * Order matters: bearer/basic auth headers before generic key patterns, so
 * "Authorization: Bearer sk_live_..." reads as one redaction rather than the
 * sk_ pattern firing inside the header's (harmless either way).
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  // This app's own API keys (lib/api/api-keys.ts) and Stripe's (all of
  // sk_/pk_/rk_ live+test, plus webhook signing secrets).
  /\bvr_live_[A-Za-z0-9]{8,}/g,
  /\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}/g,
  /\bwhsec_[A-Za-z0-9]{8,}/g,
  // A JWT-shaped token (three base64url segments) -- broad, but a stack
  // trace or error message containing three dot-joined base64url chunks
  // is far more likely to be a token than prose.
  /\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];

// A Postgres/generic connection string's embedded password, kept apart from
// SECRET_PATTERNS because it replaces only the password (group 2) and keeps
// the scheme, user and host around it (postgres://user:[redacted]@host),
// which is what makes a connection error debuggable.
const CONNECTION_STRING_PASSWORD = /(:\/\/[^:/\s@]+:)([^@\s]+)(@)/g;

export function redactSecrets(text: string): string {
  let out = text.replace(
    CONNECTION_STRING_PASSWORD,
    (_m, prefix: string, _password: string, at: string) =>
      `${prefix}[redacted]${at}`,
  );
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, "[redacted]");
  }
  return out;
}
