"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ScheduleRow } from "./schedule-form-utils";

/** A stored row: its times are the columns' own names. */
export type SeededSchedule = ScheduleRow & {
  next_run_at: string | null;
  last_run_at: string | null;
};

const Seed = createContext<SeededSchedule[] | null>(null);

/** The account's schedules as the server read them, for the loading rows. */
export function SchedulesSeed({
  value,
  children,
}: {
  value: SeededSchedule[] | null;
  children: ReactNode;
}) {
  return <Seed value={value}>{children}</Seed>;
}

export const useSchedulesSeed = () => useContext(Seed);
