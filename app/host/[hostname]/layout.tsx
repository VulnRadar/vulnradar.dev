import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { preload } from "react-dom";
import {
  pageMetadata,
  privatePageMetadata,
  clampText,
} from "@/lib/seo/metadata";
import { API, APP_NAME } from "@/lib/config/constants";
import { getHostSummary, decodeHostParam } from "./host-summary";

/**
 * noindex: a per-host page for every hostname anyone has ever scanned isn't
 * enumerable ahead of time (no fixed list to publish a canonical for), same
 * reasoning as app/shared/[token]/layout.tsx. It's still a real, linkable
 * URL, just not one search engines should crawl on their own, and a link
 * someone pastes should describe the host it is about rather than unfurling
 * as the site-wide marketing card with a title of "Host Report".
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ hostname: string }>;
}): Promise<Metadata> {
  const { hostname } = await params;
  const summary = await getHostSummary(hostname);

  if (!summary) {
    return privatePageMetadata("Host Report", `/host/${hostname}`);
  }

  const counts = [
    summary.critical ? `${summary.critical} critical` : null,
    summary.high ? `${summary.high} high` : null,
    summary.medium ? `${summary.medium} medium` : null,
  ].filter(Boolean);

  const score =
    summary.dangerScore === null
      ? ""
      : ` Risk score ${summary.dangerScore} of 10.`;

  return pageMetadata({
    title: `Security report for ${summary.host}`,
    description: clampText(
      `${
        summary.limited
          ? "Header, TLS and DNS results"
          : counts.length
            ? `${counts.join(", ")} findings`
            : "No critical, high or medium findings"
      } on ${summary.host}, from the latest public ${APP_NAME} scan.${score}`,
    ),
    path: `/host/${decodeHostParam(hostname)}`,
    noIndex: true,
    image: `/host/${hostname}/opengraph-image`,
  });
}

/**
 * The page is a client component, so its two data requests could not start
 * until the JavaScript had downloaded and run. This server wrapper names them in
 * the HTML, so the browser runs them alongside the download and the page's own
 * fetches pick up the responses. Same reasoning, and the same crossOrigin, as
 * app/shared/[token]/layout.tsx.
 */
export default async function Layout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ hostname: string }>;
}) {
  const { hostname } = await params;
  for (const url of [API.HOST(hostname), API.HOST_TREND(hostname)]) {
    preload(url, { as: "fetch", crossOrigin: "anonymous" });
  }
  return <SectionWords section="host">{children}</SectionWords>;
}
