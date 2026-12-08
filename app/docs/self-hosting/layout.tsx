import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { APP_NAME } from "@/lib/config/constants";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

export const metadata: Metadata = pageMetadata({
  title: "Self-Hosting Guide: Install Your Own Instance",
  description: `Run your own ${APP_NAME} instance under GPL-3.0. Covers the prebuilt image or your own build, environment configuration, the first start and the first admin.`,
  path: "/docs/self-hosting",
  // Wraps /docs/self-hosting/production and /upgrades, which would otherwise
  // lose the site name.
  isSectionRoot: true,
  keywords: [
    "self-hosted vulnerability scanner",
    "self-host security scanner",
    "open source scanner hosting",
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
          { name: "Self-Hosting Guide", path: "/docs/self-hosting" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title={"Self-Hosting Guide"}
        description={`Run your own ${APP_NAME} instance under GPL-3.0. Covers the prebuilt image or your own build, environment configuration, the first start and the first admin.`}
        path="/docs/self-hosting"
        nonce={nonce}
      />
      {children}
    </>
  );
}
