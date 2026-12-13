import type { TocItem } from "../docs-types";

/** The sections of /docs/api/errors, in page order. */
export const toc: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "envelope", label: "The error body" },
  { id: "handling", label: "What to retry" },
  { id: "codes", label: "Error codes" },
];
