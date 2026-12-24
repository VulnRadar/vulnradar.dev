"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { TrialOffer } from "@/lib/billing/trial-offer";

const TrialOfferContext = createContext<TrialOffer | null>(null);

export function TrialOfferProvider({
  value,
  children,
}: {
  value: TrialOffer | null;
  children: ReactNode;
}) {
  return (
    <TrialOfferContext.Provider value={value}>
      {children}
    </TrialOfferContext.Provider>
  );
}

/** The trial the server already knew about at render time. */
export function useTrialOfferHint(): TrialOffer | null {
  return useContext(TrialOfferContext);
}
