import type { TocItem } from "../docs-types";

/** The sections of /docs/results, in page order. */
export const toc: TocItem[] = [
  { id: "model", label: "The pieces" },
  { id: "severity", label: "Severity" },
  { id: "exploitable", label: "Exploitable and hardening" },
  { id: "verdict", label: "Verdict" },
  { id: "danger-score", label: "Danger score" },
  { id: "grade", label: "Grade" },
  { id: "confidence", label: "Confidence" },
  { id: "ai", label: "What Verify with AI changes" },
  { id: "feedback", label: "What marking a false positive does" },
  { id: "scam-check", label: "Scam check" },
  { id: "target-type", label: "Target type" },
  { id: "api-quality", label: "API quality" },
  { id: "example", label: "A worked example" },
  { id: "for-you", label: "What this means for you" },
  { id: "next", label: "Next" },
];
