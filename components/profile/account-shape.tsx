"use client";

import type { BlockingTeam } from "@/lib/auth/team-ownership-guard";
import { createContext, useContext, type ReactNode } from "react";

/**
 * The few facts about the signed-in account that change the SHAPE of a
 * settings section, read by app/profile/layout.tsx so a skeleton can draw the
 * right branch before any request has answered. Null when they are not known.
 */
export interface AccountShape {
  hasPassword: boolean;
  twoFactor: "app" | "email" | null;
  backupCodes: number;
  discordConnected: boolean;
  /** A Discord bot is set up, so the connected card has the role switch. */
  discordBot: boolean;
  /** The plan whose limits apply (staff read as the plan they are floored to). */
  plan: string;
  /** The referral program's numbers, or null while it is off. */
  referral: {
    discountPercent: number;
    rewardPercent: number;
    holdDays: number;
    discountWindowDays: number;
  } | null;
  scansPrivate: boolean;
  ownAi: boolean;
  /** A complete own-provider config, so nothing is metered. */
  ownKey: boolean;
  aiDisabled: boolean;
  emailConfigured: boolean;
  /** Owned teams that hold back deleting the account. */
  blockingTeams: BlockingTeam[];
  /** The live API keys, as far as they change a key card. */
  apiKeys: KeyShape[];
}

export interface KeyShape {
  /** Null for a key from before scopes. */
  scopes: string[] | null;
  used: boolean;
  expiresAt: string | null;
  usageToday: number;
  dailyLimit: number;
}

const AccountShapeContext = createContext<AccountShape | null>(null);

export function AccountShapeProvider({
  value,
  children,
}: {
  value: AccountShape | null;
  children: ReactNode;
}) {
  return (
    <AccountShapeContext.Provider value={value}>
      {children}
    </AccountShapeContext.Provider>
  );
}

export function useAccountShape(): AccountShape | null {
  return useContext(AccountShapeContext);
}
