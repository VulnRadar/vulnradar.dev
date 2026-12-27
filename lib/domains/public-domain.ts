import type { StoredDomain } from "./domain-service";
import {
  verificationRecordName,
  verificationRecordValue,
} from "./verification";

const iso = (value: Date | string | null) =>
  value === null ? null : new Date(value).toISOString();

/** A domain as API v4 answers it: named keys only, never a teammate's id. */
export function publicDomain(
  row: StoredDomain & { usableForScanning: boolean },
  caller: { userId: number; impersonated: boolean },
) {
  const owned = row.user_id === caller.userId;
  return {
    id: row.id,
    domain: row.domain,
    status: row.status,
    owned,
    usableForScanning: row.usableForScanning,
    verificationRecordName: verificationRecordName(row.domain),
    // Its owner's to publish, and to keep published: the record is re-checked
    // and the token file is read on every active scan. Not a teammate's, not
    // staff's impersonating them.
    verificationRecordValue:
      owned && !caller.impersonated
        ? verificationRecordValue(row.verification_token)
        : null,
    verifiedAt: iso(row.verified_at),
    lastCheckedAt: iso(row.last_checked_at),
    lastCheckError: row.last_check_error,
    createdAt: iso(row.created_at),
  };
}
