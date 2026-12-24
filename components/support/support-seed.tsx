"use client";

import { createContext, useContext, type ReactNode } from "react";

export interface SeededTicket {
  id: number;
  subject: string;
  status: string;
  category: string;
}

const Seed = createContext<SeededTicket[]>([]);

/** The account's tickets as the server knows them, so a thread's loading
 *  picture wraps its title as the loaded one will. */
export function SupportSeed({
  value,
  children,
}: {
  value: SeededTicket[];
  children: ReactNode;
}) {
  return <Seed value={value}>{children}</Seed>;
}

export const useSupportSeed = () => useContext(Seed);
