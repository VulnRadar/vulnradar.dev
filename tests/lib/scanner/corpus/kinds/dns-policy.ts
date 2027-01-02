import {
  checkCaaIodef,
  checkCnameChain,
  checkDnssecAlgorithmStrength,
  checkDsDigestAlgorithm,
  checkNsecParameters,
  checkVerificationTokenSprawl,
} from "@/lib/scanner/checks/dns";
import {
  checkBimiVmc,
  checkDkimSelectorFlags,
  checkDmarcReporting,
  checkMtaStsPolicyContent,
  checkMxIpLiteral,
  checkSpfRecordQuality,
} from "@/lib/scanner/checks/email";
import { withDnsMemo } from "@/lib/scanner/dns-memo";
import { extractRootDomain } from "@/lib/scanner/root-domain";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, Firing } from "../_harness";
import {
  casesWith,
  firingsOf,
  StoredAnswers,
  storedDns,
} from "../_probe-fixtures";

/**
 * The second group of DNS and mail checks async-checks.ts runs: DNSSEC
 * parameters, the shape of the records, and what the mail policies say.
 *
 * The DNSSEC ones ask Google and Cloudflare over HTTPS, so a case's dns.json
 * answers for those two while its checks run. Any other request goes on as it
 * was, since another kind may be running its cases at the same time.
 */
const RCODE = { ok: 0, failed: 2, noSuchName: 3 };

const results = new Map<string, Firing[]>();
for (const c of casesWith("dns.json")) {
  const { lookup, table } = storedDns(c);
  const { url } = c.response;
  const host = new URL(url).hostname;
  const domain = extractRootDomain(host);

  const answer = (href: string) => {
    const query = new URL(href).searchParams;
    const name = query.get("name")!.toLowerCase();
    const type = query.get("type")!.toLowerCase();
    const entry = table[name];
    if (!entry) {
      const zone = table[domain];
      return zone?.deniesOnTheFly
        ? { Status: RCODE.ok, Authority: [{ type: 47, name: `${name}.` }] }
        : { Status: RCODE.noSuchName };
    }
    const records = entry[type as "ds" | "dnskey" | "nsec3param"];
    if (records === null) return { Status: RCODE.failed };
    return {
      Status: RCODE.ok,
      ...(records ? { Answer: records.map((data) => ({ data })) } : {}),
    };
  };

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init) =>
    /^https:\/\/(?:dns\.google|cloudflare-dns\.com)\//.test(String(input))
      ? Response.json(answer(String(input)))
      : realFetch(input, init)) as typeof fetch;
  try {
    const findings = await withDnsMemo(
      () =>
        Promise.all([
          checkDnssecAlgorithmStrength(domain, url),
          checkDsDigestAlgorithm(domain, url),
          checkNsecParameters(domain, url),
          checkCaaIodef(domain, url),
          checkVerificationTokenSprawl(domain, url),
          checkCnameChain(host, url),
          checkSpfRecordQuality(domain, url),
          checkDmarcReporting(domain, url),
          checkDkimSelectorFlags(domain, url),
          checkBimiVmc(domain, url),
          checkMxIpLiteral(domain, url),
          checkMtaStsPolicyContent(domain, url, async (address) => {
            const policy = table[new URL(String(address)).hostname]?.policy;
            if (!policy) throw new Error("no server answers");
            return new Response(policy.body, { status: policy.status });
          }),
        ]),
      new StoredAnswers(lookup),
    );
    results.set(c.id, firingsOf(findings.flat()));
  } finally {
    globalThis.fetch = realFetch;
  }
}

export const kind: CorpusKind = {
  name: "dns-policy",
  checkIds: new Set([
    "dns-caa-iodef-missing",
    "dns-cname-at-apex",
    "dns-cname-chain-too-long",
    "dns-dnssec-algorithm-weak",
    "dns-dnssec-key-size-weak",
    "dns-ds-digest-algorithm-weak",
    "dns-nsec-zone-walking",
    "dns-nsec3-iterations-nonzero",
    "dns-txt-verification-tokens-stale",
    "email-bimi-without-vmc",
    "email-dkim-revoked-key",
    "email-dkim-sha1-hash",
    "email-dkim-testing-mode",
    "email-dmarc-multiple-records",
    "email-dmarc-rua-external-unauthorized",
    "email-dmarc-rua-invalid-uri",
    "email-mta-sts-max-age-short",
    "email-mta-sts-mx-mismatch",
    "email-mx-ip-literal",
    "email-spf-all-mechanism-missing",
    "email-spf-include-unresolvable",
    "email-spf-macro-mechanism",
    "email-spf-multiple-records",
    "email-spf-redirect-ignored-with-all",
    "email-spf-syntax-error",
  ]),
  applies: (c: CorpusCase) => results.has(c.id),
  run: (c: CorpusCase) => ({ fired: results.get(c.id) ?? [], errored: [] }),
};
