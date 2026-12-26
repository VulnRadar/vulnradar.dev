import { API_KEY_SCOPES, type ApiKeyScope } from "@/lib/api/api-key-scopes";
import { PREFIX, V4_ROUTES, type HttpMethod } from "@/lib/api/route-registry";

import type { OpName } from "./types";

/** The facts about an operation that V4_ROUTES does not carry. */
interface OperationFacts {
  /**
   * The scope a key needs. null: anonymous, or (auth.me) any valid key. A
   * session caller needs no scope.
   */
  scope: ApiKeyScope | null;
  /**
   * Whether versioned() sends the success body through an adapter. false means
   * the handler's success body already is the v4 contract and leaves the
   * handler byte for byte (a report file, the finding types, the OpenAPI
   * document); only its errors are projected.
   */
  projects: boolean;
  /** 202 on success, because the work was accepted and has not finished. */
  creates202: boolean;
}

const {
  SCAN_READ,
  SCAN_WRITE,
  SCAN_DELETE,
  BADGE_READ,
  BADGE_WRITE,
  SCHEDULE_READ,
  SCHEDULE_WRITE,
  FINDING_WRITE,
  WEBHOOK_READ,
  WEBHOOK_WRITE,
  SHARE_WRITE,
  TAG_WRITE,
  DOMAIN_READ,
  DOMAIN_WRITE,
} = API_KEY_SCOPES;

const FACTS: Record<OpName, OperationFacts> = {
  "auth.me": { scope: null, projects: true, creates202: false },
  "demoScan.create": { scope: null, projects: false, creates202: false },
  "findingTypes.list": { scope: null, projects: false, creates202: false },
  "openapi.get": { scope: null, projects: false, creates202: false },
  "planLimits.list": { scope: null, projects: true, creates202: false },
  "history.list": { scope: SCAN_READ, projects: true, creates202: false },
  "history.clear": { scope: SCAN_DELETE, projects: false, creates202: false },
  "history.get": { scope: SCAN_READ, projects: true, creates202: false },
  "history.update": { scope: SCAN_WRITE, projects: true, creates202: false },
  "history.delete": { scope: SCAN_DELETE, projects: false, creates202: false },
  "history.report": { scope: SCAN_READ, projects: false, creates202: false },
  "history.summarize": {
    scope: SCAN_WRITE,
    projects: false,
    creates202: false,
  },
  "scan.create": { scope: SCAN_WRITE, projects: true, creates202: true },
  "scan.createAuthenticated": {
    scope: SCAN_WRITE,
    projects: true,
    creates202: false,
  },
  "scan.createBulk": { scope: SCAN_WRITE, projects: true, creates202: true },
  "scan.createCrawl": { scope: SCAN_WRITE, projects: true, creates202: true },
  "scan.discoverCrawl": {
    scope: SCAN_WRITE,
    projects: false,
    creates202: false,
  },
  "scan.discover": { scope: SCAN_WRITE, projects: false, creates202: false },
  "scan.discoverProgress": {
    scope: SCAN_READ,
    projects: false,
    creates202: false,
  },
  "scan.reputation": { scope: SCAN_READ, projects: true, creates202: false },
  "scan.status": { scope: SCAN_READ, projects: true, creates202: false },
  "scan.cancel": { scope: SCAN_WRITE, projects: true, creates202: false },
  "scan.verify": { scope: SCAN_WRITE, projects: true, creates202: false },
  "scan.verifyBatch": { scope: SCAN_WRITE, projects: false, creates202: false },
  "badges.list": { scope: BADGE_READ, projects: false, creates202: false },
  "badges.create": { scope: BADGE_WRITE, projects: false, creates202: false },
  "badges.update": { scope: BADGE_WRITE, projects: false, creates202: false },
  "badges.revoke": { scope: BADGE_WRITE, projects: false, creates202: false },
  "schedules.list": {
    scope: SCHEDULE_READ,
    projects: false,
    creates202: false,
  },
  "schedules.create": {
    scope: SCHEDULE_WRITE,
    projects: false,
    creates202: false,
  },
  "schedules.update": {
    scope: SCHEDULE_WRITE,
    projects: false,
    creates202: false,
  },
  "schedules.delete": {
    scope: SCHEDULE_WRITE,
    projects: false,
    creates202: false,
  },
  "history.compare": { scope: SCAN_READ, projects: false, creates202: false },
  "history.screenshot": {
    scope: SCAN_READ,
    projects: false,
    creates202: false,
  },
  "history.updateFinding": {
    scope: FINDING_WRITE,
    projects: false,
    creates202: false,
  },
  "webhooks.list": {
    scope: WEBHOOK_READ,
    projects: false,
    creates202: false,
  },
  "webhooks.create": {
    scope: WEBHOOK_WRITE,
    projects: false,
    creates202: false,
  },
  "webhooks.update": {
    scope: WEBHOOK_WRITE,
    projects: false,
    creates202: false,
  },
  "webhooks.delete": {
    scope: WEBHOOK_WRITE,
    projects: false,
    creates202: false,
  },
  "webhooks.deliveries": {
    scope: WEBHOOK_READ,
    projects: false,
    creates202: false,
  },
  "history.share": { scope: SHARE_WRITE, projects: false, creates202: false },
  "history.unshare": { scope: SHARE_WRITE, projects: false, creates202: false },
  "history.addTag": { scope: TAG_WRITE, projects: false, creates202: false },
  "history.removeTag": { scope: TAG_WRITE, projects: false, creates202: false },
  "domains.list": { scope: DOMAIN_READ, projects: false, creates202: false },
  "domains.create": { scope: DOMAIN_WRITE, projects: false, creates202: false },
  "domains.verify": { scope: DOMAIN_WRITE, projects: false, creates202: false },
};

