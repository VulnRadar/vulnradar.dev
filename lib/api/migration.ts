import { V4_ROUTES } from "./route-registry";
import { OP_NAMES, type OpName } from "./v4/types";

export type MigrationArea =
  | "ids"
  | "errors"
  | "keys"
  | "status codes"
  | "quotas"
  | "resources"
  | "requests";

export interface MigrationChange {
  /** B1 to B6 for the six contract changes, a slug for the rest. */
  id: string;
  area: MigrationArea;
  /** The operations a reader of their docs card is told about. */
  ops: readonly OpName[];
  v3: string;
  v4: string;
  why: string;
  clientImpact: string;
}

const SCAN_ID_PATHS: OpName[] = [
  "history.get",
  "history.update",
  "history.delete",
  "history.report",
  "history.summarize",
  "scan.status",
  "scan.cancel",
];

const V4_ONLY = V4_ROUTES.filter((route) => route.v4Only).flatMap((route) =>
  Object.values(route.operations),
);

/** Every operation v3 has too: a new one cannot differ from what never was. */
export const OPS_IN_V3: readonly OpName[] = OP_NAMES.filter(
  (op) => !V4_ONLY.includes(op),
);

const CREATES: OpName[] = ["scan.create", "scan.createCrawl"];

/**
 * Every difference between API v3 and API v4, as data. /docs/api/migrate-v4
 * and the "differs from v3" note on each operation's card render from it, so
 * a change to the v4 contract that is not listed here is a change nobody was
 * told about. The adapters in lib/api/v4/adapters are what make each row
 * true; tests/lib/api/v4/migration.test.ts checks the rows against them.
 */
