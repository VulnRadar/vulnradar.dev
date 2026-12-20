import type { Detection } from "@/lib/scanner/inventory/types";
import type { VersionPackCheck } from "@/lib/scanner/packs/types";

/** nginx's resolver off-by-one, as OSV records it. */
export function nginxCheck(
  change: Partial<VersionPackCheck> = {},
): VersionPackCheck {
  return {
    id: "nginx-resolver-off-by-one",
    product: "nginx",
    cves: ["CVE-2021-23017"],
    ranges: [{ introduced: "0.6.18", fixed: "1.20.1" }],
    severity: "high",
    cvss: {
      version: "3.1",
      vector: "CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H",
      score: 8.1,
    },
    cwe: "CWE-193",
    title: "nginx resolver off-by-one (CVE-2021-23017)",
    description:
      "The nginx version this host reports is one the DNS resolver off-by-one affects.",
    riskImpact:
      "A forged DNS answer can overwrite one byte of memory in the worker.",
    explanation:
      "The resolver writes one byte past a buffer while parsing a response.",
    fixSteps: ["Upgrade nginx to 1.20.1 or 1.21.0 or later."],
    references: ["https://nginx.org/en/security_advisories.html"],
    evidenceClass: "observed",
    ...change,
  };
}

export function nginxAt(
  version: string,
  change: Partial<Detection> = {},
): Detection {
  return {
    name: "nginx",
    category: "server",
    confidence: 95,
    version,
    versionKind: "exact",
    evidence: ["header server"],
    ...change,
  };
}
