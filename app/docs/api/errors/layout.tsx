import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";
import { APP_NAME } from "@/lib/config/constants";

const TITLE = "API Errors";
const DESCRIPTION = `Every error code the ${APP_NAME} API returns, the HTTP status it travels with, whether a client should retry, and what to do about it.`;

export const metadata: Metadata = pageMetadata({
  title: "API Errors: Every Error Code and What to Do",
  description: DESCRIPTION,
  path: "/docs/api/errors",
  keywords: ["api error codes", "api errors", "retry-after", "vulnradar api"],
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
          { name: "API Errors", path: "/docs/api/errors" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title={TITLE}
        description={DESCRIPTION}
        path="/docs/api/errors"
        nonce={nonce}
      />
      {children}
    </>
  );
}
