import { excerpt } from "../check-types";
import type { TlsHandshake } from "../tls-handshake";
import type { CheckPack, TlsPackCheck } from "./types";

/**
 * Check pack: certificate and handshake depth.
 *
 * Every check reads the one handshake checks/tls.ts already made and fires on
 * a field the server actually sent, never on one it left out. What already
 * exists is not repeated, and the candidates dropped for that are:
 *   validity over 398 days        tls-cert-validity-period-excessive
 *   not yet valid                 tls-cert-not-yet-valid
 *   SHA-1 or MD5 in the chain     tls-cert-signature-algorithm-weak
 *   Must-Staple, nothing stapled  tls-must-staple-not-stapled
 *   more than 100 SAN entries     tls-cert-san-count-excessive (fires above 50)
 *   RSA key exchange              tls-cipher-no-forward-secrecy
 *   leaf key size                 tls-cert-key-size-rsa, tls-cert-key-size-ecdsa
 * What follows is what those cannot report: the part of the chain the leaf
 * checks never look at, fields of the leaf they never read, and the cause of
 * a failure that tls-cert-untrusted can only call "untrusted".
 */

type Cert = NonNullable<TlsHandshake["cert"]>;

const BASE = {
  category: "tls",
  owasp: "A02:2021",
  evidenceClass: "observed",
} as const;

const example = (label: string, language: string, code: string) => ({
  label,
  language,
  code,
});

/**
 * Every certificate the server sent after the leaf, nearest first, the root
 * last when it sent one. Node ends a peer-sent chain with a node that names
 * itself as its issuer.
 */
function chainAfterLeaf(leaf: Cert): Cert[] {
  const out: Cert[] = [];
  let node = leaf.issuerCertificate as Cert | undefined;
  for (let depth = 0; node && node !== leaf && depth < 8; depth++) {
    out.push(node);
    if (node.issuerCertificate === node) break;
    node = node.issuerCertificate as Cert | undefined;
  }
  return out;
}

/**
 * The CA certificates between the leaf and the root. A root is trusted by
 * identity, so its own key and dates say nothing about this server.
 */
const intermediates = (leaf: Cert): Cert[] =>
  chainAfterLeaf(leaf).filter((n) => n.issuerCertificate !== n);

// A repeated attribute (two CN entries) arrives as an array; the first is the name.
const one = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

const nameOf = (cert: Cert): string =>
  one(cert.subject?.CN) ?? one(cert.subject?.O) ?? "an unnamed certificate";

const selfIssued = (cert: Cert): boolean =>
  cert.issuerCertificate === cert ||
  (!!cert.subject &&
    !!cert.issuer &&
    JSON.stringify(cert.subject) === JSON.stringify(cert.issuer));

const SERVER_AUTH = "1.3.6.1.5.5.7.3.1";
const ANY_EKU = "2.5.29.37.0";
// Netscape step-up, still accepted by NSS as a server purpose.
const NETSCAPE_SGC = "2.16.840.1.113730.4.1";
const EKU_NAMES: Readonly<Record<string, string>> = {
  "1.3.6.1.5.5.7.3.2": "clientAuth",
  "1.3.6.1.5.5.7.3.3": "codeSigning",
  "1.3.6.1.5.5.7.3.4": "emailProtection",
  "1.3.6.1.5.5.7.3.8": "timeStamping",
  "1.3.6.1.5.5.7.3.9": "OCSPSigning",
};

