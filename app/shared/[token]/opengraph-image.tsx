import { ImageResponse } from "next/og";
import { APP_NAME } from "@/lib/config/constants";
import {
  OgMessageCard,
  OgReportCard,
  OG_SIZE,
  OG_CONTENT_TYPE,
  severityRow,
} from "@/app/_og/card";
import { OG_LIVE_DATA_HEADERS } from "@/app/_og/cache";
import { formatDate } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import { getShareSummary } from "./share-summary";

export const alt = `Shared security scan report on ${APP_NAME}`;
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

const WHERE = "Shared report";

// The share link is the product's main organic distribution: someone pastes it
// into Slack or a ticket and everyone who sees it gets the unfurl. It used to
// be the static marketing card for a fictional domain, so a real report
// previewed exactly like the homepage.
export default async function OpengraphImage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const summary = await getShareSummary(token);
  // Bounded cache, not next/og's default year of `immutable`: see
  // OG_LIVE_DATA_HEADERS. A revoked link must stop unfurling.
  const options = { ...size, headers: OG_LIVE_DATA_HEADERS };

  if (!summary) {
    // Revoked, expired, or never valid: say nothing about which.
    return new ImageResponse(
      <OgMessageCard
        where={WHERE}
        headline="This report link is"
        accent="no longer available"
        subline="The link has expired or the person who shared it turned it off."
      />,
      options,
    );
  }

  const scanned = summary.scannedAt ? formatDate(summary.scannedAt) : null;
  const clean =
    summary.critical + summary.high + summary.medium + summary.low === 0;

  return new ImageResponse(
    <OgReportCard
      where={WHERE}
      headline={summary.hostname}
      grade={summary.grade}
      subline={`${
        summary.limited
          ? "Header, TLS and DNS results"
          : clean
            ? "Nothing above info"
            : pluralize(summary.total, "finding")
      }${scanned ? `, scanned ${scanned}` : ""}`}
      severities={summary.limited ? undefined : severityRow(summary)}
    />,
    options,
  );
}
