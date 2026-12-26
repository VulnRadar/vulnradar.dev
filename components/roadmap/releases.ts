/**
 * What /roadmap lists, in shipping order. The words are in the `roadmap`
 * catalog under releases.<key>. The owner approves every change to them.
 */
export const ROADMAP_RELEASES = [
  {
    version: "4.2",
    key: "scanner",
    status: "building",
    items: ["singlePage", "probes", "versions", "benchmark", "languages"],
  },
  {
    version: "4.3",
    key: "monitoring",
    status: "next",
    items: [
      "cve",
      "changes",
      "inventory",
      "verify",
      "trackers",
      "assistants",
      "badges",
    ],
  },
  {
    version: "4.4",
    key: "agencies",
    status: "after",
    items: ["clients", "reports", "lookalikes", "pullRequests", "apis"],
  },
] as const;
