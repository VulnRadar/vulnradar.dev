import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";
import { APP_NAME } from "@/lib/config/constants";

const TITLE = "Migrating to API v4";
const DESCRIPTION = `Every difference between ${APP_NAME} API v3 and v4, the path of each operation in both, what to change in the extension, CLI, GitHub Action, GitLab template or your own HTTP client, and what the 410 means.`;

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