const leafIsCa: TlsPackCheck = {
  ...BASE,
  id: "tls-cert-leaf-is-ca",
  title: "The server's certificate is itself a certificate authority",
  severity: "medium",
  cwe: "CWE-295",
  evidenceNote:
    "The certificate's basic constraints say CA:TRUE, and another authority issued it.",
  seoDescription:
    "The certificate this server presents is marked as a CA and was issued by another CA, so its private key can sign certificates for any name.",
  description:
    "The certificate the server presents for its own name carries basicConstraints CA:TRUE, and a different authority issued it, so a CA certificate is being used as a server certificate.",
  riskImpact:
    "Whoever holds this server's private key can sign certificates for other names, and every client that trusts the issuing CA will accept them. A web server's key sits on an internet-facing machine, so a break-in there turns into the power to impersonate other sites.",
  explanation:
    "A server certificate should be an end-entity certificate with CA:FALSE, and the CA/Browser Forum rules forbid a public CA from issuing a TLS server certificate that can sign others. The usual cause is a private CA that signed a request with its intermediate profile by mistake, or an intermediate that was installed as the server certificate. A self-signed certificate is left out on purpose: openssl marks those CA:TRUE by default, and tls-cert-self-signed already reports them. The check fires only when the certificate names a different issuer, so the CA flag is a decision somebody made, not a default.",
  fixSteps: [
    "Reissue the certificate from the CA with a server profile, so basicConstraints is CA:FALSE.",
    "Revoke the CA-flagged certificate and replace the server's key, because the old key was able to sign certificates.",
    "Keep CA keys offline, separate from anything that terminates TLS.",
  ],
  codeExamples: [
    example(
      "OpenSSL extension section for a server certificate",
      "ini",
      `[ server_cert ]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth`,
    ),
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc5280#section-4.2.1.9",
    "https://cabforum.org/working-groups/server/baseline-requirements/requirements/",
  ],
  run(handshake) {
    const cert = handshake.cert;
    if (!cert || cert.ca !== true || selfIssued(cert)) return null;
    const issuer =
      one(cert.issuer?.CN) ?? one(cert.issuer?.O) ?? "another authority";
    return {
      evidence: `The certificate for ${nameOf(cert)} is marked CA:TRUE and was issued by ${issuer}.`,
      excerpts: [
        excerpt(
          "Certificate",
          `subject CN=${nameOf(cert)}, issuer CN=${issuer}, basicConstraints CA:TRUE`,
        ),
      ],
    };
  },
};

const ekuNoServerAuth: TlsPackCheck = {
  ...BASE,
  id: "tls-cert-eku-no-server-auth",
  title: "The certificate is not valid for TLS servers",
  severity: "medium",
  cwe: "CWE-295",
  evidenceNote:
    "The certificate lists its permitted purposes and serverAuth is not among them.",
  seoDescription:
    "The certificate's Extended Key Usage lists purposes other than serverAuth, so browsers refuse it for HTTPS however valid its dates are.",
  description:
    "The certificate has an Extended Key Usage extension that includes neither serverAuth nor anyExtendedKeyUsage, so it was issued for some other purpose than identifying a TLS server.",
  riskImpact:
    "Browsers and most TLS libraries reject it for HTTPS, so visitors get a certificate error that only a manual override gets past. A visitor who has learned to click through that error is exactly the one an interception attack needs.",
  explanation:
    "Extended Key Usage narrows what a certificate may be used for, and a client checking a server must require serverAuth when the extension is present. A certificate listing only clientAuth, codeSigning or emailProtection was issued for that purpose and installed on a web server by mistake, usually a client-certificate template reused for the server. The check fires only when the extension is present and names purposes: a certificate with no Extended Key Usage at all carries no restriction and is left alone, and so is one that lists serverAuth next to clientAuth, which is still common.",
  fixSteps: [
    "Reissue the certificate from a profile that includes serverAuth in its Extended Key Usage.",
    "Check the CA's certificate template: a client-authentication template cannot serve a web server.",
    "Verify the new certificate lists serverAuth before deploying it.",
  ],
  codeExamples: [
    example(
      "Check the purposes a certificate allows",
      "bash",
      `openssl s_client -connect example.com:443 < /dev/null 2>/dev/null \\
  | openssl x509 -noout -ext extendedKeyUsage
# expected: TLS Web Server Authentication`,
    ),
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc5280#section-4.2.1.12",
    "https://cabforum.org/working-groups/server/baseline-requirements/requirements/",
  ],
  run(handshake) {
    const purposes = handshake.cert?.ext_key_usage;
    if (!handshake.cert || !Array.isArray(purposes) || purposes.length === 0)
      return null;
    if (
      purposes.some(
        (p) => p === SERVER_AUTH || p === ANY_EKU || p === NETSCAPE_SGC,
      )
    )
      return null;
    const named = purposes.map((p) => EKU_NAMES[p] ?? p).join(", ");
    return {
      evidence: `The certificate for ${nameOf(handshake.cert)} lists the purposes ${named} and not serverAuth.`,
      excerpts: [excerpt("Extended Key Usage", named)],
    };
  },
};

