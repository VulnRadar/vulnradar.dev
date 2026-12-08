import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION =
  "Build a client library for the scanner API: the finding id rule, the finding types catalogue, authentication, errors and a checklist.";

export const metadata: Metadata = pageMetadata({
  title: "Building an SDK for the Scanner API",
  description: DESCRIPTION,
  path: "/docs/sdk",
  keywords: ["security scanner SDK", "API client library"],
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
          { name: "Building an SDK", path: "/docs/sdk" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="Building an SDK"
        description={DESCRIPTION}
        path="/docs/sdk"
        nonce={nonce}
      />
      {children}
    </>
  );
}
