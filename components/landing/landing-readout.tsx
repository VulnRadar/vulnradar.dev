import { useTranslations } from "next-intl";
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
 * about a specific site, and not the host on the hero card, whose sample
 * finding says a header is missing that this one shows as present. Each row's
 * detail is a key under "readout".
 */
const READOUT_ROWS = [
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
    detail: "missingSecure",
    severity: "high",
  },
  {
    header: "referrer-policy",
    state: "fail",
    detail: "missing",
    severity: "low",
  },
] as const;

/**
 * The terminal that used to sit in the hero, one step down now that the hero
 * is the scan field, with the two paragraphs that explain it: what the six
 * lines are a sample of, and why this is not one of the free header checkers.
 */
export function LandingReadout({ checkCount }: LandingReadoutProps) {
  const t = useTranslations("landing");
  const rows: ResponseReadoutRow[] = READOUT_ROWS.map((row) => ({
    ...row,
    detail: t(`readout.${row.detail}`),
  }));

  return (
    <section className="tile-alt py-8 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,6fr)_minmax(0,4fr)] lg:gap-14">
          <div className="order-last min-w-0 lg:order-none">
            <ResponseReadout
              size="lg"
              host="shop.example.com"
              rows={rows}
              leadCheckId="csp-missing"
              className="shadow-xs shadow-black/5 dark:shadow-black/20"
            />
          </div>
          {/* Naming the breadth is both accurate and the stronger claim: the
              free tools this competes with each cover one slice of it. */}
          <div className="max-w-[62ch] space-y-3.5 text-[15px] leading-relaxed text-muted-foreground sm:text-base">
            <p>{t("readout.p1", { checks: checkCount })}</p>
            <p>{t("readout.p2")}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