const weakIntermediateKey: TlsPackCheck = {
  ...BASE,
  id: "tls-chain-weak-ca-key",
  title: "A CA certificate in the served chain has a weak key",
  severity: "medium",
  cwe: "CWE-326",
  evidenceNote:
    "The key size is read from each CA certificate the server sent after its own.",
  seoDescription:
    "A CA certificate the server sends in its chain uses an RSA key under 2048 bits or an EC curve under P-256, which weakens every certificate it signs.",
  description:
    "An intermediate certificate in the chain this server sends has an RSA key below 2048 bits or an elliptic-curve key on a curve smaller than P-256.",
  riskImpact:
    "An intermediate's key vouches for every certificate it has signed, this server's included. If that key can be factored or brute-forced, the attacker can mint a certificate for this site that chains to the same trusted root, and the site's own strong key does not help.",
  explanation:
    "tls-cert-key-size-rsa and tls-cert-key-size-ecdsa read the server's own key only. A weak key one level up is the same defect with a larger blast radius, and it is easy to miss because the leaf is reissued often and the intermediate is not. The root is left out on purpose: clients trust it by identity, so its key size does not change what they accept. Public CAs have not issued RSA keys under 2048 bits since 2014, so a hit points to a private CA or a chain that was never rotated.",
  fixSteps: [
    "Have the CA reissue the intermediate with an RSA key of 2048 bits or more, or an EC key on P-256 or larger, and reissue this server's certificate under it.",
    "Replace the intermediate bundle on the server with the new chain.",
    "If the CA is private, rotate it and redistribute the new root.",
  ],
  codeExamples: [
    example(
      "List the key size of every certificate in the chain",
      "bash",
      `openssl s_client -connect example.com:443 -showcerts < /dev/null 2>/dev/null \\
  | awk '/BEGIN CERT/{c++} c{print > "cert" c ".pem"}'
for f in cert*.pem; do openssl x509 -in "$f" -noout -subject -text | grep -E "subject=|Public-Key"; done`,
    ),
  ],
  references: [
    "https://csrc.nist.gov/pubs/sp/800/131/a/r2/final",
    "https://cabforum.org/working-groups/server/baseline-requirements/requirements/",
  ],
  run(handshake) {
    if (!handshake.cert) return null;
    const weak: string[] = [];
    for (const node of intermediates(handshake.cert)) {
      if (typeof node.bits !== "number") continue;
      const isEc = Boolean(node.asn1Curve || node.nistCurve);
      if (isEc ? node.bits < 256 : node.bits < 2048)
        weak.push(
          `${nameOf(node)} (${isEc ? `EC ${node.nistCurve ?? node.asn1Curve}` : "RSA"}, ${node.bits} bits)`,
        );
    }
    if (weak.length === 0) return null;
    return {
      evidence: `The chain served includes ${weak.length === 1 ? "a CA certificate" : "CA certificates"} with a weak key: ${weak.join("; ")}.`,
      excerpts: [excerpt("Weak CA key", weak.join("; "))],
    };
  },
};

// A name no public CA may put in a certificate: a single label or a reserved
// suffix (CA/Browser Forum Baseline Requirements, internal names).
const INTERNAL_SUFFIX =
  /\.(?:local|localhost|internal|lan|corp|home|intranet|localdomain|private|home\.arpa)$/;

function internalDnsName(name: string): boolean {
  const host = name.toLowerCase().replace(/^\*\./, "");
  if (host === "" || host === "*") return false;
  return !host.includes(".") || INTERNAL_SUFFIX.test(host);
}

