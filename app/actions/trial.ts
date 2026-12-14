"use server";

import { getSession } from "@/lib/auth/auth";
import {
  trialNoticeFor,
  trialOfferFor,
  type TrialNotice,
  type TrialOffer,
} from "@/lib/billing/trial-offer";

/**
 * The trial on offer to whoever is looking: a signed-out visitor, or a member
 * the server judged eligible. Any failure is null, which is the normal
 * Subscribe flow, so a trial is never advertised on a guess.
 */
export async function getTrialOffer(): Promise<TrialOffer | null> {
  try {
    const session = await getSession();
    return await trialOfferFor(
      session?.userId ?? null,
      session?.impersonatedBy,
    );
  } catch (err) {
    console.error("[Trial] offer lookup failed:", err);
    return null;
  }
}

/** The dashboard's trial-ending notice, or null when there is nothing to say. */
export async function getTrialNotice(): Promise<TrialNotice | null> {
  try {
    const session = await getSession();
    if (!session) return null;
    return await trialNoticeFor(session.userId);
  } catch (err) {
    console.error("[Trial] notice lookup failed:", err);
    return null;
  }
}
