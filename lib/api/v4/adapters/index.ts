import type { OpName, V4Adapter } from "../types";

import { authMeAdapter } from "./auth-me";
import { authenticatedAdapter } from "./authenticated";
import { bulkAdapter } from "./bulk";
import { errorAdapter } from "./error";
import { historyListAdapter } from "./history-list";
import { planLimitsAdapter } from "./plan-limits";
import { reputationAdapter } from "./reputation";
import { historyUpdateAdapter, scanAdapter } from "./scan";
import { scanCreateAdapter } from "./scan-create";
import { scanCancelAdapter, scanStatusAdapter } from "./scan-status";
import { verifyAdapter } from "./verify";

/**
 * The success projection of each operation. null means the success body is
 * already the v4 contract (demo scan, finding types, discovery, report
 * files, the summaries, badges,
 * schedules, share links, tags) and only its errors change. Exhaustive over OpName,
 * so a new operation does not compile until somebody decides.
 */
const SUCCESS_ADAPTERS: Record<OpName, V4Adapter | null> = {
  "auth.me": authMeAdapter,
  "demoScan.create": null,
  "findingTypes.list": null,
  "openapi.get": null,
  "planLimits.list": planLimitsAdapter,
  "history.list": historyListAdapter,
  "history.clear": null,
  "history.get": scanAdapter,
  "history.update": historyUpdateAdapter,
  "history.delete": null,
  "history.report": null,
  "history.summarize": null,
  "scan.create": scanCreateAdapter,
  "scan.createAuthenticated": authenticatedAdapter,
  "scan.createBulk": bulkAdapter,
  "scan.createCrawl": scanCreateAdapter,
  "scan.discoverCrawl": null,
  "scan.discover": null,
  "scan.discoverProgress": null,
  "scan.reputation": reputationAdapter,
  "scan.status": scanStatusAdapter,
  "scan.cancel": scanCancelAdapter,
  "scan.verify": verifyAdapter,
  "scan.verifyBatch": null,
  "badges.list": null,
  "badges.create": null,
  "badges.update": null,
  "badges.revoke": null,
  "schedules.list": null,
  "schedules.create": null,
  "schedules.update": null,
  "schedules.delete": null,
  "history.compare": null,
  "history.screenshot": null,
  "history.updateFinding": null,
  "webhooks.list": null,
  "webhooks.create": null,
  "webhooks.update": null,
  "webhooks.delete": null,
  "webhooks.deliveries": null,
  "history.share": null,
  "history.unshare": null,
  "history.addTag": null,
  "history.removeTag": null,
  "domains.list": null,
  "domains.create": null,
  "domains.verify": null,
};

/**
 * The adapter versioned() applies to an operation's JSON body on a v4
 * request: any status from 400 up becomes the error envelope (B2), anything
 * else goes through the operation's own projection. Each adapter names the
 * keys it sends and passes the values under them through; none of them walks
 * nested data or rewrites keys below the level it names.
 */
export function getAdapter(op: OpName): V4Adapter {
  const success = SUCCESS_ADAPTERS[op];
  return (body, context) => {
    if (context.status >= 400) return errorAdapter(body, context);
    return success ? success(body, context) : { body };
  };
}
