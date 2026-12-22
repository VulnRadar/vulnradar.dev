"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { DashboardSeedData } from "@/lib/account/dashboard-seed";

const Seed = createContext<DashboardSeedData | null>(null);

/** What the server knows about the dashboard's account-dependent panels. */
export function DashboardSeed({
  value,
  children,
}: {
  value: DashboardSeedData | null;
  children: ReactNode;
}) {
  return <Seed value={value}>{children}</Seed>;
}

export const useDashboardSeed = () => useContext(Seed);
