import { ImageResponse } from "next/og";
import { APP_NAME } from "@/lib/config/constants";
import {
  OgMessageCard,
  OgReportCard,
  OG_APP_HOST,
  OG_SIZE,
  OG_CONTENT_TYPE,
  severityRow,
} from "@/app/_og/card";
import { OG_LIVE_DATA_HEADERS } from "@/app/_og/cache";
import { formatDate } from "@/lib/ui/format-date";
import { getHostSummary } from "./host-summary";
import { unscannedHostHeadline } from "./og-headline";

export const alt = `Host security report on ${APP_NAME}`;
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default async function OpengraphImage({
  params,
}: {
  params: Promise<{ hostname: string }>;
}) {
  const { hostname } = await params;
  const summary = await getHostSummary(hostname);
  // Bounded cache, not next/og's default year of `immutable`: see
  // OG_LIVE_DATA_HEADERS. The row behind this card is deleted the moment the
  // scan that sourced it is made private, and the card has to follow.
  const options = { ...size, headers: OG_LIVE_DATA_HEADERS };
  const where = `${OG_APP_HOST}/host`;
  const scanned = summary?.lastScannedAt
    ? formatDate(summary.lastScannedAt)
    : null;

  if (!summary) {
    return new ImageResponse(
      <OgMessageCard
        where={where}
        headline={unscannedHostHeadline(hostname)}
        subline="No public scan on record for this host yet."
        mono
      />,
      options,
    );
  }

  return new ImageResponse(
    <OgReportCard
      where={where}
      headline={summary.host}
      grade={summary.grade}
      subline={`${
        summary.dangerScore === null
          ? "Risk score not yet rated"
          : `Risk score ${summary.dangerScore} of 10`
      }${scanned ? `, last scanned ${scanned}` : ""}`}
      severities={summary.limited ? undefined : severityRow(summary)}
    />,
    options,
  );
}
