import { runTlsPackChecks } from "@/lib/scanner/checks/tls";
import { extractCheckId } from "@/lib/scanner/check-id";
import { packTlsChecks } from "@/lib/scanner/packs";
import type { TlsHandshake } from "@/lib/scanner/tls-handshake";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, Firing } from "../_harness";

/**
 * A certificate as tls.json stores it: getPeerCertificate(true)'s fields, the
 * DER in `raw` as hex, and the issuer nested. "self" is a root's
 * self-reference, which Node uses to end a served chain.
 */
interface CertJson {
  raw?: string;
  issuerCertificate?: CertJson | "self";
  [field: string]: unknown;
}

/**
 * tls.json beside a case's response.json: the handshake as
 * lib/scanner/tls-handshake.ts reads it, for the check packs' TLS checks.
 */
interface TlsJson {
  authorized: boolean;
  authorizationError?: string | null;
  protocol: string | null;
  cipher: TlsHandshake["cipher"];
  ephemeral: TlsHandshake["ephemeral"];
  stapled: boolean;
  cert: CertJson | null;
}

function toCert(json: CertJson): Record<string, unknown> {
  const cert: Record<string, unknown> = { ...json };
  if (json.raw !== undefined) cert.raw = Buffer.from(json.raw, "hex");
  const issuer = json.issuerCertificate;
  if (issuer !== undefined)
    cert.issuerCertificate = issuer === "self" ? cert : toCert(issuer);
  return cert;
}

export function handshakeOf(json: TlsJson): TlsHandshake {
  return {
    authorized: json.authorized,
    authorizationError: json.authorizationError
      ? new Error(json.authorizationError)
      : null,
    cert: json.cert
      ? (toCert(json.cert) as unknown as TlsHandshake["cert"])
      : null,
    protocol: json.protocol,
    cipher: json.cipher,
    ephemeral: json.ephemeral,
    stapled: json.stapled,
  };
}

/**
 * The check packs' TLS checks over the case's handshake, through the same
 * function checks/tls.ts runs them with.
 */
export const kind: CorpusKind = {
  name: "tls-pack",
  checkIds: new Set(packTlsChecks.map((c) => c.id)),
  applies: (c: CorpusCase) => c.tls !== undefined,
  run(c: CorpusCase) {
    const url = c.response.url;
    const { findings, errored } = runTlsPackChecks(
      handshakeOf(c.tls as TlsJson),
      { hostname: new URL(url).hostname, url, port: 443 },
    );
    const fired: Firing[] = findings.map((f) => {
      const excerpt = f.evidenceExcerpts?.[0]?.value;
      return {
        checkId: extractCheckId(f.id),
        severity: f.severity,
        evidence: f.evidence,
        ...(excerpt ? { excerpt } : {}),
      };
    });
    return { fired, errored };
  },
};
