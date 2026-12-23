"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { RevenueOverview } from "@/lib/admin/revenue/types";
import type { AuditShape } from "@/lib/audit/first-paint";
import type { HealthReport } from "@/components/admin/features/health-overview-utils";

/** What the server already read for the tab the panel opens on. */
export interface AdminSeedValue {
  revenue?: RevenueOverview | null;
  /** What the Overview's checks read. */
  health?: HealthReport | null;
  /** The first page of the audit log. */
  audit?: AuditShape | null;
  /** How many accounts there are. */
  users?: number | null;
}

const Seed = createContext<AdminSeedValue>({});

/** Lets a tab's loading picture take the shape of the page that follows it. */
export function AdminSeed({
  value,
  children,
}: {
  value: AdminSeedValue;
  children: ReactNode;
}) {
  return <Seed value={value}>{children}</Seed>;
}

export const useAdminSeed = () => useContext(Seed);
