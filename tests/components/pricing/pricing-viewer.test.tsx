/** Who /pricing is drawn for: the server's answer until the browser has its own. */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const auth = vi.hoisted(() => ({
  value: {
    me: null as { userId: number; plan: string } | null,
    settled: false,
  },
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => auth.value,
}));

import {
  PricingViewerProvider,
  usePricingViewer,
} from "@/components/pricing/pricing-viewer";
import type { PricingViewer } from "@/lib/billing/pricing-viewer";

const PRO: PricingViewer = {
  me: { userId: 7, role: "user", plan: "pro", giftedSubscription: null },
  interval: "monthly",
};
const VISITOR: PricingViewer = { me: null, interval: null };

function Who() {
  const { me, pending } = usePricingViewer();
  return pending ? "waiting" : (me?.plan ?? "signed out");
}
function who(seed: PricingViewer | null, browser: typeof auth.value) {
  auth.value = browser;
  return renderToStaticMarkup(
    <PricingViewerProvider value={seed}>
      <Who />
    </PricingViewerProvider>,
  );
}

const WAITING = { me: null, settled: false };

describe("usePricingViewer", () => {
  it("goes by the server while /auth/me is out, or after it failed", () => {
    expect(who(PRO, WAITING)).toBe("pro");
    expect(who(VISITOR, WAITING)).toBe("signed out");
  });

  it("waits, rather than guess, when the server could not tell either", () => {
    expect(who(null, WAITING)).toBe("waiting");
  });

  it("goes by the browser once it has an answer", () => {
    expect(who(PRO, { me: null, settled: true })).toBe("signed out");
    const team = { me: { userId: 7, plan: "team" }, settled: true };
    expect(who(PRO, team)).toBe("team");
    expect(who(null, team)).toBe("team");
  });
});
