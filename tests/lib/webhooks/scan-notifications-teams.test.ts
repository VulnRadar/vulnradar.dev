/**
 * The Microsoft Teams card for scan.completed and scan.regressed.
 *
 * A Teams channel reads a Workflows post as one Adaptive Card. It has to carry
 * what the Slack blocks carry (the target, the counts, the new findings) plus
 * the grade and a link to the result, because a card is all the channel sees.
 * The whole payload is pinned against a fixture so a change to its shape is
 * a reviewed change, not a silent one.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(),
}));
vi.mock("@/lib/email/email", () => ({
  scanCompleteEmail: vi.fn(),
  criticalFindingsEmail: vi.fn(),
}));
vi.mock("@/lib/webhooks/delivery", () => ({ deliverWebhook: vi.fn() }));

const { buildScanCompletedBody, buildScanRegressedBody } =
  await import("@/lib/webhooks/scan-notifications");

// The running instance's origin, as serverAppUrl() hands it to the builders.
const ORIGIN = "https://scanner.example.test";

function fixture(name: string): unknown {
  const raw = readFileSync(
    join(process.cwd(), "tests/fixtures/webhooks", name),
    "utf8",
  );
  return JSON.parse(raw.split("{APP_URL}").join(ORIGIN));
}

function finding(overrides: Record<string, unknown> = {}) {
  return {
    id: "check-1--hash",
    title: "Critical issue",
    description: "d",
    severity: "critical",
    category: "configuration",
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    ...overrides,
  } as never;
}

const ENVELOPE = {
  id: "11111111-2222-4333-8444-555555555555",
  created_at: "2026-11-08T12:00:00.000Z",
  api_version: "1",
  scan_public_id: "a1b2c3d4",
};

function params(overrides: Record<string, unknown> = {}) {
  return {
    userId: 42,
    scanId: 7,
    target: { kind: "url" as const, value: "https://example.com/" },
    summary: { critical: 1, high: 1, medium: 0, low: 2, info: 0, total: 4 },
    findings: [
      finding(),
      finding({ id: "check-2--hash", title: "High issue", severity: "high" }),
      finding({ id: "check-3--a", title: "Low one", severity: "low" }),
      finding({ id: "check-3--b", title: "Low two", severity: "low" }),
    ],
    siteGrade: "F",
    duration: 1423,
    scannedAt: "2026-03-10T15:30:00.000Z",
    ...overrides,
  } as Parameters<typeof buildScanCompletedBody>[1];
}

const REGRESSION = {
  hasNewCriticalOrHigh: true,
  newFindings: [
    finding(),
    finding({ id: "check-2--hash", title: "High issue", severity: "high" }),
  ],
  outstandingFindings: [finding({ id: "check-9--x", severity: "high" })],
} as never;

describe("the Teams card", () => {
  it("scan.completed matches the fixture", () => {
    expect(
      JSON.parse(buildScanCompletedBody("teams", params(), ENVELOPE, ORIGIN)),
    ).toEqual(fixture("teams-scan-completed.json"));
  });

  it("scan.regressed matches the fixture", () => {
    expect(
      JSON.parse(
        buildScanRegressedBody("teams", params(), REGRESSION, ENVELOPE, ORIGIN),
      ),
    ).toEqual(fixture("teams-scan-regressed.json"));
  });

  it("shows the grade the scan row stores, not one scored over false positives", () => {
    const body = buildScanCompletedBody(
      "teams",
      params({ siteGrade: "A+" }),
      ENVELOPE,
    );
    expect(body).toContain('"title":"Grade","value":"A+"');
  });

  it("gives a repository scan no grade, since the grade is a site's", () => {
    const body = buildScanCompletedBody(
      "teams",
      params({ target: { kind: "repository", value: "acme/widgets" } }),
      ENVELOPE,
    );
    expect(body).toContain('"title":"Repository","value":"acme/widgets"');
    expect(body).not.toContain('"title":"Grade"');
  });

  it("has no button when the scan row could not be read", () => {
    const body = JSON.parse(
      buildScanCompletedBody(
        "teams",
        params(),
        { ...ENVELOPE, scan_public_id: null },
        ORIGIN,
      ),
    );
    expect(body.attachments[0].content).not.toHaveProperty("actions");
  });

  it("has no button when no origin was given", () => {
    const body = JSON.parse(
      buildScanCompletedBody("teams", params(), ENVELOPE),
    );
    expect(body.attachments[0].content).not.toHaveProperty("actions");
  });

  it("says an incomplete scan is incomplete", () => {
    const body = buildScanCompletedBody(
      "teams",
      params({ incomplete: ["dns", "tls"] }),
      ENVELOPE,
    );
    expect(body).toContain(
      "Not fully checked: DNS records; TLS and certificate checks.",
    );
  });

  it("caps the list at ten findings and counts the rest", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      finding({ id: `check-${i}--x`, title: `Issue ${i}` }),
    );
    const body = JSON.parse(
      buildScanRegressedBody(
        "teams",
        params(),
        { ...(REGRESSION as object), newFindings: many } as never,
        ENVELOPE,
      ),
    );
    const texts = body.attachments[0].content.body.map(
      (b: { text?: string }) => b.text,
    );
    expect(
      texts.filter((t: string) => t?.startsWith("CRITICAL:")),
    ).toHaveLength(10);
    expect(texts).toContain("and 2 more");
  });
});
