"use client";

import { useCallback, useEffect, useState } from "react";
import {
  loadReferralStatus,
  type ReferralStatus,
} from "@/components/referrals/referral-status";

const OFF: ReferralStatus = { kind: "off" };

/**
 * The member's referral standing, read once per surface. `enabled` is false
 * for a visitor who is not signed in, who never gets a request or a line.
 * `reload` asks again after a join or a leave and keeps showing the old
 * answer meanwhile, so the section does not flash a skeleton.
 */
export function useReferralStatus(enabled = true) {
  const [status, setStatus] = useState<ReferralStatus>({ kind: "loading" });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void loadReferralStatus(tick > 0).then((answer) => {
      if (live) setStatus(answer);
    });
    return () => {
      live = false;
    };
  }, [enabled, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { status: enabled ? status : OFF, reload };
}
