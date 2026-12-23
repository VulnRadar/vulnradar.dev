"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useAuth } from "@/components/providers/auth-provider";
import type { PricingViewer } from "@/lib/billing/pricing-viewer";

const Viewer = createContext<PricingViewer | null>(null);

/** `value` is null when the server could not tell who is looking. */
export function PricingViewerProvider({
  value,
  children,
}: {
  value: PricingViewer | null;
  children: ReactNode;
}) {
  return <Viewer value={value}>{children}</Viewer>;
}

/**
 * Who the page is for: the server's answer in the first HTML, then the
 * browser's own once /auth/me has one. `pending` while neither is known, when
 * a button would be a guess.
 */
export function usePricingViewer() {
  const seeded = useContext(Viewer);
  const { me, settled } = useAuth();
  return {
    me: settled ? me : (seeded?.me ?? null),
    pending: !settled && seeded === null,
    seededInterval: seeded?.interval ?? null,
  };
}
