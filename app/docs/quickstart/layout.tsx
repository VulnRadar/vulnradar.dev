import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION =
  "Scan a website for security problems in the browser or with the API, read the first finding, and know what to do when the scan does not finish.";

export const metadata: Metadata = pageMetadata({
  title: "Run Your First Scan: In the Browser or With the API",
  description: DESCRIPTION,
  path: "/docs/quickstart",
  keywords: ["website security scan", "first scan", "vulnerability scan API"],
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
          { name: "Run your first scan", path: "/docs/quickstart" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="Run your first scan"
        description={DESCRIPTION}
        path="/docs/quickstart"
        nonce={nonce}
      />
      {children}
    </>
  );
}
