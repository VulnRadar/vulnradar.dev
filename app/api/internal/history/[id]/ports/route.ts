import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { burstLimitedResponse } from "@/lib/api/rate-limit-response";
import {
  scanPorts,
  readPortScan,
  recordPortScan,
} from "@/lib/scanner/port-scan";
import { isUrlOwnedByUser } from "@/lib/domains/scope";
import { proveTargetControl } from "@/lib/domains/target-proof";
import { checkAccessRules } from "@/lib/scanner/access-rules";
import { accessRefusalBody } from "@/lib/scanner/access-refusal";
import { getSetting } from "@/lib/config/runtime-config";
import {
  resolveOwnedScan,
  requireRefreshPlan,
  mergeResultMeta,
  scanHostname,
} from "@/lib/history/refresh-scan";
import { scanningPausedResponse } from "@/lib/admin/service-state";

export const runtime = "nodejs";
// scanPorts is internally bounded (PORT_SCAN_OVERALL_DEADLINE_MS, an
// admin-editable wall-clock deadline) but the whole route needs headroom above
// that for auth + the ownership lookup.
export const maxDuration = 30;

/**
 * How far past the sweep's own deadline this route's abort signal sits.
 *
 * The signal is a backstop for a sweep that somehow ignores its deadline, not
 * the mechanism that ends it, so it must always fire LATER: aborting first
 * would throw away the ports already found.
 */
const PORT_SWEEP_ABORT_HEADROOM_MS = 8_000;

/**
 * POST /api/v3/history/[id]/ports
 *
 * Owner-only: re-run the curated port sweep for this scan's host and store the
 * fresh result into result_meta.portScan, returning it so the "Open ports"
 * panel updates in place. Enforces the SAME verified-domain ownership gate the
 * scan-time sweep uses (lib/domains/scope.ts) -- port scanning from a shared
 * server against a domain the caller doesn't control is abuse, so an
 * unverified domain gets the same 403 (DOMAIN_NOT_VERIFIED). So does a host
 * whose server never answered the target proof (lib/domains/target-proof.ts):
 * owning the zone is not owning whatever address a name in it points at. The
 * blocklist applies too, with the scan routes' 403 BLOCKED: a refresh is a
 * sweep like any other, and a blocked or owner-blocked domain used to be swept
 * through this route because it never asked. scanPorts is best-effort, never
 * throws, and refuses any internal/SSRF target as defence in depth.
 *
 * Premium-gated (requireRefreshPlan), matching the subdomain panel's refresh
 * control: on the hosted SaaS a re-run is a paid feature, but a self-hosted
 * deployment (BILLING_ENABLED=false) allows it for everyone. A short per-host
 * TTL cache (readPortScan/recordPortScan) means repeat refreshes of the same
 * host within the window reuse the last sweep instead of re-scanning.
 */
export const POST = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    // PAUSE_SCANNING (and MAINTENANCE_MODE, which implies it). A refresh here
    // opens real TCP connections to someone else's host, so it is a scan for
    // the purposes of the pause even though it writes into an existing row
    // rather than creating a new one.
    const paused = await scanningPausedResponse();
    if (paused) return paused;

    const { id } = await params;

    const owned = await resolveOwnedScan(id);
    if (!owned.ok) return owned.response;
    const { scan, userId } = owned;

    const gate = await requireRefreshPlan(userId);
    if (!gate.ok) return gate.response;

    const rl = await checkRateLimit({
      key: `refresh-ports:${userId}`,
      ...RATE_LIMITS.scan,
    });
    if (!rl.allowed) {
      return burstLimitedResponse(
        rl,
        "Rate limit reached. Please wait before refreshing again.",
      );
    }

    // Verified-domain ownership: identical gate to the scan-time port sweep in
    // app/api/v3/scan/route.ts. Refresh must not become a way to sweep a domain
    // the caller never proved ownership of.
    if (!(await isUrlOwnedByUser(scan.url, userId))) {
      return NextResponse.json(
        {
          error:
            "Port scanning requires a verified domain. Verify ownership of this domain (or its parent) on the Attack surface page (/attack-surface) before refreshing the port sweep.",
          statusCode: "DOMAIN_NOT_VERIFIED",
        },
        { status: 403 },
      );
    }

    const hostname = scanHostname(scan.url);
    if (!hostname) {
      return NextResponse.json(
        { error: "This scan's target has no resolvable hostname." },
        { status: 400 },
      );
    }

    const accessCheck = await checkAccessRules(scan.url);
    if (!accessCheck.allowed) {
      return NextResponse.json(await accessRefusalBody(accessCheck), {
        status: 403,
      });
    }

    // Reuse a fresh sweep for this host if the short TTL cache still has one;
    // otherwise re-run the sweep and record it for the next refresh in the window.
    let portScan = readPortScan(hostname);
    if (!portScan) {
      // Derived from the sweep's own admin-editable deadline, not a literal.
      // PORT_SCAN_OVERALL_DEADLINE_MS became a setting, and a hardcoded 20s
      // outer abort silently capped it: an operator raising the deadline past
      // that got the request aborted before the sweep it configured could
      // finish, with no indication why. The headroom is for the abort to land
      // after the sweep's own deadline, so scanPorts still returns whatever it
      // collected rather than being cut off mid-run.
      const sweepDeadlineMs = await getSetting("PORT_SCAN_OVERALL_DEADLINE_MS");
      // The proof runs here rather than inside scanPorts so a refusal can be a
      // 403 with the reason (what to serve, and where) instead of the generic
      // "could not run" below. Only a fresh sweep needs it: a cached result
      // sends nothing to the target.
      const proved = await proveTargetControl(hostname, userId);
      if (!proved.ok) {
        return NextResponse.json(
          { error: proved.reason, statusCode: proved.code },
          { status: 403 },
        );
      }
      const fresh = await scanPorts(
        hostname,
        AbortSignal.timeout(sweepDeadlineMs + PORT_SWEEP_ABORT_HEADROOM_MS),
        { proof: proved.target },
      );
      if (!fresh) {
        return NextResponse.json(
          {
            error:
              "The port sweep could not run against this host (it may be unresolvable or resolve to an internal address).",
          },
          { status: 422 },
        );
      }
      recordPortScan(hostname, fresh);
      portScan = fresh;
    }

    await mergeResultMeta(scan.id, userId, { portScan });
    return NextResponse.json({ portScan });
  },
);
