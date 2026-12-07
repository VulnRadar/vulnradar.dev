import type { V4Me } from "../public-types";
import type { V4Adapter } from "../types";

import { countOrNull, projectQuota } from "./quota";
import { isRecord, pick } from "./shape";

/**
 * GET /auth/me with a key: the closed Me (spec 7.3). `bulkScanUrls` spells
 * unlimited null, and `quota` is left out when the handler could not read it
 * (owner decision D34) rather than sent half-filled.
 */
export const authMeAdapter: V4Adapter = (body) => {
  if (!isRecord(body)) return { body };
  const quota = projectQuota(body.quota);
  const me = {
    ...pick(body, [
      "userId",
      "email",
      "name",
      "plan",
      "role",
      "totpEnabled",
      "twoFactorMethod",
      "avatarUrl",
      "scansPrivateByDefault",
    ]),
    bulkScanUrls: countOrNull(body.bulkScanUrls),
    key: isRecord(body.key)
      ? pick(body.key, ["id", "name", "scopes"])
      : body.key,
    ...(quota ? { quota } : {}),
  };
  return { body: me as unknown as V4Me };
};
