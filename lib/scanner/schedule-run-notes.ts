/**
 * What a scheduled run that worked can have left out, stored beside
 * "scanned" as last_outcome_reason. The API answers the sentence; the website
 * finds its key here and shows it in the reader's language (status.<key>).
 */
export const RUN_NOTES = {
  portScanLeftOut:
    "The port scan did not run. The address has to be reachable and serve your domain's token file.",
  aiOff:
    "The AI review did not run, because AI is turned off in your settings.",
  aiKey:
    "The AI review did not run, because your saved AI key can no longer be read. Enter it again in Profile > AI settings.",
  aiAllowance:
    "The AI review stopped early, because your AI allowance ran out. The scan itself is complete.",
  aiUnfinished:
    "The AI review did not finish this time. The scan itself is complete.",
} as const;
