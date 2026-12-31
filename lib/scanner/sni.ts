import { isIP } from "node:net";

/**
 * The TLS server name for a target, or undefined for an IP address, IPv6
 * brackets included: RFC 6066 allows only names there, and Node warns about
 * an address (DEP0123). Without one Node checks the certificate against the
 * address it dialled.
 */
export function tlsServerName(host: string): string | undefined {
  return isIP(host.replace(/^\[(.*)\]$/, "$1")) ? undefined : host;
}
