/**
 * The Stripe setup panel on Admin > Revenue. The webhook route never returns
 * the signing secret, so the panel is where an admin learns where to read it:
 * the Stripe dashboard, and the environment variable it goes into.
 *
 * No DOM: renderToStaticMarkup, with the alert-dialog primitive passed
 * through (its portal renders nothing on the server).
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../../shared/_intl")).englishIntl(await importOriginal()),
);

import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/ui/alert-dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    AlertDialog: Pass,
    AlertDialogAction: Pass,
    AlertDialogCancel: Pass,
    AlertDialogBody: Pass,
    AlertDialogContent: Pass,
    AlertDialogDescription: Pass,
    AlertDialogFooter: Pass,
    AlertDialogHeader: Pass,
    AlertDialogTitle: Pass,
  };
});

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: { userId: 1, role: "admin", hasPassword: true, totpEnabled: true },
    isLoading: false,
  }),
  clearAuthCache: () => {},
}));

const { StripeSetupPanel } =
  await import("@/components/admin/features/revenue/stripe-setup-panel");
const { FROZEN } = await import("@/lib/api/frozen-paths");

describe("StripeSetupPanel", () => {
  const html = renderToStaticMarkup(<StripeSetupPanel />);

  it("offers both setup actions", () => {
    expect(html).toContain("Create webhook endpoint");
    expect(html).toContain("Create products and prices");
  });

  it("says where the signing secret lives and where it goes", () => {
    expect(html).toContain("Developers &gt; Webhooks");
    expect(html).toContain("Signing secret");
    expect(html).toContain("STRIPE_WEBHOOK_SECRET");
    expect(html).toContain(FROZEN.STRIPE_WEBHOOK);
  });
});