function privateAddress(raw: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(raw);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  // Node prints IPv6 in full, eight groups.
  const groups = raw.toLowerCase().split(":");
  if (groups.length !== 8) return false;
  const first = parseInt(groups[0]!, 16);
  const loopback =
    groups.slice(0, 7).every((g) => parseInt(g, 16) === 0) &&
    parseInt(groups[7]!, 16) === 1;
  return loopback || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

const internalNames: TlsPackCheck = {
  ...BASE,
  id: "tls-cert-san-internal-names",
  shortTitle: "Certificate lists internal names or private addresses",
  title: "The certificate lists internal host names or private addresses",
  severity: "low",
  cwe: "CWE-200",
  evidenceNote:
    "The names are read from the certificate's Subject Alternative Name list, which anyone who connects can see.",
  seoDescription:
    "The certificate lists internal host names or private IP addresses, which shows anyone who connects what the network behind the site is called.",
  description:
    "The Subject Alternative Name list holds a name that only means something inside a private network: a single-label name, a reserved suffix such as .internal or .corp, or a private or loopback IP address.",
  riskImpact:
    "The list is sent to every client in the clear, so each name in it is a hostname or address an attacker no longer has to guess. A name like db01.corp or 10.0.4.12 also says there is a private network, and what its machines are called, which is where a later foothold goes next.",
  explanation:
    "Public CAs have been barred from issuing certificates for internal names since October 2016, so one in a SAN list means a private CA, a very old certificate, or one copied from an internal service. The check reads the names the certificate itself states. A public name that merely begins with the word internal or corp (internal.example.com) does not count, and neither does a public IP address.",
  fixSteps: [
    "Reissue the certificate with only the public names this server answers for.",
    "Give internal services their own certificate from an internal CA, so their names never reach a public-facing handshake.",
    "Check that one certificate is not shared across both sides of the network.",
  ],
  codeExamples: [
    example(
      "List the names a certificate carries",
      "bash",
      `openssl s_client -connect example.com:443 < /dev/null 2>/dev/null \\
  | openssl x509 -noout -ext subjectAltName`,
    ),
  ],
  references: [
    "https://cabforum.org/working-groups/server/baseline-requirements/requirements/",
    "https://datatracker.ietf.org/doc/html/rfc5280#section-4.2.1.6",
  ],
  run(handshake) {
    const san = handshake.cert?.subjectaltname;
    if (!san) return null;
    const found: string[] = [];
    for (const entry of san.split(",")) {
      const [kind, ...rest] = entry.trim().split(":");
      const value = rest.join(":").trim();
      if (!value) continue;
      if (kind === "DNS" && internalDnsName(value)) found.push(value);
      if (kind === "IP Address" && privateAddress(value)) found.push(value);
    }
    if (found.length === 0) return null;
    return {
      evidence: `The certificate's Subject Alternative Names include ${found.length} internal ${found.length === 1 ? "entry" : "entries"}: ${found.slice(0, 5).join(", ")}${found.length > 5 ? ", and more" : ""}.`,
      excerpts: [
        excerpt("Internal SAN entries", found.slice(0, 10).join(", ")),
      ],
    };
  },
};

// Issuer names that belong to a tool or service for development, never to a
// CA a browser trusts. Each pattern needs the tool's own full name.
const TEST_CAS: readonly (readonly [RegExp, string])[] = [
  [/\(STAGING\)/, "Let's Encrypt's staging CA"],
  [/^Fake LE (?:Intermediate|Root) X\d+$/, "Let's Encrypt's old staging CA"],
  [/^Pebble (?:Intermediate|Root) CA\b/, "Pebble, the ACME test server"],
  [/^mkcert\b/, "mkcert, a local development CA"],
  [/^minica (?:root )?ca\b/i, "minica, a local development CA"],
];

const testCa: TlsPackCheck = {
  ...BASE,
  id: "tls-cert-issued-by-test-ca",
  title: "The certificate comes from a development or staging CA",
  severity: "medium",
  cwe: "CWE-295",
  evidenceNote:
    "The issuer's own name in the chain is that of a development or staging CA.",
  seoDescription:
    "The certificate chain is issued by a test CA such as Let's Encrypt staging, Pebble or mkcert, which no browser trusts for the public web.",
  description:
    "A certificate in the chain this server sends is issued by a CA that exists for testing: Let's Encrypt's staging CA, Pebble, mkcert or minica.",
  riskImpact:
    "No browser trusts these CAs, so every visitor gets a certificate warning. Often a deploy ran against the staging endpoint and never got a real certificate, and a visitor who learns to click through the warning is easy to intercept. The site may also be a development copy that was left reachable.",
  explanation:
    "tls-cert-untrusted reports that verification failed and cannot say why. This check names the cause when the chain carries a test CA's own name. It matches full names only: (STAGING) in the issuer, Fake LE Intermediate or Root, Pebble Intermediate or Root CA, mkcert, and minica. A certificate from a production CA, or an unrelated name that merely contains the word pebble, does not match. A developer who trusts mkcert's root on their own machine sees no warning, which is how this reaches production unnoticed.",
  fixSteps: [
    "Point the ACME client at the production directory (acme-v02.api.letsencrypt.org) and request a new certificate.",
    "Delete the staging certificate and key from the server so the old one is not served again.",
    "Keep mkcert and Pebble certificates on development machines only, and check that a deploy serves a certificate from a public CA before it goes live.",
  ],
  codeExamples: [
    example(
      "certbot: use the production CA",
      "bash",
      `# drop --staging (or --test-cert) and request again
certbot certonly --nginx -d example.com --force-renewal`,
    ),
  ],
  references: [
    "https://letsencrypt.org/docs/staging-environment/",
    "https://github.com/FiloSottile/mkcert#readme",
  ],
  run(handshake) {
    const leaf = handshake.cert;
    if (!leaf) return null;
    const names: string[] = [];
    const add = (...values: (string | string[] | undefined)[]) => {
      for (const v of values.flat()) if (v) names.push(v);
    };
    add(leaf.issuer?.CN, leaf.issuer?.O);
    for (const node of chainAfterLeaf(leaf))
      add(node.subject?.CN, node.subject?.O, node.issuer?.CN, node.issuer?.O);
    for (const name of names) {
      const match = TEST_CAS.find(([pattern]) => pattern.test(name));
      if (match)
        return {
          evidence: `The certificate chain names the issuer "${name}", which is ${match[1]}.`,
          excerpts: [excerpt("Issuer", name)],
        };
    }
    return null;
  },
};

// A cipher's name split into words: RC4, 3DES, NULL, EXPORT and the anonymous
// key exchanges only ever appear as whole words. The boolean marks the ones
// that fail outright rather than weaken with traffic.
const BROKEN_WORDS: readonly (readonly [RegExp, string, boolean])[] = [
  [/^3DES$|^EDE3?$/, "3DES, which Sweet32 attacks", false],
  [/^DES(?:40)?$/, "single DES, which can be brute-forced", true],
  [/^RC4$/, "RC4, whose keystream is biased", true],
  [/^NULL$/, "no encryption at all", true],
  [/^EXP(?:ORT)?\d*$/, "an export-grade key", true],
  [
    /^(?:ANON|ADH|AECDH)$/,
    "an anonymous key exchange with no server identity",
    true,
  ],
];

const brokenCipher: TlsPackCheck = {
  ...BASE,
  id: "tls-cipher-broken-primitive",
  title: "The negotiated cipher suite uses a broken primitive",
  severity: "medium",
  cwe: "CWE-327",
  evidenceNote:
    "The cipher suite is the one the handshake settled on, and its name carries the broken algorithm.",
  seoDescription:
    "The server negotiated a cipher suite built on 3DES, RC4, DES, export-grade keys, no encryption or an anonymous exchange, all of which are broken.",
  dedupeGroup: "tls-cipher-suite",
  description:
    "The handshake settled on a cipher suite whose name shows 3DES, single DES, RC4, a NULL cipher, an export-grade key or an anonymous key exchange.",
  riskImpact:
    "An attacker who can watch the connection can recover data from it: 3DES leaks plaintext after enough traffic on one connection (Sweet32), RC4 leaks bytes of repeated secrets such as cookies, and NULL, export-grade and anonymous suites give no real protection at all.",
  explanation:
    "tls-cipher-cbc-mode reports any CBC suite as a low-severity smell. This check reports the narrower and worse case in which the algorithm itself is broken, and the severity says which: 3DES is medium because Sweet32 needs a large capture on a single long-lived connection, and the rest are high because they fail outright. It reads what the server chose when a modern client offered it a normal list, so these suites are preferred, not just supported. The names are matched as whole words, so AES and ChaCha20 suites never match.",
  fixSteps: [
    "Remove 3DES, DES, RC4, NULL, EXPORT and anonymous suites from the server's cipher list.",
    "Use an AEAD suite (AES-GCM or ChaCha20-Poly1305) and enable TLS 1.3.",
    "Re-test after the change: the suite named in the finding should no longer be offered.",
  ],
  codeExamples: [
    example(
      "nginx: a modern TLS configuration",
      "nginx",
      `ssl_protocols TLSv1.2 TLSv1.3;
ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305;
ssl_prefer_server_ciphers off;`,
    ),
  ],
  references: [
    "https://sweet32.info/",
    "https://datatracker.ietf.org/doc/html/rfc7465",
    "https://ssl-config.mozilla.org/",
  ],
  run(handshake) {
    const cipher = handshake.cipher;
    const label = cipher?.standardName || cipher?.name;
    if (!cipher || !label) return null;
    // DES-CBC3 and DES_EDE3 are OpenSSL's spellings of 3DES, and a bare DES
    // word would read them as single DES.
    const words = `${cipher.name ?? ""}-${cipher.standardName ?? ""}`
      .toUpperCase()
      .replace(/(?<![A-Z0-9])3?DES[-_](?:CBC3|EDE3?)/g, "3DES")
      .split(/[-_]/);
    for (const [pattern, what, severe] of BROKEN_WORDS) {
      if (!words.some((w) => pattern.test(w))) continue;
      return {
        evidence: `The server negotiated ${label}${handshake.protocol ? ` over ${handshake.protocol}` : ""}, a suite with ${what}.`,
        excerpts: [excerpt("Cipher suite", label)],
        ...(severe ? { severity: "high" as const } : {}),
      };
    }
    return null;
  },
};

const DAY_MS = 86_400_000;

const caExpiresFirst: TlsPackCheck = {
  ...BASE,
  id: "tls-chain-ca-expires-before-leaf",
  shortTitle: "A chain CA expires before the server certificate",
  title: "A CA certificate in the chain expires before the server's own",
  severity: "low",
  cwe: "CWE-298",
  evidenceNote:
    "Both dates are read from the certificates the server sent, and the CA certificate is still valid today.",
  seoDescription:
    "A CA certificate in the chain this server sends expires before the server certificate does, so the site will fail validation on that date.",
  description:
    "An intermediate certificate in the served chain is still valid but ends before the server's own certificate does.",
  riskImpact:
    "On the day the intermediate expires, clients that have no other path to a trusted root reject the whole chain, and the site goes down although its own certificate has time left. Nothing is changed on that day, so nobody is watching for it.",
  explanation:
    "A certificate is only as good as every link above it. tls-cert-expired-ca-chain reports a link that has already expired. This check reports the one that will, with the date, so it is a deadline rather than an outage. Browsers can often build a different path, which is why it is low. Older Android versions, embedded clients and API consumers usually cannot. CAs normally keep the leaf inside its issuer's lifetime, so a hit means a long-lived leaf, a cross-signed intermediate, or a bundle copied from an older install. Root certificates are left out.",
  fixSteps: [
    "Fetch the CA's current intermediate bundle and install it in place of the one on the server.",
    "Reissue the server certificate under the current intermediate if the CA has retired the old one.",
    "Put the intermediate's expiry date in the same monitor as the server certificate's.",
  ],
  codeExamples: [
    example(
      "Show when every certificate in the chain ends",
      "bash",
      `openssl s_client -connect example.com:443 -showcerts < /dev/null 2>/dev/null \\
  | awk '/BEGIN CERT/{c++} c{print > "cert" c ".pem"}'
for f in cert*.pem; do openssl x509 -in "$f" -noout -subject -enddate; done`,
    ),
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc5280#section-6.1",
    "https://letsencrypt.org/docs/certificate-compatibility/",
  ],
  run(handshake) {
    const leaf = handshake.cert;
    const leafEnd = leaf?.valid_to ? Date.parse(leaf.valid_to) : NaN;
    if (!leaf || !Number.isFinite(leafEnd)) return null;
    const now = Date.now();
    let earliest: { node: Cert; end: number } | null = null;
    for (const node of intermediates(leaf)) {
      const end = node.valid_to ? Date.parse(node.valid_to) : NaN;
      if (!Number.isFinite(end) || end <= now || end >= leafEnd) continue;
      if (!earliest || end < earliest.end) earliest = { node, end };
    }
    if (!earliest) return null;
    const gap = Math.round((leafEnd - earliest.end) / DAY_MS);
    return {
      evidence: `${nameOf(earliest.node)} expires on ${earliest.node.valid_to}, ${gap} ${gap === 1 ? "day" : "days"} before the server certificate does (${leaf.valid_to}).`,
      excerpts: [
        excerpt(
          "Dates",
          `${nameOf(earliest.node)} ends ${earliest.node.valid_to}; ${nameOf(leaf)} ends ${leaf.valid_to}`,
        ),
      ],
    };
  },
};

export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [
    leafIsCa,
    ekuNoServerAuth,
    weakIntermediateKey,
    internalNames,
    testCa,
    brokenCipher,
    caExpiresFirst,
  ],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
