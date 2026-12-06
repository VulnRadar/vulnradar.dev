"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { PLANS } from "@/lib/billing/catalog";
import { API } from "@/lib/config/client-constants";

interface VerifySubscriptionOptions {
  sessionId?: string | null;
  expectedPlanId?: string;
  autoStart?: boolean;
}

interface VerifySubscriptionResult {
  verifying: boolean;
  verified: boolean;
  /** True once polling is exhausted without the expected plan confirming. */
  pending: boolean;
  planName: string | null;
  planId: string | null;
  startVerification: () => void;
}

export function useVerifySubscription(
  options: VerifySubscriptionOptions = {},
): VerifySubscriptionResult {
  const { sessionId, expectedPlanId, autoStart = true } = options;
  const [verifying, setVerifying] = useState(autoStart);
  const [verified, setVerified] = useState(false);
  const [pending, setPending] = useState(false);
  const [planName, setPlanName] = useState<string | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);

  // Cancellation flag kept in a ref so it survives the whole polling cycle
  // (the old `let isCancelled` was declared inside `verify()` and was
  // captured by a return-cleanup that nothing ever ran, so unmount during
  // polling leaked async state writes to a stale component).
  const cancelledRef = useRef(false);

  const verify = useCallback(async () => {
    cancelledRef.current = false;
    setVerifying(true);
    setPending(false);

    const pollIntervals = [
      ...Array(5).fill(500),
      ...Array(5).fill(1000),
      ...Array(5).fill(2000),
    ];

    const url = sessionId
      ? `${API.CHECKOUT_VERIFY_SUBSCRIPTION}?session_id=${encodeURIComponent(sessionId)}`
      : API.CHECKOUT_VERIFY_SUBSCRIPTION;

    for (let i = 0; i < pollIntervals.length; i++) {
      if (cancelledRef.current) return;

      try {
        const response = await fetch(url);
        if (response.ok) {
          const data = await response.json();
          const currentPlan = data.data?.plan || "free";

          const isActive = currentPlan !== "free";
          const matchesExpected = expectedPlanId
            ? currentPlan === expectedPlanId
            : isActive;

          if (matchesExpected) {
            const plan = PLANS.find((p) => p.id === currentPlan);
            if (!cancelledRef.current) {
              setPlanId(currentPlan);
              setPlanName(plan?.name || currentPlan);
              setVerified(true);
              setVerifying(false);
            }
            return;
          }
        }
      } catch {
        // Ignore fetch errors, will retry
      }

      await new Promise((resolve) => setTimeout(resolve, pollIntervals[i]));
    }

    // Payment succeeded but the plan never confirmed; don't report success.
    if (!cancelledRef.current) {
      setPending(true);
      setVerifying(false);
    }
  }, [sessionId, expectedPlanId]);

  const startVerification = useCallback(() => {
    verify();
  }, [verify]);

  useEffect(() => {
    if (autoStart) {
      // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the async verification request resolves, not synchronously in this effect
      verify();
    }
    // On unmount (or when deps change), flip the flag so any in-flight
    // polling loop bails before its next setState.
    return () => {
      cancelledRef.current = true;
    };
  }, [autoStart, verify]);

  return {
    verifying,
    verified,
    pending,
    planName,
    planId,
    startVerification,
  };
}
