/**
 * The verify result says why a pass stopped, not only that it did.
 *
 * A pass starts once the account can cover one finding against an empty
 * page, so an account with less left than the real page needs is let in and
 * stops before the first call with budgetExhausted set. The modal never read
 * that flag, so it reported the stop as the AI service not answering and said
 * to try again in a minute, which runs straight into the same stop.
 */
import { type ReactNode, createElement, type ReactElement } from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup as baseRenderToStaticMarkup } from "react-dom/server";
import type { Vulnerability } from "@/lib/scanner/types";
import type { AiVerificationOutcome } from "@/lib/ai/verify-findings";
import { Intl } from "../../_helpers/intl";
const renderToStaticMarkup = (node: ReactElement) =>
  baseRenderToStaticMarkup(createElement(Intl, null, node));

// The dialog renders through a portal, which renderToStaticMarkup leaves
// empty; only the copy is under test here.
vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: Pass,
    DialogBody: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

const { AiVerifyResultModal } =
  await import("@/components/scanner/ai-verify-result-modal");

function finding(id: string, verdict?: "confirmed" | "uncertain") {
  return {
    id,
    title: `Finding ${id}`,
    severity: "low",
    ...(verdict ? { aiVerdict: verdict } : {}),
  } as unknown as Vulnerability;
}

function render(
  findings: Vulnerability[],
  outcome: AiVerificationOutcome,
): string {
  return renderToStaticMarkup(
    <AiVerifyResultModal
      open
      onOpenChange={() => {}}
      loading={false}
      error={null}
      findings={findings}
      pendingCount={findings.length}
      outcome={outcome}
    />,
  );
}

describe("AiVerifyResultModal: a pass the allowance stopped", () => {
  it("says the allowance ran out when it stopped before the first finding", () => {
    const html = render([finding("a"), finding("b")], {
      configured: true,
      verdicts: 0,
      attempted: 2,
      budgetExhausted: true,
    });

    expect(html).toContain("AI verification did not run");
    expect(html).toContain("Your AI allowance ran out");
    expect(html).not.toContain("did not answer");
    expect(html).not.toContain("Try again in a minute");
  });

  it("says how far it got when the allowance ran out part way", () => {
    const html = render([finding("a", "uncertain"), finding("b")], {
      configured: true,
      verdicts: 1,
      attempted: 2,
      budgetExhausted: true,
    });

    expect(html).toContain(
      "1 of 2 findings were checked before your AI allowance ran out. The rest have no AI verdict.",
    );
  });

  it("still reports an endpoint that answered nothing as an outage", () => {
    const html = render([finding("a")], {
      configured: true,
      verdicts: 0,
      attempted: 1,
    });

    expect(html).toContain("did not answer for any finding");
    expect(html).not.toContain("allowance");
  });

  it("shows the server's reason when the saved key could not be read", () => {
    const html = render([finding("a")], {
      configured: true,
      verdicts: 0,
      attempted: 1,
      message: "Your saved AI key could not be read.",
    });

    expect(html).toContain("Your saved AI key could not be read.");
    expect(html).not.toContain("did not answer");
  });
});

describe("AiVerifyResultModal: findings the pass did not reach", () => {
  it("does not call a rate-limited finding a timeout", () => {
    const html = render([finding("a", "uncertain"), finding("b")], {
      configured: true,
      verdicts: 1,
      attempted: 2,
      rateLimited: true,
    });

    expect(html).toContain("Not checked");
    expect(html).toContain(
      "1 finding stayed unverified because the AI provider refused requests.",
    );
    expect(html).not.toContain("ran out of time");
    expect(html).not.toContain("Ran out of time");
  });

  it("does not call a finding the allowance stopped a timeout", () => {
    const html = render(
      [finding("a", "uncertain"), finding("b"), finding("c")],
      {
        configured: true,
        verdicts: 1,
        attempted: 3,
        budgetExhausted: true,
      },
    );

    expect(html).toContain("Not checked");
    expect(html).toContain(
      "2 findings stayed unverified because your AI allowance ran out.",
    );
    expect(html).not.toContain("Ran out of time");
  });

  it("still calls a finding that got no answer in time a timeout", () => {
    const html = render([finding("a", "uncertain"), finding("b")], {
      configured: true,
      verdicts: 1,
      attempted: 2,
    });

    expect(html).toContain("Ran out of time");
    expect(html).toContain("1 finding ran out of time and stayed unverified.");
  });
});
