import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION =
  "Send finished scans and new critical findings to a Discord, Slack or Microsoft Teams channel, to your own endpoint, or by email, and choose which events each one gets.";

export const metadata: Metadata = pageMetadata({
  title: "Alerts: Discord, Slack and Email Notifications for Scans",
  description: DESCRIPTION,
  path: "/docs/alerts",
  keywords: [
    "discord security alerts",
    "slack vulnerability alerts",
    "scan notifications",
  ],
});

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <>
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Docs", path: "/docs" },
          {
            name: "Alerts: email, Discord, Slack, Teams",
            path: "/docs/alerts",
          },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="Alerts: email, Discord, Slack, Teams"
        description={DESCRIPTION}
        path="/docs/alerts"
        nonce={nonce}
      />
      {children}
    </>
  );
}
