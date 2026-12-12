import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";
import { APP_NAME } from "@/lib/config/constants";

const TITLE = "Migrating to API v4";
const DESCRIPTION = `What changed from ${APP_NAME} API v3 to v4: each operation's new path, what to update in the extension, CLI, CI templates or your client, and what a 410 means.`;

export const metadata: Metadata = pageMetadata({
  title: "Migrating to API v4: What Changed From v3 and What to Do",
  description: DESCRIPTION,
  path: "/docs/api/migrate-v4",
  keywords: [
    "api v4 migration",
    "api v3 sunset",
    "api 410 gone",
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
          { name: TITLE, path: "/docs/api/migrate-v4" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title={TITLE}
        description={DESCRIPTION}
        path="/docs/api/migrate-v4"
        nonce={nonce}
      />
      {children}
    </>
  );
}
