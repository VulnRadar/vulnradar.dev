import { describe, expect, it } from "vitest";

import { getAdapter } from "@/lib/api/v4/adapters";
import { scanOutcome } from "@/lib/api/v4/adapters/scan";
import { BOT_CHALLENGE_INCOMPLETE } from "@/lib/scanner/bot-challenge";
import { CRAWL_TIME_LIMIT_INCOMPLETE } from "@/lib/scanner/crawl-incomplete";
import { PAGE_UNREACHABLE_INCOMPLETE } from "@/lib/scanner/target-failure";

import { v3Cases } from "./_schema";

function status(name: string): Record<string, unknown> {
  const c = v3Cases("scan-status")[name];
  return getAdapter("scan.status")(c.body, {
    op: "scan.status",
    status: c.status,
    requestId: "r",
  }).body as Record<string, unknown>;
}

describe("scanOutcome", () => {
  it("is complete only when nothing was left unchecked", () => {
    expect(scanOutcome({})).toEqual({ outcome: "complete" });
    expect(scanOutcome({ incomplete: [] })).toEqual({ outcome: "complete" });
  });

  it("is blocked when the site refused the scanner, whatever else is listed", () => {
    const out = scanOutcome({
      incomplete: [
        "dns",
        BOT_CHALLENGE_INCOMPLETE,
        PAGE_UNREACHABLE_INCOMPLETE,
      ],
    });
    expect(out.outcome).toBe("blocked");
    expect(out.outcomeReason).toMatch(/bot challenge/);
  });

  it("is unreachable when the page could not be fetched, with the stored reason", () => {
    expect(
      scanOutcome({
        incomplete: [PAGE_UNREACHABLE_INCOMPLETE],
        pageUnreachable: { code: "tls", message: "The TLS handshake failed." },
      }),
    ).toEqual({
      outcome: "unreachable",
      outcomeReason: "The TLS handshake failed.",
    });
    expect(
      scanOutcome({ incomplete: [PAGE_UNREACHABLE_INCOMPLETE] }).outcomeReason,
    ).toMatch(/could not fetch it/);
  });

  it("is partial for any other area, a short crawl included, and names the areas", () => {
    expect(scanOutcome({ incomplete: ["dns", "tls"] })).toEqual({
      outcome: "partial",
      outcomeReason: "Not checked: DNS records; TLS and certificate checks.",
    });
    expect(
      scanOutcome({ incomplete: [CRAWL_TIME_LIMIT_INCOMPLETE] }).outcome,
    ).toBe("partial");
  });

  it("names an area it has no label for rather than dropping it", () => {
    expect(scanOutcome({ incomplete: ["new-branch"] }).outcomeReason).toBe(
      "Not checked: new-branch.",
    );
  });
});

describe("outcome on the v4 scan resources", () => {
  it("is on the result and at the top of a finished status poll", () => {
    expect(status("completed")).toMatchObject({
      outcome: "partial",
      result: { outcome: "partial" },
    });
    expect(status("completedBlocked")).toMatchObject({
      outcome: "blocked",
      result: { outcome: "blocked" },
    });
    expect(status("completedUnreachable")).toMatchObject({
      outcome: "unreachable",
      outcomeReason:
        "The site redirected to a different host, which the scanner does not follow.",
    });
    expect(status("completedCrawl").outcome).toBe("partial");
  });

  it("is unreachable for a scan that failed because of its target", () => {
    expect(status("failedTarget")).toMatchObject({
      status: "failed",
      failureKind: "target_unreachable",
      outcome: "unreachable",
      outcomeReason:
        "The site did not respond. Check the address and try again.",
    });
  });

  it("is absent while a scan runs, and for a failure that is not about the target", () => {
    for (const name of [
      "pending",
      "running",
      "failedCancelled",
      "failedUnclassified",
    ]) {
      expect(status(name), name).not.toHaveProperty("outcome");
    }
  });

  it("is complete on a history detail that listed nothing", () => {
    const c = v3Cases("history-detail").owner;
    const body = getAdapter("history.get")(c.body, {
      op: "history.get",
      status: 200,
      requestId: "r",
    }).body as Record<string, unknown>;
    expect(body.outcome).toBe("complete");
    expect(body).not.toHaveProperty("outcomeReason");
  });

  it("has no outcome on a history detail that has not finished", () => {
    for (const name of ["running", "timedOut"]) {
      const c = v3Cases("history-detail")[name];
      const body = getAdapter("history.get")(c.body, {
        op: "history.get",
        status: 200,
        requestId: "r",
      }).body as Record<string, unknown>;
      expect(body, name).not.toHaveProperty("outcome");
      expect(body, name).not.toHaveProperty("status");
    }
  });
});
