import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import { APP_NAME } from "@/lib/config/constants";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION = `Back up, restore, upgrade by release tag and roll back a self-hosted ${APP_NAME} without losing data, for the prebuilt image and for a source build.`;

export const metadata: Metadata = pageMetadata({
  title: "Self-Hosting: Backups, Upgrades and Rollback",
  description: DESCRIPTION,
  path: "/docs/self-hosting/upgrades",
  keywords: [
    "self-hosted scanner backup",
    "upgrade self-hosted scanner",
    "database restore rollback",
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
          { name: "Self-Hosting", path: "/docs/self-hosting" },
          {
            name: "Backups, upgrades and rollback",
            path: "/docs/self-hosting/upgrades",
          },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="Backups, upgrades and rollback"
        description={DESCRIPTION}
        path="/docs/self-hosting/upgrades"
        nonce={nonce}
      />
      {children}
    </>
  );
}
