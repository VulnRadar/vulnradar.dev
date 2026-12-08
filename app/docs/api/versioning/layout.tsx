import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";
import { APP_NAME } from "@/lib/config/constants";

const TITLE = "API Versioning";
const DESCRIPTION = `What the ${APP_NAME} API promises within a version, how long each version is supported, how to pin one, the switch that retires v3 on your own instance, and which URLs never move.`;

export const metadata: Metadata = pageMetadata({
  title: "API Versioning: Compatibility, Support Windows and Pinning",
  description: DESCRIPTION,
  path: "/docs/api/versioning",
  keywords: [
    "api versioning",
    "api deprecation policy",
    "api sunset header",
    "vulnradar api",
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
          { name: "API Reference", path: "/docs/api" },
          { name: TITLE, path: "/docs/api/versioning" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title={TITLE}
        description={DESCRIPTION}
        path="/docs/api/versioning"
        nonce={nonce}
      />
      {children}
    </>
  );
}
