"use client";

import { createContext, useContext, type ReactNode } from "react";

const Count = createContext<number | null>(null);

/** How many rows the page's list will have, where the server could say. */
export function ListCountHint({
  value,
  children,
}: {
  value: number | null;
  children: ReactNode;
}) {
  return <Count value={value}>{children}</Count>;
}

export const useListCount = () => useContext(Count);
