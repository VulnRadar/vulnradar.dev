"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ScanShape } from "@/lib/history/scan-shape";

const Seed = createContext<ScanShape | null>(null);

/** What the server knows of the scan the page opens on, for its skeleton. */
export function ScanShapeSeed({
  value,
  children,
}: {
  value: ScanShape | null;
  children: ReactNode;
}) {
  return <Seed value={value}>{children}</Seed>;
}

/** The facts for this ?scan= value, or null when they are about another. */
export function useScanShape(id: string | null | undefined): ScanShape | null {
  const shape = useContext(Seed);
  return shape && shape.id === id ? shape : null;
}
