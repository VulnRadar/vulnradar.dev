import {
  ResponseReadout,
  type ResponseReadoutRow,
} from "@/components/shared/response-readout";

interface LandingReadoutProps {
  /** Real count from the scanner registry, not a marketing label. */
  checkCount: string;
}

/**
 * One illustrative pass of the header checks. Real header names, real
 * severities (pulled from lib/scanner/checks-data/headers.json), a generic
 * host, not the real scan target, so nothing here reads as a live claim
 * about a specific site.
 */
const READOUT_ROWS: ResponseReadoutRow[] = [
  { header: "strict-transport-security", state: "pass", detail: "present" },
  {
    header: "content-security-policy",
    state: "fail",
    detail: "missing",
    severity: "medium",
  },
  { header: "x-frame-options", state: "pass", detail: "present" },
  {
    header: "x-content-type-options",
    state: "fail",
    detail: "missing",
    severity: "medium",
  },
  {
    header: "set-cookie",
    state: "warn",
    detail: "missing Secure flag",
    severity: "high",
  },
  {
    header: "referrer-policy",
    state: "fail",
    detail: "missing",
    severity: "low",
  },
];

/**
 * The terminal that used to sit in the hero, one step down now that the hero
 * is the scan field, with the two paragraphs that explain it: what the six
 * lines are a sample of, and why this is not one of the free header checkers.
 */
export function LandingReadout({ checkCount }: LandingReadoutProps) {
  return (
    <section className="tile-alt py-8 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,6fr)_minmax(0,4fr)] lg:gap-14">
          <div className="order-last min-w-0 lg:order-none">
            <ResponseReadout
              size="lg"
              host="example.com"
              rows={READOUT_ROWS}
              leadCheckId="csp-missing"
              className="shadow-xs shadow-black/5 dark:shadow-black/20"
            />
          </div>
          {/* Naming the breadth is both accurate and the stronger claim: the
              free tools this competes with each cover one slice of it. */}
          <div className="max-w-[62ch] space-y-3.5 text-[15px] leading-relaxed text-muted-foreground sm:text-base">
            <p>
              Six lines out of {checkCount} checks. The same request grades the
              certificate and the TLS handshake, reads SPF, DKIM and DMARC,
              checks every cookie attribute, and looks through what the page
              ships for exposed secrets.
            </p>
            <p>
              The free header checkers give you a letter grade and stop. This
              gives you the rule that fired, the bytes it fired on, and the fix.
              The whole engine is GPL-3.0 in the public repo, so you can read
              every check or run the lot yourself.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
