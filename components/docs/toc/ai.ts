import type { TocItem } from "../docs-types";

/** The sections of /docs/ai, in page order. */
export const toc: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "verify", label: "Verify with AI" },
  { id: "summary", label: "AI summary" },
  { id: "autotag", label: "Auto-tags" },
  { id: "github-review", label: "GitHub repo review" },
  { id: "vera", label: "Vera chat" },
  { id: "byok", label: "Bring your own key" },
  { id: "budgets", label: "Token budgets and credits" },
  { id: "credits", label: "AI credits", level: 2 },
  { id: "privacy", label: "Privacy" },
  { id: "endpoints", label: "AI endpoints" },
  { id: "markdown", label: "Pages AI tools can read" },
  { id: "how-vera-works", label: "How Vera works" },
  { id: "next", label: "Next" },
];