export interface Operation extends OperationFacts {
  op: OpName;
  method: HttpMethod;
  /** Relative to /api/v4, as V4_ROUTES spells it. */
  template: string;
  /** The template has a scan id in its path, which v4 accepts only as 32 hex. */
  pathId: boolean;
}

/**
 * Every v4 operation as data: what the OpenAPI document, the migration notes
 * and versioned() read. Method and template come from V4_ROUTES,
 * which middleware routes by, so the two cannot disagree; the adapter itself
 * is getAdapter(op) in ./adapters, and tests/lib/api/v4/operations.test.ts
 * keeps `projects` and `creates202` equal to what it does.
 */
export const OPERATIONS: readonly Operation[] = V4_ROUTES.flatMap((route) =>
  (Object.entries(route.operations) as [HttpMethod, OpName][]).map(
    ([method, op]) => ({
      op,
      method,
      template: route.template,
      pathId: route.template.split("/").includes(":id"),
      ...FACTS[op],
    }),
  ),
);

const BY_NAME = new Map(OPERATIONS.map((entry) => [entry.op, entry]));

export function operation(op: OpName): Operation {
  const entry = BY_NAME.get(op);
  if (!entry) throw new Error(`No v4 route serves ${op}`);
  return entry;
}

/** The route file that serves an operation, repo-relative. */
export function routeFileOf(op: OpName): string {
  const dir = operation(op).template.replace(/:(\w+)/g, "[$1]");
  return `app${PREFIX.V4}${dir}/route.ts`;
}

/**
 * The v4 operations whose route file may call apiVersionOf, with the top-level
 * declarations in it that make the call and the reason. The version selects
 * what a response looks like and nothing else (spec S13), so every entry is a
 * response-shape decision, and nothing in lib/auth, lib/rate-limiting or
 * lib/api/api-keys.ts may ever be listed. tests/repo/api-registry-invariants
 * (S4) fails on a call outside lib/api/v4 that is not listed here; adding an
 * entry needs the owner's approval.
 */
export const VERSION_MARKER_USES: Readonly<
  Partial<Record<OpName, { handlers: readonly string[]; why: string }>>
> = {
  "scan.createBulk": {
    handlers: ["createBulkScan"],
    why: "v4 reports an entry that is not a scannable URL as a failed row; v3 drops it silently, as 3.9.1 did.",
  },
  "scan.verifyBatch": {
    handlers: ["POST"],
    why: "v4 refuses a malformed finding element with a 400 naming it (owner decision D17); v3 hands it back unverified (D21).",
  },
  "scan.create": {
    handlers: ["createScan"],
    why: "v4 takes targetType; v3 is frozen and ignores the field, as 3.9.1 did, so an old client is never refused for it.",
  },
  "scan.createCrawl": {
    handlers: ["createCrawlScan"],
    why: "v4 takes targetType; v3 is frozen and ignores the field, as 3.9.1 did, so an old client is never refused for it.",
  },
  "history.list": {
    handlers: ["GET"],
    why: "v4 takes ?type=; v3 is frozen and ignores it, as 3.9.1 did, so an old client is never refused for it.",
  },
  "history.report": {
    handlers: ["handleReport"],
    why: "v4's JSON report carries the public scan id and leaves out the database row id (owner, 2026-12-24); v3 keeps its shape.",
  },
};
