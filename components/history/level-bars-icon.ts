import { createLucideIcon } from "lucide-react";

/**
 * Three ascending bars: the severity filter's icon (ledger 6k4). A shield is
 * banned as a generic filter icon, and levels are what the filter is about.
 * Built with lucide's factory so it takes `FilterDropdown`'s `LucideIcon` slot
 * and the same size, stroke and `aria-hidden` as its siblings.
 */
export const LevelBarsIcon = createLucideIcon("LevelBars", [
  ["path", { d: "M5 20v-4", key: "low" }],
  ["path", { d: "M12 20v-9", key: "mid" }],
  ["path", { d: "M19 20V5", key: "high" }],
]);