export const V3_TO_V4: readonly MigrationChange[] = [
  {
    id: "B1",
    area: "ids",
    ops: [
      ...CREATES,
      "scan.createBulk",
      "scan.createAuthenticated",
      "scan.reputation",
      "scan.verify",
      ...SCAN_ID_PATHS,
    ],
    v3: "A scan has two ids: the numeric scanId and the 32 character hex publicId, and paths accept either.",
    v4: "A scan has one id, `id`, the 32 character hex string. Paths accept only that id and answer 400 INVALID_ID for anything else, including the old number. reputation's `scanId` and verify's body `scanId` are that same id.",
    why: "Two ids for one thing meant clients stored the wrong one, and a numeric id can be counted through.",
    clientImpact:
      "Read `id` where you read `scanId` or `publicId`. A stored numeric id has to be swapped for the hex id once, from the history list.",
  },
  {
    id: "B2",
    area: "errors",
    ops: OPS_IN_V3,
    v3: "Errors carry `error` and, on some routes, `statusCode`, `code`, `paused: true`, `success: false`, `details` as a sentence, or quota figures beside `error`.",
    v4: "Every error is `{ error, code, requestId, details? }`. `code` comes from one closed list, `details` is always an object (a refusal's sentence is `details.reason`), maintenance is code SERVICE_PAUSED, and every 401 carries WWW-Authenticate.",
    why: "A client should branch on a code, not on which of five keys a route happened to send.",
    clientImpact:
      "Branch on `code`. Treat a code you do not know as the generic code of its HTTP status. `error` is still a sentence you can print.",
  },
  {
    id: "B3",
    area: "keys",
    ops: ["history.list"],
    v3: "History rows use the database's column names: `findings_count`, `scanned_at`, `error_message`.",
    v4: "Every key is camelCase: `findingsCount`, `scannedAt`, `errorMessage`. Data inside findings, response headers and DNS records is passed through as it was.",
    why: "One spelling across the whole contract.",
    clientImpact:
      "Rename the three row keys. Nothing nested changes, so finding objects parse as before.",
  },
  {
    id: "B4",
    area: "status codes",
    ops: [...CREATES, "scan.createBulk"],
    v3: "Creating a scan, a crawl or a bulk batch answers 200.",
    v4: 'They answer 202, because the scan has been accepted, not finished. A scan or crawl also sends a Location header naming the scan\'s status URL, and the body `{ id, status: "pending", quota }`, with no status URL in the body.',
    why: "200 told clients the work was done.",
    clientImpact:
      "Check for any 2xx, not for 200 exactly. Poll the Location header.",
  },
  {
    id: "B5",
    area: "quotas",
    ops: [...CREATES, "auth.me"],
    v3: 'Unlimited is 999999, -1 or the string "unlimited", depending on the route.',
    v4: "Unlimited is null, in `limit` and `remaining` of `quota.scans`, `quota.requests` and the details of a DAILY_LIMIT error, and in auth/me's `bulkScanUrls`. X-RateLimit-* headers always describe the key's request budget.",
    why: "A large number read as a real limit, and the extension showed Elite as about 5000.",
    clientImpact: "Treat null as unlimited.",
  },
  {
    id: "B6",
    area: "resources",
    ops: ["history.get", "scan.status", "scan.createAuthenticated"],
    v3: "A scan is whatever the database row holds, including operator-only fields such as `erroredChecks`, `userId` and the single-team `teamId`.",
    v4: "A scan is a closed resource: only the keys the documented Scan schema lists. History detail adds `notes`, `authenticated`, `isPublic` and `teamIds`; a scan's `screenshot` is a reference, not the image.",
    why: "An open object leaked whatever a later release added to the row.",
    clientImpact:
      "Ignore unknown keys as before. If you read one of the dropped keys, it is gone.",
  },
  {
    id: "bulk-rows",
    area: "resources",
    ops: ["scan.createBulk"],
    v3: '`total` counts the entries that parsed as a URL, an entry that could not be scanned is dropped without a row, and a queued row carries `scanId`, `publicId` and `status: "queued"`.',
    v4: '`submitted` counts every entry sent and `total` is gone. An entry that is not a scannable URL is a failed row `{ url, success: false, error, code: "INVALID_REQUEST" }`. A queued row is `{ url, success: true, id, status: "pending" }`.',
    why: "A changed meaning under the old name fails silently; a renamed field fails loudly.",
    clientImpact:
      "Read `submitted` and expect one row per entry. Poll each row's `id`.",
  },
  {
    id: "verify-batch-findings",
    area: "requests",
    ops: ["scan.verifyBatch"],
    v3: "Any element is accepted. One that is not a finding comes back unverified.",
    v4: "Every element must be an object whose `id` is a non-empty string of at most 200 characters, and whose `title`, `category`, `severity` and `evidence` are strings when present. Anything else is a 400 INVALID_REQUEST naming the first bad element in `details.index`.",
    why: "A malformed element is a bug in the caller, and v4 says so instead of returning it unverified.",
    clientImpact: "Send findings as the scan returned them.",
  },
  {
    id: "scan-status-result",
    area: "resources",
    ops: ["scan.status", "scan.cancel"],
    v3: "A failed scan sends its sentence as both `error` and `errorMessage`; a cancel adds `cancelled: true`.",
    v4: 'A failed scan is a 200 with `status: "failed"`, `errorMessage` and `failureKind`; `error` appears only on non-2xx answers. A cancel answers `{ id, status: "failed", failureKind: "cancelled" }`, and 409 SCAN_NOT_CANCELLABLE once the scan has finished.',
    why: "`error` on a 200 read as a failed request.",
    clientImpact: "Read `errorMessage` for why a scan failed.",
  },
  {
    id: "verify-result",
    area: "resources",
    ops: ["scan.verify"],
    v3: "The answer carries `success: true` beside the findings.",
    v4: "The answer is `{ findings, ai }`; a 2xx already says it worked.",
    why: "`success` only ever restated the status code.",
    clientImpact: "Check the status code.",
  },
  {
    id: "auth-me",
    area: "resources",
    ops: ["auth.me"],
    v3: "With a key it answers the key's account. Without one, the v3 path answers the signed-in browser session.",
    v4: "Answers a key only: a request with just a session cookie is a 401. The body is the closed Me (`userId`, `email`, `name`, `plan`, `role`, `totpEnabled`, `twoFactorMethod`, `avatarUrl`, `scansPrivateByDefault`, `bulkScanUrls`, `key`, `quota`), and `quota` is left out when it could not be read.",
    why: "The session view belongs to the web app, whose routes carry no contract.",
    clientImpact: "Send the key. Use `key.scopes` to see what it may do.",
  },
];
