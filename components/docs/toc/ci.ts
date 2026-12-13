import type { TocItem } from "../docs-types";

/** The sections of /docs/ci, in page order. */
export const toc: TocItem[] = [
  { id: "before", label: "Before you start" },
  { id: "choose", label: "Pick your CI" },
  { id: "github", label: "GitHub Actions" },
  { id: "gitlab", label: "GitLab CI" },
  { id: "anything-else", label: "Any other CI" },
  { id: "sarif", label: "Upload findings to code scanning" },
  { id: "limits", label: "Limits and gotchas" },
  { id: "next", label: "Next" },
];
